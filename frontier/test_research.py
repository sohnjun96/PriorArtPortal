"""Tests for the model-specific worklists, direct JSON results and legacy local runner."""
import hashlib
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import research
from client import Client, PortalError, encode, read, write
from pc_sync import Queue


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

    def old_draft(self, name):
        path = self.folder / name
        path.write_text('interrupted', encoding='utf-8')
        os.utime(path, (1_700_000_000, 1_700_000_000))
        return path

    def test_restart_expires_only_model_drafts_idle_at_least_three_hours(self):
        work = read(self.sync.index)['research']
        stale = self.old_draft('chatgpt.tmp')
        live = self.old_draft('claude.tmp')
        other = self.old_draft('unrelated.tmp')
        extra = self.old_draft('claude.json.tmp')
        # The second model refreshed its marker one second later.
        os.utime(live, (1_700_000_001, 1_700_000_001))
        now = (1_700_000_000 + 3 * 3600) * 1_000_000_000
        self.pc.api.side_effect = [{'items': [self.item()]}]
        with patch('pc_sync.time.time_ns', return_value=now), patch('builtins.print'):
            counts = Queue(self.pc).sync()
        self.assertEqual((counts['errors'], counts['uploaded']), (0, 0))
        self.assertEqual(read(self.sync.index)['research'], work)
        for path in (live, other, extra):
            self.assertEqual(path.read_text(encoding='utf-8'), 'interrupted')
        stale.touch(exist_ok=False)  # The next scheduled run can claim the same job.

    def test_draft_cleanup_respects_assignment_and_delivery_state(self):
        files = [self.old_draft(name) for name in ('chatgpt.tmp', 'claude.tmp')]
        item = self.item()
        item['models'][0]['assigned'] = False
        item['models'][1]['state'] = 'delivered'
        self.pc.api.side_effect = [{'items': [item]}, {'items': [self.item()]}]
        self.sync.sync()
        self.assertTrue(all(p.is_file() for p in files))
        write(self.output, self.report)
        write(self.folder / 'claude.receipt.json', {})
        self.sync.sync()
        self.assertTrue(all(p.is_file() for p in files))
        self.assertEqual(read(self.output), self.report)
        self.assertEqual(read(self.sync.index)['research'], {'chatgpt': [], 'claude': []})

    def test_draft_refreshed_during_cleanup_survives(self):
        draft = self.old_draft('chatgpt.tmp')
        original = Path.lstat

        def refresh(path):
            info = original(path)
            if path == draft:
                path.touch()
            return info

        self.pc.api.side_effect = [{'items': [self.item()]}]
        with patch.object(Path, 'lstat', refresh):
            self.sync.sync()
        self.assertTrue(draft.is_file())

    def test_locked_draft_retries_on_next_sync(self):
        draft = self.old_draft('chatgpt.tmp')
        unlink = Path.unlink

        def unlink_unlocked(path, **kwargs):
            if path == draft:
                raise PermissionError()
            unlink(path, **kwargs)

        self.pc.api.side_effect = [{'items': [self.item()]}, {'items': [self.item()]}]
        with patch.object(Path, 'unlink', unlink_unlocked), patch('pc_sync.warn') as warning:
            self.assertEqual(self.sync.sync()['errors'], 1)
        warning.assert_called_once()
        self.assertTrue(draft.is_file())
        with patch('builtins.print'):
            self.assertEqual(self.sync.sync()['errors'], 0)
        self.assertFalse(draft.exists())

    def test_model_worklists_and_independent_direct_results(self):
        work = read(self.sync.index)['research']
        self.assertEqual(set(work), {'chatgpt', 'claude'})
        for name, tasks in work.items():
            self.assertEqual(tasks, [{'inputFile': '10-2024-0000001/input.json',
                                      'publicationFile': '10-2024-0000001/publication.pdf',
                                      'resultFile': '10-2024-0000001/' + name + '.json'}])
        sync = Queue(self.pc, check_reports=True)
        write(self.folder / 'chatgpt.tmp', self.report)
        claude = self.pc.output / work['claude'][0]['resultFile']
        write(claude, dict(self.report, overallReportMd='Claude 조사'))
        first = self.item()
        first['models'][1].update(state='delivered', assigned=False)
        self.pc.api.side_effect = [{'jobId': '1' * 36, 'assignmentId': '1' * 32, 'deliveryId': 'first'},
                                   {'items': [first]}]
        self.assertEqual(sync.sync()['uploaded'], 1)
        self.assertEqual(self.pc.api.call_args_list[-2].args[1]['overallReportMd'], 'Claude 조사')
        self.assertTrue(claude.with_suffix('.receipt.json').is_file())
        self.assertEqual(read(sync.index)['research'], {'chatgpt': work['chatgpt'], 'claude': []})
        (self.folder / 'chatgpt.tmp').rename(self.output)
        self.pc.api.side_effect = [{'jobId': '2' * 36, 'assignmentId': '1' * 32, 'deliveryId': 'second'},
                                   {'items': []}]
        self.assertEqual(sync.sync()['uploaded'], 1)
        self.assertEqual(self.pc.api.call_args_list[-2].args[1], self.report)
        self.assertEqual(read(sync.index)['research'], {})

    def test_skip_unavailable_pdf_pending_files_and_repeated_requests(self):
        self.pc.api.side_effect = [{'items': [self.item(), self.item(2)]}, b'%PDF-1.4\n%%EOF']
        self.sync.sync()
        index = read(self.sync.index)
        second = 'repeat/' + '2' * 32 + '/10-2024-0000001/'
        self.assertEqual([r['resultFile'] for r in index['research']['claude']],
                         ['10-2024-0000001/claude.json', second + 'claude.json'])
        write(self.sync.outbox / ('1' * 32 + '_' + '2' * 36 + '.json'), {})
        write(self.folder / 'claude.receipt.json', {})
        write(self.pc.output / (second + 'claude.json'), self.report)
        work = self.sync.research_tasks(index['items'])
        self.assertEqual(work['claude'], [])
        self.assertEqual([r['resultFile'] for r in work['chatgpt']], [second + 'chatgpt.json'])
        index['items'][1]['publicationFile'] = None
        self.assertEqual(self.sync.research_tasks(index['items']), {'chatgpt': [], 'claude': []})

    def test_report_check_blocks_undated_evidence_but_accepts_valid_sibling(self):
        sync = Queue(self.pc, check_reports=True)
        write(self.output, dict(self.report, documents=[dict(self.document, publicationDate='2024-01-02')]))
        write(self.folder / 'claude.json', self.report)
        with patch('pc_sync.warn') as warn:
            self.assertEqual(sync.stage(read(sync.index)['items'][0]), 1)
            self.assertIn('기준일', str(warn.call_args.args[1]))
        self.assertEqual([p.name for p in sync.outbox.iterdir()], ['1' * 32 + '_' + '1' * 36 + '.json'])
        self.assertTrue(self.output.exists())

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
