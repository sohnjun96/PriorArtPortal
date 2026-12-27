import io
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import Mock, patch

from client import Client, PortalError, read, write
from pc_sync import Queue, exclusive, packaged_pc, result_name


class PackagedPcTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name).resolve() / '조사 프로그램'
        self.work = self.home / 'work'
        self.work.mkdir(parents=True)
        (self.work / 'RESEARCH.md').write_text('test', encoding='utf-8')
        self.settings = self.home / 'pc-settings.json'
        self.config = {'url': 'http://localhost', 'bureau': '샘플', 'apiKey': 'pk_' + 'b' * 64}
        write(self.settings, self.config)

    def test_package_sync_uses_only_work_and_keeps_key_private(self):
        log = io.StringIO()
        with redirect_stdout(log), packaged_pc(self.home) as pc:
            self.assertEqual(pc.output, self.work)
            self.assertEqual(pc.key, self.config['apiKey'])
            self.assertEqual(pc.bureau, '샘플')
            pc.api = Mock(return_value={'items': []})
            Queue(pc).sync()
            with self.assertRaises(PortalError), packaged_pc(self.home):
                self.fail('A second sync must not share the same work folder')
        self.assertEqual(read(self.work / 'queue.json'), {'items': [], 'research': {}})
        self.assertNotIn(self.config['apiKey'], log.getvalue())
        for path in self.work.rglob('*'):
            if path.is_file():
                self.assertNotIn(self.config['apiKey'].encode(), path.read_bytes())

    def test_resume_same_key_and_refuse_reuse_by_another_pc(self):
        with redirect_stdout(io.StringIO()):
            with packaged_pc(self.home) as pc:
                write(pc.output / 'queue.json', {'items': []})
            with packaged_pc(self.home) as pc:
                self.assertEqual(read(pc.output / 'queue.json'), {'items': []})
            write(self.settings, dict(self.config, apiKey='pk_' + 'c' * 64))
            with self.assertRaises(PortalError), packaged_pc(self.home):
                self.fail('Changed key must not reuse work from a different PC')
        self.assertEqual(read(self.work / 'queue.json'), {'items': []})

    def test_missing_or_malformed_package_never_prompts(self):
        for data in [None, {'apiKey': self.config['apiKey']}, dict(self.config, apiKey='invalid')]:
            write(self.settings, data)
            with self.assertRaisesRegex(PortalError, 'pc-settings.json'), packaged_pc(self.home):
                self.fail('Invalid settings must stop startup')
        self.settings.unlink()
        with self.assertRaisesRegex(PortalError, 'pc-settings.json'), packaged_pc(self.home):
            self.fail('Missing settings must stop startup')
        write(self.settings, self.config)
        (self.work / 'RESEARCH.md').unlink()
        with self.assertRaisesRegex(PortalError, 'RESEARCH.md'), packaged_pc(self.home):
            self.fail('Incomplete ZIP must stop startup')


class PcSyncTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.client = Client('http://localhost', '샘플', 'pk_' + 'a' * 64, Path(folder.name), version='v2')
        self.client.api = Mock()
        self.queue = Queue(self.client)
        self.aid = 'a' * 32
        self.jobs = ['1' * 36, '2' * 36]
        self.folder = self.client.output / '10-2024-0000001'
        self.files = [self.folder / name for name in ('chatgpt.json', 'claude.json')]
        self.result = {'documents': [{'kind': 'patent', 'number': 'KR20100001234A', 'relatedClaims': [1]}]}
        self.client.api.return_value = self.page()
        self.queue.sync()
        self.client.api.reset_mock()
        err = redirect_stderr(io.StringIO())
        err.__enter__()
        self.addCleanup(err.__exit__, None, None, None)

    def page(self):
        return {'items': [{'assignmentId': self.aid, 'requestId': 'sample', 'applicationNumber': '10-2024-0000001',
                           'models': [{'assigned': True, 'jobId': job, 'name': name}
                                      for job, name in zip(self.jobs, ['ChatGPT', 'Claude'])],
                           'input': {'claimSetId': 'sample', 'claims': [{'number': 1, 'text': '청구항'}],
                                     'maxDocuments': 3}}]}

    def receipt(self, index):
        return {'assignmentId': self.aid, 'jobId': self.jobs[index], 'deliveryId': 'version1'}

    def test_publication_failure_keeps_claims_and_uploads_and_backs_off(self):
        def linked():
            page = self.page()
            row = page['items'][0]
            del row['input']  # Input was saved before the portal supplied PDF links.
            row['publicationUrl'] = 'https://example.invalid/untrusted'
            return page

        pdf = b'%PDF-1.4\n%%EOF'
        path = f'/assignments/{self.aid}/publication'
        self.client.api.side_effect = [linked(), PortalError('다운로드 실패', 502), self.receipt(0),
                                       linked(), linked(), pdf, linked()]
        with patch('pc_sync.time.monotonic', return_value=500) as clock:
            self.assertEqual(self.queue.sync()['errors'], 1)
            self.client.api.assert_called_with(path, pdf=True, retry=False)
            source = read(self.folder / 'input.json')
            self.assertEqual(source['publicationUrl'], self.client.api_url(path))
            self.assertNotIn(self.client.key, source['publicationUrl'])
            self.assertEqual(source['claims'][0]['text'], '청구항')
            self.assertIsNone(source['publicationFile'])
            self.assertFalse((self.folder / 'publication.pdf').exists())
            write(self.files[0], self.result)
            self.assertEqual(self.queue.sync()['uploaded'], 1)
            self.assertEqual(self.client.api.call_count, 4)
            clock.return_value += 61
            self.assertEqual(self.queue.sync()['pdfs'], 1)
            self.assertEqual(read(self.queue.index)['items'][0]['publicationFile'], 'publication.pdf')
            self.assertEqual((self.folder / 'publication.pdf').read_bytes(), pdf)
            self.assertEqual(Queue(self.client).sync()['pdfs'], 0)

    def test_publication_rejects_error_page_and_truncated_bytes(self):
        for body, length in [(b'<html></html>', '13'), (b'%PDF-1.', '200')]:
            response = io.BytesIO(body)
            response.headers = {'Content-Length': length}
            with patch.object(self.client.http, 'open', return_value=response) as fetch:
                with self.assertRaises(PortalError):
                    Client.api(self.client, f'/assignments/{self.aid}/publication', pdf=True, retry=False)
                fetch.assert_called_once()
                request = fetch.call_args.args[0]
                self.assertNotIn(self.client.key, request.full_url)
                self.assertEqual(request.get_header('Authorization'), 'Bearer ' + self.client.key)

    def test_lost_ack_persists_beyond_last_model_and_restart(self):
        write(self.files[0], self.result)
        self.client.api.side_effect = [PortalError('연결 종료'), {'items': []}]
        self.assertEqual(self.queue.sync()['errors'], 1)
        original = self.client.api.call_args_list[0]
        self.assertTrue(original.kwargs['replay'])
        write(self.files[0], {'documents': []})
        self.client.api.side_effect = [self.receipt(0), {'items': []}]
        self.assertEqual(Queue(self.client).sync()['uploaded'], 1)
        self.assertEqual(self.client.api.call_args_list[2], original)
        self.assertEqual(read(self.folder / 'chatgpt.receipt.json'), self.receipt(0))
        self.assertEqual(list(self.queue.outbox.iterdir()), [])
        self.client.api.side_effect = [{'items': []}]
        write(self.files[1], self.result)
        self.assertEqual(self.queue.sync()['uploaded'], 0)

    def test_bad_file_does_not_block_another_model(self):
        write(self.files[0], {'documents': [{'kind': 'patent', 'number': 'BAD'}]})
        write(self.files[1], self.result)
        self.client.api.side_effect = [self.receipt(1), self.page()]
        counts = self.queue.sync()
        self.assertEqual((counts['errors'], counts['uploaded']), (1, 1))
        write(self.files[0], self.result)
        self.client.api.side_effect = [self.receipt(0), {'items': []}]
        self.assertEqual(self.queue.sync()['uploaded'], 1)

    def test_archive_requires_final_receipt_even_after_restart(self):
        for file in self.files:
            write(file, self.result)
        self.client.api.side_effect = [self.receipt(0), PortalError('연결 종료'), {'items': []}]
        self.assertEqual(self.queue.sync()['archived'], 0)
        self.assertTrue(self.folder.is_dir())
        self.client.api.side_effect = [self.receipt(1), {'items': []}]
        counts = Queue(self.client).sync()
        self.assertEqual((counts['uploaded'], counts['archived'], counts['errors']), (1, 1, 0))
        archive = self.queue.root / '완료된 건' / self.folder.name
        self.assertFalse(self.folder.exists())
        for index, file in enumerate(self.files):
            self.assertEqual(read(archive / file.name), self.result)
            self.assertEqual(read(archive / file.with_suffix('.receipt.json').name), self.receipt(index))
        self.client.api.side_effect = [{'items': []}]
        self.assertEqual(self.queue.sync()['archived'], 0)

    def test_archive_older_deliveries_skips_active_drafts_pending_and_bad_receipts(self):
        for i, file in enumerate(self.files):
            write(file, self.result)
            write(file.with_suffix('.receipt.json'), self.receipt(i))
        self.client.api.return_value = self.page()
        self.assertEqual(self.queue.sync()['archived'], 0)
        self.client.api.return_value = {'items': []}
        draft = self.files[0].with_suffix('.tmp')
        draft.touch()
        self.assertEqual(self.queue.sync()['archived'], 0)
        draft.unlink()
        self.assertEqual(read(self.queue.index)['items'], [])
        pending = self.queue.outbox / (self.aid + '_' + self.jobs[0] + '.json')
        write(pending, {})
        self.assertEqual(self.queue.sync()['archived'], 0)
        pending.unlink()
        receipt = self.files[0].with_suffix('.receipt.json')
        write(receipt, self.receipt(1))
        self.assertEqual(self.queue.sync()['archived'], 0)
        write(receipt, dict(self.receipt(0), assignmentId='b' * 32))
        self.assertEqual(self.queue.sync()['archived'], 0)
        write(receipt, self.receipt(0))
        with patch.object(Path, 'rename', side_effect=PermissionError()):
            self.assertEqual(self.queue.sync()['errors'], 1)
        self.assertTrue(self.folder.is_dir())
        self.assertEqual(Queue(self.client).sync()['archived'], 1)
        self.assertFalse(self.folder.exists())

    def test_archive_repeat_preserves_both_assignments_and_other_pc_delivery(self):
        first = self.page()['items'][0]
        first['models'][1].update(assigned=False, state='delivered')
        repeat = self.page()['items'][0]
        repeat.update(assignmentId='b' * 32, requestId='another')
        repeat['models'] = [dict(repeat['models'][0], jobId='3' * 36)]
        self.client.api.return_value = {'items': [first, repeat]}
        self.queue.sync()
        other = self.queue.root / 'repeat' / repeat['assignmentId'] / self.folder.name
        write(self.files[0], self.result)
        write(other / 'chatgpt.json', {'documents': []})
        self.client.api.side_effect = [self.receipt(0), dict(self.receipt(0), assignmentId=repeat['assignmentId'],
                                                            jobId='3' * 36), {'items': []}]
        self.assertEqual(self.queue.sync()['archived'], 2)
        archive = self.queue.root / '완료된 건'
        self.assertEqual(read(archive / self.folder.name / 'chatgpt.json'), self.result)
        self.assertEqual(read(archive / other.relative_to(self.queue.root) / 'chatgpt.json'), {'documents': []})
        self.assertFalse((self.queue.root / 'repeat').exists())

    def test_archive_never_overwrites_an_existing_destination(self):
        for i, file in enumerate(self.files):
            write(file.with_suffix('.receipt.json'), self.receipt(i))
        archive = self.queue.root / '완료된 건'
        for target in (archive / self.folder.name, archive / 'repeat' / self.aid / self.folder.name):
            target.mkdir(parents=True)
            write(target / 'input.json', {'unchanged': True})
        self.client.api.return_value = {'items': []}
        counts = self.queue.sync()
        self.assertEqual((counts['archived'], counts['errors']), (0, 1))
        self.assertTrue(self.folder.is_dir())
        self.assertTrue(all(read(p)['unchanged'] for p in archive.rglob('input.json')))

    def test_explicit_rejection_allows_correction(self):
        write(self.files[0], self.result)
        self.client.api.side_effect = [PortalError('거절', 400), self.page()]
        self.assertEqual(self.queue.sync()['errors'], 1)
        self.assertTrue(self.files[0].is_file())
        write(self.files[0], {'documents': []})
        self.client.api.side_effect = [self.receipt(0), {'items': []}]
        self.assertEqual(self.queue.sync()['uploaded'], 1)
        self.assertEqual(self.client.api.call_args_list[2].args[1], {'documents': []})

    def test_safeguards_and_input_refresh(self):
        write(self.files[0], {'documents': [], 'overallReportMd': self.client.key})
        self.client.api.return_value = self.page()
        self.assertEqual(self.queue.sync()['errors'], 1)
        self.assertEqual(self.client.api.call_count, 1)
        self.assertEqual(self.client.api.call_args.args[1]['knownAssignmentIds'], [self.aid])
        write(self.folder / 'input.json', {})
        self.client.api.return_value = self.page()
        self.assertEqual(self.queue.sync()['downloaded'], 1)
        self.assertEqual(self.client.api.call_args.args[1]['knownAssignmentIds'], [])
        self.assertEqual(read(self.folder / 'input.json')['requestId'], 'sample')
        with exclusive(self.client.output):
            with self.assertRaises(PortalError), exclusive(self.client.output):
                self.fail('동시에 두 프로그램을 실행할 수 없습니다.')
        with exclusive(self.client.output):
            pass

    def test_revocation_stops_before_claim(self):
        write(self.files[0], self.result)
        self.client.api.side_effect = PortalError('폐기된 키', 401)
        with self.assertRaises(PortalError):
            self.queue.sync()
        self.assertEqual(self.client.api.call_count, 1)

    def test_paths_and_model_names(self):
        row = read(self.queue.index)['items'][0]
        self.assertEqual(row['inputFile'], '10-2024-0000001/input.json')
        self.assertEqual([m['resultFile'] for m in row['models']], ['chatgpt.json', 'claude.json'])
        self.assertEqual(self.queue.folder(dict(row, applicationNumber='1020240000001')), self.folder)
        self.assertEqual(result_name('조사 GPT-5.2'), '조사 gpt-5.2.json')
        self.assertEqual(result_name('Input'), '_input.json')
        self.assertEqual(result_name('CON.1'), '_con.1.json')
        self.assertEqual(result_name('Claude.receipt'), '_claude.receipt.json')
        for name in ('../input', 'bad/name', 'D:input'):
            with self.assertRaises(PortalError):
                result_name(name)
        with self.assertRaises(PortalError):
            self.queue.folder(dict(row, inputFile='../input.json'))
        with self.assertRaises(PortalError):
            self.queue.folder(dict(row, applicationNumber='../10-2024-0000001'))

    def test_repeat_application_never_reuses_previous_results(self):
        repeat = self.page()['items'][0]
        repeat.update(assignmentId='b' * 32, requestId='other')
        repeat['models'][0]['jobId'] = '3' * 36
        both = self.page()
        both['items'].append(repeat)
        self.client.api.return_value = both
        self.queue.sync()
        first, second = read(self.queue.index)['items']
        second_folder = (self.queue.root / second['inputFile']).parent
        self.assertNotEqual(first['inputFile'], second['inputFile'])
        self.assertEqual(second_folder.name, self.folder.name)
        self.assertEqual(read(second_folder / 'input.json')['requestId'], 'other')
        self.queue.index.unlink()  # Simulate losing queue.json while the first folder remains.
        write(self.files[0], self.result)
        self.client.api.return_value = {'items': [dict(repeat, input=self.page()['items'][0]['input'])]}
        self.queue.sync()
        self.assertEqual(read(self.queue.index)['items'][0]['inputFile'], second['inputFile'])
        write(second_folder / 'chatgpt.json', {'documents': []})
        reply = dict(self.receipt(0), assignmentId=repeat['assignmentId'], jobId='3' * 36)
        self.client.api.side_effect = [reply, {'items': []}]
        self.assertEqual(Queue(self.client).sync()['uploaded'], 1)
        self.assertEqual(read(second_folder / 'chatgpt.receipt.json'), reply)
        self.assertFalse((self.folder / 'chatgpt.receipt.json').exists())
        self.assertEqual(read(self.files[0]), self.result)

    def test_upgrade_refreshes_old_input_and_preserves_old_work(self):
        old_folder = self.queue.root / self.aid
        self.folder.rename(old_folder)
        old = read(self.queue.index)
        old['items'][0]['inputFile'] = self.aid + '/input.json'
        write(self.queue.index, old)
        write(old_folder / 'input.json', {'prompts': ['old']})
        write(old_folder / (self.jobs[0] + '.ready.json'), self.result)
        page = self.page()
        page['items'][0]['input'].update(prompts=['old'], targetClaimNumbers=[1])
        self.client.api.return_value = page
        self.assertEqual(self.queue.sync()['downloaded'], 1)
        self.assertEqual(self.client.api.call_args.args[1]['knownAssignmentIds'], [])
        self.assertEqual(self.client.api.call_count, 1)
        new = read(self.folder / 'input.json')
        self.assertNotIn('prompts', new)
        self.assertNotIn('targetClaimNumbers', new)
        self.assertTrue((old_folder / (self.jobs[0] + '.ready.json')).is_file())
        self.assertFalse(self.files[0].exists())

    def test_upgrade_can_retry_frozen_body_from_previous_outbox(self):
        old_folder = self.queue.root / self.aid
        old_folder.mkdir()
        pending = self.queue.outbox / (self.aid + '_' + self.jobs[0] + '.json')
        write(pending, self.result)
        self.client.api.side_effect = [self.receipt(0), {'items': []}]
        self.assertEqual(self.queue.sync()['uploaded'], 1)
        self.assertEqual(self.client.api.call_args_list[0].args[1], self.result)
        self.assertEqual(read(old_folder / (self.jobs[0] + '.receipt.json')), self.receipt(0))
        self.assertFalse(pending.exists())

    def test_prompt_not_forwarded(self):
        write(self.files[0], dict(self.result, prompts=['sample']))
        self.client.api.return_value = self.page()
        self.assertEqual(self.queue.sync()['errors'], 1)
        self.assertEqual(self.client.api.call_count, 1)
        self.assertEqual(self.client.api.call_args.args[0], '/assignments/sync')


if __name__ == '__main__':
    unittest.main()
