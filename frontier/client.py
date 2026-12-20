"""Python 3.10+ frontier client for the PriorArtPortal /api/v1 contract."""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import unicodedata
import uuid
from datetime import date, datetime, timedelta, timezone
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

KEY_ENV = 'PRIOR_ART_API_KEY'
SAMPLE = '샘플'


class PortalError(Exception):
    def __init__(self, message, status=0):
        super().__init__(message)
        self.status = status


def require(condition, message):
    if not condition:
        raise PortalError(message)


def encode(data):
    return json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def write(path, data):
    if not isinstance(data, bytes):
        data = encode(data)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        temp = Path(f.name)
        f.write(data)
    try:
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def read(path):
    require(path.stat().st_size <= 3_000_000, 'JSON 파일이 너무 큽니다.')
    return json.loads(path.read_text(encoding='utf-8-sig'))


def identifier(text):
    require(isinstance(text, str) and re.fullmatch(r'[a-f0-9-]{36}', text), '작업 식별값을 확인하세요.')
    return text


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise PortalError('주소가 변경된 요청을 중단했습니다. 포털 기본 주소를 확인하세요.')


class Client:
    def __init__(self, origin, bureau, key, output):
        u = urlsplit(origin)
        require(u.hostname and not u.username and not u.password and u.path in ('', '/')
                and not u.query and not u.fragment and '\\' not in origin
                and (u.scheme == 'https' or u.scheme == 'http' and u.hostname in ('localhost', '127.0.0.1', '::1')),
                '포털의 HTTPS 기본 주소를 입력하세요. 로컬 개발에서는 HTTP도 허용합니다.')
        require(bureau, '담당 심사국을 지정하세요.')
        require(re.fullmatch(r'(?:root_)?pk_[0-9a-f]{64}', key or ''), KEY_ENV + ' 환경변수에 포털 API 키를 지정하세요.')
        self.url = origin.rstrip('/') + '/api/v1'
        self.key = key
        self.bureau = bureau
        self.http = build_opener(NoRedirect())
        namespace = hashlib.sha256(encode([self.url, bureau])).hexdigest()[:12]
        self.output = Path(output).resolve() / namespace

    def api(self, path, body=None, *, pdf=False, query=None, replay=None):
        url = self.url + path + '?' + urlencode({**(query or {}), 'bureau': self.bureau})
        headers = {'Authorization': 'Bearer ' + self.key, 'Accept': 'application/pdf' if pdf else 'application/json'}
        if body is not None:
            headers.update({'Content-Type': 'application/json', 'Idempotency-Key': replay or str(uuid.uuid4())})
        req = Request(url, data=encode(body) if body is not None else None, headers=headers)
        attempts = 3 if body is None or replay else 1
        for attempt in range(attempts):
            try:
                with self.http.open(req, timeout=45) as response:
                    limit = 32 * 1024 * 1024 if pdf else 3_000_000
                    data = response.read(limit + 1)
                    require(len(data) <= limit, '응답 크기를 확인하세요.')
                    if pdf:
                        require(data.startswith(b'%PDF-'), '공개공보 PDF를 확인할 수 없습니다.')
                        return data
                    return json.loads(data)
            except HTTPError as exc:
                exc.close()
                if exc.code not in (429, 500, 502, 503, 504) or attempt == attempts - 1:
                    hint = {401: '키와 심사국을 확인하세요.', 403: '담당 권한을 확인하세요.',
                            409: '담당권 또는 납품 상태를 다시 확인하세요.', 400: '요청 형식을 확인하세요.'}
                    raise PortalError(f'HTTP {exc.code} ' + hint.get(exc.code, '포털 요청이 거절되었습니다.'), exc.code) from None
            except (URLError, HTTPException, OSError):
                if attempt == attempts - 1:
                    raise PortalError('포털 연결을 확인하세요. 납품은 같은 파일로 재시도할 수 있습니다.') from None
            time.sleep(2 ** attempt)

    def jobs(self, model='', state='queued', cursor=''):
        return self.api('/jobs', query={'state': state, 'model': model, 'limit': 30, 'cursor': cursor})

    def directory(self, job):
        return self.output / identifier(job)

    def active(self, job):
        lease = read(self.directory(job) / 'lease.json')
        require(lease['jobId'] == job, '착수한 작업 정보가 일치하지 않습니다.')
        return identifier(lease['leaseId'])

    def workspace(self, job):
        return self.directory(job) / self.active(job)

    def claim(self, job):
        folder = self.directory(job)
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        lease = self.api('/jobs/' + job + '/claim', {}, replay=str(uuid.uuid4()))
        write(folder / 'lease.json', lease)
        return self.download(job)

    def download(self, job):
        folder = self.workspace(job)
        folder.mkdir(mode=0o700, exist_ok=True)
        path = '/jobs/' + job
        info = self.api(path)
        require(info.get('leaseId') == folder.name and info.get('mine') and info['bureau'] == self.bureau,
                '현재 담당권을 확인하세요.')
        claims = self.api(path + '/claims')
        require(claims['claimSetId'] == info['claimSetId'], '청구범위 버전이 변경됐습니다.')
        write(folder / 'publication.pdf', self.api(path + '/publication', pdf=True))
        write(folder / 'claims.json', claims)
        write(folder / 'job.json', {k: v for k, v in info.items() if k != 'leaseId'})
        return folder

    def change(self, job, action, reason='', expected=None):
        body = {'leaseId': self.active(job)}
        require(expected is None or expected == body['leaseId'], '다른 담당권으로 전환되었습니다.')
        if action == 'failure':
            require(0 < len(reason.strip()) <= 500 and self.key not in reason, '키가 없는 사유를 500자 이내로 작성하세요.')
            body['reason'] = reason
        reply = self.api('/jobs/' + job + '/' + action, body)
        if action == 'renew':
            write(self.directory(job) / 'lease.json', reply)
        return {'jobId': job, 'state': reply['state'], 'expiresAt': reply.get('expiresAt')}

    def submit(self, job, file=None, check_only=False, expected=None):
        folder = self.workspace(job)
        require(expected is None or expected == folder.name, '다른 담당권으로 전환되었습니다.')
        payload = read(file or folder / 'result.json')
        validate(payload, read(folder / 'job.json'), read(folder / 'claims.json'))
        body = {'leaseId': folder.name, 'payload': payload}
        raw = encode(body)
        require(len(raw) <= 1_750_000, '납품 데이터가 1,750,000바이트를 초과합니다.')
        require(self.key.encode() not in raw, '보고서에 포털 키가 들어 있습니다.')
        if check_only:
            return {'validated': True, 'jobId': job}
        # Reuse the exact same request key even after a process restart or a lost response.
        replay = hashlib.sha256(encode([job, body])).hexdigest()
        result = self.api('/jobs/' + job + '/results', body, replay=replay)
        write(folder / 'receipt.json', result)
        return result


def field(obj, name, limit, optional=False):
    val = obj.get(name, '')
    require(isinstance(val, str) and '\0' not in val and (optional or val.strip())
            and len(val.encode('utf-16-le')) <= 2 * limit, f'{name} 항목을 확인하세요. 최대 {limit}자입니다.')
    return val.strip()


def validate(payload, job, claims):
    require(isinstance(payload, dict) and payload.get('claimSetId') == claims['claimSetId'] == job['claimSetId']
            and payload.get('model') == job['model'], '작업의 모델·청구범위가 일치하지 않습니다.')
    for name in ('modelVersion', 'methodVersion'):
        field(payload, name, 120)
    field(payload, 'overallReportMd', 120000)
    try:
        stamp = field(payload, 'searchedAt', 45)
        at = datetime.fromisoformat(stamp.replace('Z', '+00:00'))
        require('T' in stamp and at.tzinfo and at <= datetime.now(timezone.utc) + timedelta(minutes=5),
                '검색 완료 일시를 시간대와 함께 입력하세요.')
    except ValueError:
        raise PortalError('searchedAt 형식을 확인하세요.') from None
    citations = payload.get('citations')
    require(isinstance(citations, list) and len(citations) <= job['maxCitations'], '문헌 수를 확인하세요.')
    field(payload, 'shortfallReason', 1000, len(citations) == job['maxCitations'])
    seen = set()
    numbers = {row['number'] for row in claims['claims']}
    for rank, item in enumerate(citations, 1):
        require(isinstance(item, dict) and type(item.get('rank')) is int and item['rank'] == rank,
                '1위부터 순서대로 입력하세요.')
        title = field(item, 'title', 600)
        field(item, 'reportMd', 30000)
        if item.get('kind') == 'patent':
            signature = re.sub(r'[-\s./]', '', field(item, 'documentNumber', 60).upper())
            require(re.fullmatch(r'[A-Z]{2}(?=.*\d)[A-Z0-9]{5,35}', signature), '특허 문헌번호를 확인하세요.')
        else:
            require(item.get('kind') == 'npl', '문헌 구분은 patent 또는 npl입니다.')
            signature = ''.join(unicodedata.normalize('NFKC', title + field(item, 'bibliography', 3000)).lower().split())
        require(signature not in seen, '중복 문헌이 있습니다.')
        seen.add(signature)
        related = item.get('relatedClaims', [])
        require(isinstance(related, list) and all(type(n) is int and n in numbers for n in related)
                and len(set(related)) == len(related), '관련 청구항을 확인하세요.')
        link = field(item, 'url', 2048, True)
        if link:
            require(urlsplit(link).scheme in ('http', 'https') and urlsplit(link).hostname, '문헌 URL을 확인하세요.')
        if item.get('publicationDate'):
            stamp = field(item, 'publicationDate', 10)
            require(date.fromisoformat(stamp).isoformat() == stamp, '문헌 공개일을 확인하세요.')


def run_plugin(client, job, folder, program):
    # Only an operator-selected local program is executed. No portal credential in its environment.
    env = {k: v for k, v in os.environ.items() if k.upper() != KEY_ENV}
    expires = read(folder.parent / 'lease.json').get('expiresAt')
    if expires and (datetime.fromisoformat(expires.replace('Z', '+00:00')) - datetime.now(timezone.utc)).total_seconds() < 45:
        client.change(job, 'renew', expected=folder.name)
    with subprocess.Popen([sys.executable, str(program), str(folder)], cwd=folder, env=env,
                          shell=False, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                          stderr=subprocess.DEVNULL) as child:
        try:
            while True:
                try:
                    status = child.wait(timeout=25)
                    break
                except subprocess.TimeoutExpired:
                    client.change(job, 'renew', expected=folder.name)
            require(status == 0, '로컬 검색 프로그램이 실패했습니다.')
        finally:
            if child.poll() is None:
                child.kill()


def process(client, args):
    demo = args.command == 'demo'
    if demo:
        require(client.bureau == SAMPLE, '연습 납품은 샘플 업무 공간에서만 사용할 수 있습니다.')
    else:
        program = args.program.resolve()
        require(program.is_file() and program.suffix == '.py', '로컬 Python 프로그램을 확인하세요.')
        require(client.bureau == SAMPLE or program != Path(__file__).with_name('sample_agent.py').resolve(),
                '연습 납품은 샘플 업무 공간에서만 사용할 수 있습니다.')
    job = args.job
    if not job:
        items = client.jobs(args.model)['items']
        if not items:
            return {'state': 'empty'}
        job = items[0]['jobId']
    folder = client.claim(job)
    if demo:
        from sample_agent import generate
        generate(folder)
    else:
        run_plugin(client, job, folder, program)
    if not demo and not args.submit:
        client.submit(job, check_only=True, expected=folder.name)
        return {'jobId': job, 'review': str(folder / 'result.json')}
    return client.submit(job, expected=folder.name)


def main():
    parser = argparse.ArgumentParser(description='선행기술조사 포털 프론티어 PC 도구')
    parser.add_argument('--url', default=os.environ.get('PRIOR_ART_URL', 'https://priorartportal.pages.dev'))
    parser.add_argument('--bureau', default=os.environ.get('PRIOR_ART_BUREAU'), required='PRIOR_ART_BUREAU' not in os.environ)
    parser.add_argument('--out', type=Path, default=Path.home() / 'PriorArtPortal')
    commands = parser.add_subparsers(dest='command', required=True)
    listing = commands.add_parser('list')
    listing.add_argument('--state', default='queued')
    listing.add_argument('--model', default='')
    listing.add_argument('--cursor', default='')
    for name in ('claim', 'download', 'renew', 'release', 'failure', 'submit', 'validate'):
        sub = commands.add_parser(name)
        sub.add_argument('job')
        if name == 'failure':
            sub.add_argument('--reason', required=True)
        if name in ('submit', 'validate'):
            sub.add_argument('--file', type=Path)
    for name in ('run', 'demo'):
        sub = commands.add_parser(name)
        mode = sub.add_mutually_exclusive_group(required=name == 'run')
        mode.add_argument('--job')
        mode.add_argument('--model', default='')
        if name == 'run':
            sub.add_argument('--program', type=Path, required=True)
            sub.add_argument('--submit', action='store_true')
            sub.add_argument('--poll', type=int, default=0)
    args = parser.parse_args()
    client = Client(args.url, args.bureau, os.environ.get(KEY_ENV), args.out)
    command = args.command
    if command == 'list':
        result = client.jobs(args.model, args.state, args.cursor)
        for row in result['items']:
            row.pop('leaseId', None)
    elif command in ('claim', 'download'):
        folder = getattr(client, command)(args.job)
        result = {'jobId': args.job, 'directory': str(folder)}
    elif command in ('validate', 'submit'):
        result = client.submit(args.job, args.file, command == 'validate')
    elif command in ('renew', 'release', 'failure'):
        result = client.change(args.job, command, getattr(args, 'reason', ''))
    elif command == 'run' and args.poll:
        require(args.submit and not args.job and args.poll >= 10, '반복 실행은 --model, --submit, 10초 이상의 대기 간격이 필요합니다.')
        while True:
            result = process(client, args)
            print(json.dumps(result, ensure_ascii=False), flush=True)
            if result.get('state') == 'empty':
                time.sleep(args.poll)
    else:
        result = process(client, args)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        sys.exit('중단했습니다. 미완료 작업은 반납하거나 갱신하세요.')
    except PortalError as error:
        sys.exit(str(error))
    except (OSError, ValueError, KeyError, TypeError):
        sys.exit('작업 파일과 응답 형식을 확인하세요. 착수 이후 실패했다면 download로 다시 내려받거나 release로 반납하세요.')
