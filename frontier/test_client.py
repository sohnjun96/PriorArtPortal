import io
import os
import tempfile
import unittest
import uuid
from pathlib import Path
from unittest.mock import patch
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

    def test_retry(self):
        with patch.object(self.pc.http, 'open', side_effect=[TimeoutError(), io.BytesIO(b'{}'), io.BytesIO(b'{}')]) as send, patch('client.time.sleep'):
            self.pc.submit(self.job)
            self.pc.submit(self.job)
            tokens = set()
            for call in send.call_args_list:
                req = call.args[0]
                self.assertEqual(parse_qs(urlsplit(req.full_url).query)['bureau'], [SAMPLE])
                self.assertEqual(req.get_header('Authorization'), 'Bearer ' + self.key)
                self.assertNotIn(self.key, req.full_url)
                tokens.add(req.get_header('Idempotency-key'))
            self.assertEqual(len(tokens), 1)
            self.assertNotIn(None, tokens)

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
        for change in ({'model': 'other'}, {'overallReportMd': self.key}, {'shortfallReason': ''},
                       {'citations': payload['citations'] + [dict(payload['citations'][0], rank=2)]},
                       {'citations': [dict(payload['citations'][0], relatedClaims=[2])]}):
            write(path, {**payload, **change})
            with self.assertRaises(PortalError):
                self.pc.submit(self.job, check_only=True)

    def test_child_has_no_portal_key(self):
        program = self.folder / 'worker.py'
        program.write_text("import os, sys\nsys.exit(int('PRIOR_ART_API_KEY' in os.environ))", encoding='utf8')
        with patch.dict(os.environ, {KEY_ENV: self.key}):
            run_plugin(self.pc, self.job, self.folder, program)
