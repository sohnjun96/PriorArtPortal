"""Local-only tests of the scheduled skill against the real PC sync file layout."""
import hashlib
import importlib.util
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from client import Client, PortalError, encode, read, write
from pc_sync import Queue

spec = importlib.util.spec_from_file_location(
    'research', Path(__file__).parent / 'portal-prior-art' / 'scripts' / 'research.py')
research = importlib.util.module_from_spec(spec)
spec.loader.exec_module(research)


class ResearchTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        self.pc = Client('http://localhost', '샘플', 'pk_' + 'e' * 64, self.home / 'PriorArtPortal', version='v2')
        self.pc.api = Mock()
        self.sync = Queue(self.pc)
        self.pc.api.side_effect = [{'items': [self.item()]}, b'%PDF-1.4\n%%EOF']
        self.sync.sync()
        self.folder = self.pc.output / '10-2024-0000001'
        self.output = self.folder / 'chatgpt.json'
        self.document = {'kind': 'patent', 'number': 'KR20100001234A', 'title': '시험용 문헌',
                         'publicationDate': '2010-01-01', 'relatedClaims': [1],
                         'url': 'https://example.invalid/test', 'reportMarkdown': '시험용 청구항 1 대비'}
        self.report = {'documents': [self.document], 'overallReportMd': '시험용 종합 보고서'}

    @staticmethod
    def item(i=1):
        return {'assignmentId': str(i) * 32, 'requestId': 'sample' + str(i),
                'applicationNumber': '10-2024-0000001', 'publicationUrl': 'link',
                'models': [{'assigned': True, 'state': 'in_progress', 'name': name, 'jobId': str(2*i-j) * 36}
                           for j, name in enumerate(('ChatGPT', 'Claude'))],
                'input': {'claimSetId': 'test', 'searchReferenceDate': '2024-01-02', 'maxDocuments': 2,
                          'claims': [{'number': 1, 'text': '청구항 본문'}]}}

    def call(self, command, run='', job='', no_matches=False):
        args = SimpleNamespace(command=command, model='chatgpt', run=run, job=job, no_matches=no_matches)
        return research.dispatch(self.sync.index, args)

    def begin(self):
        plan = self.call('begin')
        job = plan['jobs'][0]
        self.draft = Path(job['draft'])
        write(self.draft, self.report)
        return plan['run'], job['jobId']

    def test_fifo_repeat_and_pending_files(self):
        self.pc.api.side_effect = [{'items': [self.item(), self.item(2)]}, b'%PDF-1.4\n%%EOF']
        self.sync.sync()
        plan = self.call('status')
        self.assertEqual([j['assignmentId'] for j in plan['jobs']], ['1' * 32, '2' * 32])
        self.assertIn('repeat', Path(plan['jobs'][1]['input']).parts)
        self.assertEqual(plan['otherModels'], ['Claude'])
        write(self.sync.outbox / ('1' * 32 + '_' + '2' * 36 + '.json'), {})
        (Path(plan['jobs'][1]['input']).parent / 'chatgpt.receipt.json').touch()
        self.assertEqual(self.call('begin')['status'], 'idle')

    def test_save_one_and_auto_upload_only_that_model(self):
        run, job = self.begin()
        self.assertEqual(self.call('begin')['status'], 'busy')
        self.assertFalse(self.output.exists())
        self.assertEqual(self.sync.stage(read(self.sync.index)['items'][0]), 0)
        self.assertEqual(list(self.sync.outbox.iterdir()), [])
        self.assertEqual(self.call('save', run, job)['status'], 'saved')
        self.assertEqual(read(self.output), self.report)
        self.assertFalse((self.folder / 'claude.json').exists())
        self.assertEqual(self.call('finish', run)['status'], 'finished')
        self.assertEqual(self.call('begin')['status'], 'idle')
        self.pc.api.side_effect = [{'jobId': job, 'assignmentId': '1' * 32, 'deliveryId': 'saved'}, {'items': []}]
        self.assertEqual(self.sync.sync()['uploaded'], 1)
        self.assertEqual(self.pc.api.call_args_list[-2].args[1], self.report)
        self.assertTrue((self.folder / 'chatgpt.receipt.json').exists())

    def test_decline_stale_or_modified_job_and_keep_draft(self):
        run, job = self.begin()
        original = read(self.sync.index)
        write(self.sync.index, {'items': []})
        with self.assertRaises(PortalError):
            self.call('save', run, job)
        write(self.sync.index, original)
        write(self.folder / 'publication.pdf', b'%PDF-1.4\nother')
        with self.assertRaises(PortalError):
            self.call('save', run, job)
        source = read(self.folder / 'input.json')
        source['claims'][0]['text'] = 'changed'
        write(self.folder / 'input.json', source)
        self.assertEqual(len(self.call('status')['jobs']), 0)
        original['items'][0]['inputDigest'] = hashlib.sha256(encode(source)).hexdigest()
        write(self.sync.index, original)
        write(self.folder / 'publication.pdf', b'%PDF-1.4\n%%EOF')
        with self.assertRaises(PortalError):
            self.call('save', run, job)
        self.assertFalse(self.output.exists())
        self.assertTrue(self.draft.is_file())

    def test_partial_delivery_does_not_invalidate_unchanged_job(self):
        run, job = self.begin()
        item = self.item()
        item['models'][1].update(assigned=False, state='delivered')
        self.pc.api.side_effect = [{'items': [item]}]
        self.sync.sync()
        self.assertEqual(self.call('save', run, job)['status'], 'saved')

    def test_validate_before_publishing_and_explicit_empty(self):
        run, job = self.begin()
        for invalid in ({'relatedClaims': [2]}, {'publicationDate': '2024-01-02'}, {'reportMarkdown': ''},
                        {'title': self.pc.key}, {'url': ''}, {'number': '1234'}, {'reportMarkdown': '문' * 1001}):
            write(self.draft, dict(self.report, documents=[dict(self.document, **invalid)]))
            with self.assertRaises(PortalError):
                self.call('save', run, job)
            self.assertFalse(self.output.exists())
        write(self.draft, dict(self.report, documents=[]))
        with self.assertRaises(PortalError):
            self.call('save', run, job)
        self.assertEqual(self.call('save', run, job, no_matches=True)['documents'], 0)

    def test_expiry_and_no_overwrite(self):
        with patch.object(research.time, 'time', return_value=100):
            old, job = self.begin()
        run, job = self.begin()
        with self.assertRaises(PortalError):
            self.call('save', old, job)
        with self.assertRaises(PortalError):
            self.call('finish', old)
        write(self.output, {'operator': True})
        with self.assertRaises(PortalError):
            self.call('save', run, job)
        with self.assertRaises(FileExistsError):
            research.publish(self.output, self.report)
        self.assertEqual(read(self.output), {'operator': True})

    def test_non_patent_dates_must_precede_the_cutoff(self):
        run, job = self.begin()
        article = dict(self.document, kind='non-patent', publicationDate='2024-01')
        del article['number']
        write(self.draft, dict(self.report, documents=[article]))
        with self.assertRaises(PortalError):
            self.call('save', run, job)
        article['publicationDate'] = '2023-12'
        write(self.draft, dict(self.report, documents=[article]))
        self.assertEqual(self.call('save', run, job)['documents'], 1)

    def test_normal_model_result_is_not_overwritten_after_reassignment(self):
        run, job = self.begin()
        replacement = self.item()
        replacement['assignmentId'] = 'f' * 32
        self.pc.api.side_effect = [{'items': [replacement]}, b'%PDF-1.4\n%%EOF']
        self.sync.sync()
        with self.assertRaises(PortalError):
            self.call('save', run, job)
        self.assertFalse(self.output.exists())
        self.assertFalse(any(self.pc.output.rglob('chatgpt.json')))

    def test_queue_selection_missing_pdf_and_unsafe_path(self):
        with patch.object(Path, 'home', return_value=self.home):
            self.assertEqual(research.locate(None), self.sync.index)
            other = self.pc.output.parent / '123456789abc'
            other.mkdir()
            write(other / 'queue.json', {'items': []})
            with self.assertRaises(PortalError):
                research.locate(None)
        self.assertEqual(research.locate(self.sync.index), self.sync.index)
        (self.folder / 'publication.pdf').unlink()
        self.assertEqual(self.call('begin')['status'], 'idle')
        page = read(self.sync.index)
        page['items'][0]['inputFile'] = '../input.json'
        write(self.sync.index, page)
        self.assertEqual(self.call('begin')['status'], 'idle')


if __name__ == '__main__':
    unittest.main()
