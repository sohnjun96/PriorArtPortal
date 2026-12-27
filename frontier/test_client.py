import io
import json
import os
import tempfile
import unittest
import uuid
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit

from client import Client, KEY_ENV, NoRedirect, PortalError, SAMPLE, read, run_plugin, write
from sample_agent import generate


class ClientTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.key = 'pk_' + '0' * 64
        self.pc = Client('http://localhost:8790', SAMPLE, self.key, temp.name)
        self.job = str(uuid.uuid4())
        self.lease = str(uuid.uuid4())
        self.folder = self.pc.directory(self.job) / self.lease
        self.folder.mkdir(parents=True)
        write(self.folder.parent / 'lease.json', {'jobId': self.job, 'leaseId': self.lease})
        write(self.folder / 'job.json', {'bureau': SAMPLE, 'claimSetId': 'demo-set', 'model': 'chatgpt', 'maxCitations': 3})
        write(self.folder / 'claims.json', {'claimSetId': 'demo-set', 'claims': [{'number': 1}]})
        generate(self.folder)

    def assignment(self, lease):
        return dict(read(self.folder / 'job.json'), jobId=self.job, state='in_progress', mine=True, leaseId=lease)

    def test_reclaim_isolates_previous_report_and_input_files(self):
        new = str(uuid.uuid4())
        info = self.assignment(new)
        old_report = self.folder / 'result.json'
        previous = old_report.read_bytes()
        marker = {'jobId': self.job, 'leaseId': new}
        with patch.object(self.pc, 'api', side_effect=[marker, info, read(self.folder / 'claims.json'),
                                                       b'%PDF-new', info]):
            workspace = self.pc.claim(self.job)
        self.assertEqual(workspace.name, new)
        self.assertEqual(read(workspace.parent / 'lease.json'), marker)
        self.assertNotIn('leaseId', read(workspace / 'job.json'))
        self.assertEqual((workspace / 'publication.pdf').read_bytes(), b'%PDF-new')
        self.assertFalse((workspace / 'result.json').exists())
        self.assertEqual(previous, old_report.read_bytes())
        with patch.object(self.pc, 'api') as send:
            with self.assertRaises(PortalError):
                self.pc.submit(self.job, file=old_report)
            with self.assertRaises(PortalError):
                self.pc.submit(self.job, expected=self.lease)
            send.assert_not_called()

    def test_recover_lost_claim_response(self):
        (self.folder.parent / 'lease.json').unlink()
        info = self.assignment(self.lease)
        with patch.object(self.pc, 'api', side_effect=[info, read(self.folder / 'claims.json'),
                                                       b'%PDF-recovered', info]):
            self.assertEqual(self.pc.download(self.job), self.folder)
        self.assertEqual(self.pc.active(self.job), self.lease)
        self.assertTrue(self.pc.submit(self.job, check_only=True)['validated'])

    def test_recall_prevents_stale_download(self):
        original = read(self.folder / 'claims.json')
        other = self.assignment(str(uuid.uuid4()))
        for replies in ([other], [self.assignment(self.lease), dict(original, claims=[]), b'%PDF-stale', other]):
            with patch.object(self.pc, 'api', side_effect=replies), self.assertRaises(PortalError):
                self.pc.download(self.job)
            self.assertEqual(self.pc.active(self.job), self.lease)
            self.assertEqual(read(self.folder / 'claims.json'), original)
            self.assertFalse((self.folder / 'publication.pdf').exists())

    def test_release_and_failure_use_current_assignment(self):
        for action, state in [('release', 'queued'), ('failure', 'failed')]:
            with patch.object(self.pc, 'api', return_value={'state': state}) as send:
                result = self.pc.change(self.job, action, '공보 판독 실패')
                self.assertEqual(result, {'jobId': self.job, 'state': state})
                self.assertEqual(send.call_args.args[1]['leaseId'], self.lease)

    def test_pc_client_identifies_itself_on_all_portal_requests(self):
        client = Client('http://localhost:8790', SAMPLE, self.key, self.folder, version='v2')
        pdf = io.BytesIO(b'%PDF-1.4')
        pdf.headers = {}
        with patch.object(client.http, 'open', side_effect=[io.BytesIO(b'{}'), pdf, io.BytesIO(b'{}')]) as send:
            client.api('/assignments/sync', {'limit': 0})
            client.api('/assignments/sample/publication', pdf=True)
            client.api('/assignments/sample/jobs/sample/deliveries', {'documents': []})
        for call in send.call_args_list:
            request = call.args[0]
            self.assertRegex(request.get_header('User-agent'), r'^PriorArtPortal-PC/\d+\.\d+$')
            self.assertEqual(request.get_header('Authorization'), 'Bearer ' + self.key)
            self.assertEqual(parse_qs(urlsplit(request.full_url).query)['bureau'], [SAMPLE])

    def test_forbidden_distinguishes_edge_and_portal_without_echoing_responses(self):
        cases = [
            (json.dumps({'cloudflare_error': True, 'error_code': 1010, 'detail': self.key}).encode(), 'Cloudflare 오류 1010'),
            (b'error code: 1010', 'Cloudflare 오류 1010'),
            (json.dumps({'code': 'FORBIDDEN', 'error': self.key}).encode(), '담당 권한'),
            (b'<html>' + self.key.encode() + b'</html>', '네트워크 접근 정책'),
        ]
        for payload, hint in cases:
            with self.subTest(hint=hint):
                error = HTTPError(self.pc.api_url('/jobs'), 403, 'Forbidden', {'CF-Ray': 'sample'}, io.BytesIO(payload))
                with patch.object(self.pc.http, 'open', side_effect=error) as send, self.assertRaises(PortalError) as caught:
                    self.pc.api('/jobs')
                self.assertEqual(caught.exception.status, 403)
                self.assertIn(hint, str(caught.exception))
                self.assertNotIn(self.key, str(caught.exception))
                send.assert_called_once()

    def test_retry(self):
        with patch.object(self.pc.http, 'open', side_effect=[TimeoutError(), io.BytesIO(b'{}'), io.BytesIO(b'{}')]) as send, patch('client.time.sleep'):
            self.pc.submit(self.job)
            self.pc.submit(self.job)
            tokens = set()
            for call in send.call_args_list:
                req = call.args[0]
                self.assertEqual(parse_qs(urlsplit(req.full_url).query)['bureau'], [SAMPLE])
                self.assertEqual(req.get_header('Authorization'), 'Bearer ' + self.key)
                self.assertTrue(req.get_header('User-agent').startswith('PriorArtPortal-PC/'))
                self.assertNotIn(self.key, req.full_url)
                tokens.add(req.get_header('Idempotency-key'))
            self.assertEqual(len(tokens), 1)
            self.assertNotIn(None, tokens)

    def test_list_only_and_optional_reports_keep_wire_payload(self):
        path = self.folder / 'result.json'
        payload = read(path)
        del payload['overallReportMd']
        payload['citations'] = [
            {'rank': 1, 'kind': 'patent', 'documentNumber': 'KR20100001234A'},
            {'rank': 2, 'kind': 'npl', 'title': '가상 자료집'},
            {'rank': 3, 'kind': 'npl', 'title': '기술 문서', 'authors': '연구팀', 'publication': '학회지',
             'publicationPlace': '서울', 'publisher': '학회', 'publicationDate': '2020-03', 'volume': '제10권',
             'issue': '제2호', 'pages': 'pp 101-110', 'url': 'https://example.com/paper'},
        ]
        self.assertNotIn('shortfallReason', payload)
        with patch.object(self.pc, 'api', return_value={}) as send:
            for variant in ('missing', None, '', '  ', '# 개별 보고서', '# 종합 보고서'):
                with self.subTest(variant=variant):
                    if variant != 'missing':
                        payload['overallReportMd'] = '' if variant == '# 개별 보고서' else variant
                        payload['citations'][2]['reportMd'] = '' if variant == '# 종합 보고서' else variant
                    write(path, payload)
                    self.pc.submit(self.job)
                    self.assertEqual(send.call_args.args[1]['payload'], payload)

    def test_citation_formats(self):
        path = self.folder / 'result.json'
        payload = read(path)
        write(path, dict(payload, citations=[]))
        self.assertTrue(self.pc.submit(self.job, check_only=True)['validated'])
        patent = {'rank': 1, 'kind': 'patent', 'documentNumber': 'KR 2010-000,1234 A'}
        paper = {'rank': 1, 'kind': 'npl', 'title': '기술 문서'}
        for item in (patent, dict(patent, title='기존 특허', publicationDate='2024-02-29'),
                     dict(paper, bibliography='옛 서지정보', publicationDate='2020-01-01'),
                     dict(paper, publicationDate='2020'), dict(paper, acquiredDate='2020-02', dateNote='발행일 불명')):
            with self.subTest(item=item):
                write(path, dict(payload, citations=[item]))
                self.assertTrue(self.pc.submit(self.job, check_only=True)['validated'])
        for entries in (
            [patent, dict(patent, rank=2, documentNumber='kr20100001234a')],
            [paper, dict(paper, rank=2, title=' 기술문서 ', reportMd='다른 보고서')],
            [dict(paper, authors='연구팀', publicationDate='2020-03'),
             dict(paper, rank=2, bibliography='연구팀. 기술 문서. 2020-03')],
        ):
            write(path, dict(payload, citations=entries))
            with self.assertRaisesRegex(PortalError, '중복'):
                self.pc.submit(self.job, check_only=True)

    def test_result_validation_limits(self):
        path = self.folder / 'result.json'
        payload = read(path)
        paper = {'rank': 1, 'kind': 'npl', 'title': '자료집'}
        patent = {'rank': 1, 'kind': 'patent', 'documentNumber': 'TWM627458U'}
        for item in (dict(patent, documentNumber=''), dict(patent, publicationDate='2020'),
                     dict(patent, authors='연구팀'), dict(paper, documentNumber='TWM627458U'),
                     dict(paper, title=' '), dict(paper, reportMd='가' * 30001), dict(paper, reportMd=False),
                     dict(paper, authors='a' * 2001), dict(paper, authors='a' * 2000, publication='b' * 1000),
                     dict(paper, pages=12), dict(paper, publicationDate='2020-13'),
                     dict(paper, acquiredDate='2023-02-29'), dict(paper, url='https://user:pw@site.test'),
                     dict(paper, url='file:///private'), dict(paper, url='https://[oops'),
                     dict(paper, url='https://foo.test/not a URL')):
            write(path, dict(payload, citations=[item]))
            with self.assertRaises(PortalError):
                self.pc.submit(self.job, check_only=True)
        for report in (False, 'a' * 120001):
            write(path, dict(payload, overallReportMd=report))
            with self.assertRaises(PortalError):
                self.pc.submit(self.job, check_only=True)

    def test_untrusted_input(self):
        with self.assertRaises(PortalError):
            NoRedirect().redirect_request()
        with self.assertRaises(PortalError):
            Client('http://example.org', SAMPLE, self.key, self.folder)
        with self.assertRaises(PortalError):
            self.pc.directory('../')
        with self.assertRaises(PortalError):
            self.pc.submit(self.job, check_only=True, expected='old')
        path = self.folder / 'result.json'
        payload = read(path)
        for change in ({'model': 'other'}, {'overallReportMd': self.key}, {'shortfallReason': 'x' * 1001},
                       {'citations': payload['citations'] + [dict(payload['citations'][0], rank=2)]},
                       {'citations': [dict(payload['citations'][0], relatedClaims=[2])]}):
            write(path, {**payload, **change})
            with self.assertRaises(PortalError):
                self.pc.submit(self.job, check_only=True)

    def test_child_has_no_portal_key(self):
        program = self.folder / 'worker.py'
        program.write_text("import os, sys\nsys.exit(int('PRIOR_ART_API_KEY' in os.environ))", encoding='utf8')
        with patch.dict(os.environ, {KEY_ENV: self.key}), patch.object(self.pc, 'api') as send:
            run_plugin(self.pc, self.job, self.folder, program)
            send.assert_not_called()
