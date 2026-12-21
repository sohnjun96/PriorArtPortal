"""Optional integration test. Only the local sample on an isolated Pages dev server."""
import http.cookiejar
import json
import os
import secrets
import subprocess
import sys
import tempfile
import unittest
import uuid
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import HTTPCookieProcessor, Request, build_opener

from client import KEY_ENV, NoRedirect, SAMPLE, encode

ORIGIN = 'http://localhost:8790'


def signin(role):
    opener = build_opener(NoRedirect(), HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def api(path, data, method='POST'):
        headers = {'Origin': ORIGIN, 'Idempotency-Key': str(uuid.uuid4()), 'Content-Type': 'application/json'}
        url = ORIGIN + '/api/v1' + path + '?' + urlencode({'bureau': SAMPLE})
        with opener.open(Request(url, data=encode(data), method=method, headers=headers), timeout=30) as response:
            return json.loads(response.read() or b'{}')

    api('/auth/login', {'sampleRole': role})
    return api


@unittest.skipUnless(os.getenv('FRONTIER_LOCAL_TEST') == '1', 'Requires isolated local Pages on port 8790')
class LocalTest(unittest.TestCase):
    def test_demo(self):
        examiner, pc = signin('examiner'), signin('frontier')
        token = pc('/me/api-keys', {})
        try:
            lookup = examiner('/applications/lookup', {'applicationNumber': f'10-2024-{1000000 + secrets.randbelow(9000000)}'})
            claims = lookup['claimSets'][0]
            request = examiner('/requests', {
                'lookupId': lookup['lookupId'], 'claimSetId': claims['claimSetId'],
                'targetClaimNumbers': [claims['claims'][0]['number']],
                'searchReferenceDate': lookup['applicationDate'], 'searchNotes': '로컬 PC 연습'
            })
            with tempfile.TemporaryDirectory() as directory:
                def cli(*args):
                    cmd = [sys.executable, '-X', 'utf8', '-B', str(Path(__file__).with_name('client.py')),
                           '--url', ORIGIN, '--bureau', SAMPLE, '--out', directory, *args]
                    run = subprocess.run(cmd, env={**os.environ, KEY_ENV: token['key']},
                                         capture_output=True, encoding='utf8', timeout=90)
                    self.assertTrue(token['key'] not in run.stdout + run.stderr)
                    self.assertEqual(run.returncode, 0, run.stderr)
                    return json.loads(run.stdout)
                self.assertIn('items', cli('list'))
                self.assertTrue(request['jobs'])
                for index, job in enumerate(request['jobs']):
                    job_id = job['jobId']
                    if index == 0:
                        receipt = cli('demo', '--job', job_id)
                    else:
                        program = str(Path(__file__).with_name('sample_agent.py'))
                        review = cli('run', '--job', job_id, '--program', program)
                        self.assertTrue(Path(review['review']).exists())
                        workspace = Path(review['review']).parent
                        self.assertEqual(Path(cli('download', job_id)['directory']), workspace)
                        self.assertEqual(json.loads((workspace.parent / 'lease.json').read_text(encoding='utf8')),
                                         {'jobId': job_id, 'leaseId': workspace.name})
                        # The second job submits only its structured prior art list.
                        result = workspace / 'result.json'
                        payload = json.loads(result.read_text(encoding='utf8'))
                        del payload['overallReportMd']
                        del payload['citations'][0]['reportMd']
                        result.write_bytes(encode(payload))
                        receipt = cli('submit', job_id)
                    self.assertTrue(receipt['resultId'])
                    self.assertTrue(cli('validate', job_id)['validated'])
                    self.assertEqual(receipt, cli('submit', job_id))
        finally:
            pc('/me/api-keys/' + token['id'], {}, 'DELETE')
            pc('/auth/logout', {})
            examiner('/auth/logout', {})
