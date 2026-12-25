import io
import tempfile
import unittest
from contextlib import redirect_stderr
from pathlib import Path
from unittest.mock import Mock

from client import Client, PortalError, read, write
from pc_sync import Queue, exclusive


class PcSyncTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.client = Client('http://localhost', '샘플', 'pk_' + 'a' * 64, Path(folder.name), version='v2')
        self.client.api = Mock()
        self.queue = Queue(self.client)
        self.aid = 'a' * 32
        self.jobs = ['1' * 36, '2' * 36]
        self.folder = self.client.output / self.aid
        self.files = [self.folder / (job + '.ready.json') for job in self.jobs]
        self.result = {'documents': [{'kind': 'patent', 'number': 'KR20100001234A', 'relatedClaims': [1]}]}
        self.client.api.return_value = self.page()
        self.queue.sync()
        self.client.api.reset_mock()
        err = redirect_stderr(io.StringIO())
        err.__enter__()
        self.addCleanup(err.__exit__, None, None, None)

    def page(self):
        return {'items': [{'assignmentId': self.aid, 'requestId': 'sample', 'applicationNumber': '10-2024-0000001',
                           'models': [{'assigned': True, 'jobId': job, 'name': 'model' + job[0]} for job in self.jobs],
                           'input': {'claimSetId': 'sample', 'claims': [{'number': 1, 'text': '청구항'}],
                                     'maxDocuments': 3}}]}

    def receipt(self, index):
        return {'assignmentId': self.aid, 'jobId': self.jobs[index], 'deliveryId': 'version1'}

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
        self.assertEqual(read(self.folder / (self.jobs[0] + '.receipt.json')), self.receipt(0))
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


if __name__ == '__main__':
    unittest.main()
