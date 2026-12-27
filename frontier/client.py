"""Python 3.10+ frontier CLI and shared portal transport/validation helpers."""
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
USER_AGENT = 'PriorArtPortal-PC/2.0'
SAMPLE = '샘플'
NPL_FIELDS = ('authors', 'publication', 'publicationPlace', 'publisher', 'volume', 'issue',
              'pages', 'acquiredDate', 'dateNote')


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


def forbidden_hint(error):
    """Distinguish portal authorization failures from upstream blocks without printing response text."""
    try:
        raw = error.read(8192)
    except (HTTPException, OSError):
        raw = b''
    try:
        data = json.loads(raw)
    except (ValueError, RecursionError):
        data = None
    if not isinstance(data, dict):
        data = {}
    if data.get('code') == 'FORBIDDEN':
        return '포털에서 요청을 거부했습니다. 키를 발급한 심사국과 담당 권한을 확인하세요.'
    if (data.get('cloudflare_error') is True and str(data.get('error_code')) == '1010'
            or error.headers.get('CF-Ray') and b'error code: 1010' in raw.lower()):
        return 'Cloudflare 오류 1010으로 PC 프로그램의 요청이 차단됐습니다. client.py 버전을 확인하세요.'
    if data.get('cloudflare_error') is True or error.headers.get('cf-mitigated') == 'challenge':
        return 'Cloudflare에서 요청을 차단했습니다. 포털 관리자에게 문의하세요.'
    return '요청이 거부됐습니다. 네트워크 접근 정책과 포털 권한을 확인하세요.'


class Client:
    def __init__(self, origin, bureau, key, output, *, version='v1'):
        u = urlsplit(origin)
        require(u.hostname and not u.username and not u.password and u.path in ('', '/')
                and not u.query and not u.fragment and '\\' not in origin
                and (u.scheme == 'https' or u.scheme == 'http' and u.hostname in ('localhost', '127.0.0.1', '::1')),
                '포털의 HTTPS 기본 주소를 입력하세요. 로컬 개발에서는 HTTP도 허용합니다.')
        require(bureau, '담당 심사국을 지정하세요.')
        require(re.fullmatch(r'(?:root_)?pk_[0-9a-f]{64}', key or ''), KEY_ENV + ' 환경변수에 포털 API 키를 지정하세요.')
        self.url = origin.rstrip('/') + '/api/' + version
        self.key = key
        self.bureau = bureau
        self.http = build_opener(NoRedirect())
        scope = [self.url, bureau] if version == 'v1' else [self.url, bureau, key]
        namespace = hashlib.sha256(encode(scope)).hexdigest()[:12]
        self.output = Path(output).resolve() / namespace

    def api_url(self, path, query=None):
        return self.url + path + '?' + urlencode({**(query or {}), 'bureau': self.bureau})

    def api(self, path, body=None, *, pdf=False, query=None, replay=None, max_bytes=3_000_000, retry=True):
        url = self.api_url(path, query)
        # Cloudflare Pages can reject the default Python-urllib identity before the portal sees the request.
        headers = {'User-Agent': USER_AGENT, 'Authorization': 'Bearer ' + self.key,
                   'Accept': 'application/pdf' if pdf else 'application/json'}
        if body is not None:
            headers.update({'Content-Type': 'application/json', 'Idempotency-Key': replay or str(uuid.uuid4())})
        req = Request(url, data=encode(body) if body is not None else None, headers=headers)
        attempts = 3 if retry and (body is None or replay) else 1
        for attempt in range(attempts):
            try:
                with self.http.open(req, timeout=45) as response:
                    limit = 32 * 1024 * 1024 if pdf else max_bytes
                    data = response.read(limit + 1)
                    require(len(data) <= limit, '응답 크기를 확인하세요.')
                    if pdf:
                        expected = response.headers.get('Content-Length')
                        require(not expected or int(expected) == len(data), '공개공보 PDF를 끝까지 받지 못했습니다.')
                        require(data.startswith(b'%PDF-'), '공개공보 PDF를 확인할 수 없습니다.')
                        return data
                    return json.loads(data)
            except HTTPError as exc:
                with exc:
                    if exc.code == 403:
                        raise PortalError('HTTP 403 ' + forbidden_hint(exc), 403) from None
                    if exc.code not in (429, 500, 502, 503, 504) or attempt == attempts - 1:
                        hint = {401: '키와 심사국을 확인하세요.', 409: '작업 배정과 납품 상태를 확인하세요.',
                                400: '요청 형식을 확인하세요.'}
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
        self.directory(job).mkdir(mode=0o700, parents=True, exist_ok=True)
        lease = self.api('/jobs/' + job + '/claim', {}, replay=str(uuid.uuid4()))
        require(lease['jobId'] == job, '착수한 작업 정보가 일치하지 않습니다.')
        return self.download(job, expected=identifier(lease['leaseId']))

    def assigned(self, job, expected):
        info = self.api('/jobs/' + identifier(job))
        require(info['jobId'] == job and info['bureau'] == self.bureau and info.get('mine')
                and info['state'] == 'in_progress' and info.get('leaseId')
                and (expected is None or info['leaseId'] == expected), '현재 맡은 작업인지 확인하세요.')
        return info

    def download(self, job, expected=None):
        marker = self.directory(job) / 'lease.json'
        # A lost claim response can be recovered, but never silently switch an existing workspace.
        previous = self.active(job) if marker.exists() else None
        info = self.assigned(job, expected or previous)
        lease = identifier(info['leaseId'])
        folder = marker.parent / lease
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        if lease != previous:
            write(marker, {'jobId': job, 'leaseId': lease})
        path = '/jobs/' + job
        claims = self.api(path + '/claims')
        require(claims['claimSetId'] == info['claimSetId'], '청구범위 버전이 변경됐습니다.')
        pdf = self.api(path + '/publication', pdf=True)
        # An administrator may have recalled and reassigned the job during either download.
        self.assigned(job, lease)
        require(self.active(job) == lease, '작업 배정이 변경되었습니다.')
        write(folder / 'publication.pdf', pdf)
        write(folder / 'claims.json', claims)
        write(folder / 'job.json', {k: v for k, v in info.items() if k != 'leaseId'})
        return folder

    def change(self, job, action, reason=''):
        require(action in ('release', 'failure'), '지원하지 않는 작업입니다.')
        body = {'leaseId': self.active(job)}
        if action == 'failure':
            require(0 < len(reason.strip()) <= 500 and self.key not in reason, '키가 없는 사유를 500자 이내로 작성하세요.')
            body['reason'] = reason
        reply = self.api('/jobs/' + job + '/' + action, body)
        return {'jobId': job, 'state': reply['state']}

    def submit(self, job, file=None, check_only=False, expected=None):
        folder = self.workspace(job)
        require(expected is None or expected == folder.name, '작업 배정이 변경되었습니다.')
        if file:
            source = Path(file).resolve()
            require(not source.is_relative_to(self.output) or source.is_relative_to(folder),
                    '이전 작업 폴더의 결과는 사용할 수 없습니다.')
        payload = read(file or folder / 'result.json')
        validate(payload, read(folder / 'job.json'), read(folder / 'claims.json'))
        body = {'leaseId': folder.name, 'payload': payload}
        raw = encode(body)
        require(len(raw) <= 1_750_000, '납품 데이터가 1,750,000바이트를 초과합니다.')
        require(self.key.encode() not in raw, '검색 결과에 포털 키가 들어 있습니다.')
        if check_only:
            return {'validated': True, 'jobId': job}
        # Reuse the exact same request key even after a process restart or a lost response.
        replay = hashlib.sha256(encode([job, body])).hexdigest()
        result = self.api('/jobs/' + job + '/results', body, replay=replay)
        write(folder / 'receipt.json', result)
        return result


def field(obj, name, limit, optional=False):
    val = obj.get(name, '')
    if optional and val is None:
        return ''
    require(isinstance(val, str) and '\0' not in val and (optional or val.strip())
            and len(val.encode('utf-16-le')) <= 2 * limit, f'{name} 항목을 확인하세요. 최대 {limit}자입니다.')
    return val.strip()


def check_date(stamp, partial=False):
    if not stamp:
        return
    pattern = r'[0-9]{4}(?:-[0-9]{2}(?:-[0-9]{2})?)?' if partial else r'[0-9]{4}-[0-9]{2}-[0-9]{2}'
    require(re.fullmatch(pattern, stamp), '문헌 날짜 형식을 확인하세요.')
    try:
        # Check the calendar without filling in unknown month/day values in the payload.
        date.fromisoformat(stamp + {4: '-01-01', 7: '-01'}.get(len(stamp), ''))
    except ValueError:
        raise PortalError('문헌 날짜를 확인하세요.') from None


def bibliography(title, details, published, legacy):
    """Mirror formatNonPatentCitation for duplicate and length checks only."""
    if legacy and not any(details.values()):
        return legacy
    place, publisher = details['publicationPlace'], details['publisher']
    imprint = (re.sub(r'\s*[:：]$', '', place) + ' : ' + publisher) if place and publisher else place or publisher
    if not published and details['acquiredDate']:
        published = '입수일 ' + details['acquiredDate']
        if details['dateNote']:
            published += ' (' + details['dateNote'] + ')'
    issue = (published, details['volume'], details['issue'], details['pages'])
    issue_text = ', '.join(filter(None, (re.sub(r'[,，]$', '', part).rstrip() for part in issue)))
    text = ''
    for part in (details['authors'], title, details['publication'], imprint, issue_text):
        if part:
            if text:
                text += ' ' if text.endswith(('.', '!', '?', '。')) else '. '
            text += part
    require(len(text.encode('utf-16-le')) <= 2 * 3000, '서지정보는 3,000자 이내로 입력하세요.')
    return text


def check_link(item):
    link = field(item, 'url', 2048, True)
    if not link:
        return
    message = '문헌 URL은 로그인 정보가 없는 HTTP(S) 주소를 사용하세요.'
    require(not re.search(r'\s|[\x00-\x1f\x7f-\x9f]', link), message)
    try:
        parts = urlsplit(link)
        _ = parts.port  # Invalid ports raise ValueError on access.
        require(parts.scheme in ('http', 'https') and parts.hostname and parts.username is None
                and parts.password is None, message)
    except ValueError:
        raise PortalError(message) from None


def validate(payload, job, claims):
    require(isinstance(payload, dict) and payload.get('claimSetId') == claims['claimSetId'] == job['claimSetId']
            and payload.get('model') == job['model'], '작업의 모델·청구범위가 일치하지 않습니다.')
    for name in ('modelVersion', 'methodVersion'):
        field(payload, name, 120, optional=True)
    field(payload, 'overallReportMd', 120000, optional=True)
    if 'searchedAt' in payload:
        try:
            stamp = field(payload, 'searchedAt', 45)
            at = datetime.fromisoformat(stamp.replace('Z', '+00:00'))
            require('T' in stamp and at.tzinfo and at <= datetime.now(timezone.utc) + timedelta(minutes=5),
                    '검색 완료 일시를 시간대와 함께 입력하세요.')
        except ValueError:
            raise PortalError('searchedAt 형식을 확인하세요.') from None
    citations = payload.get('citations')
    require(isinstance(citations, list) and len(citations) <= job['maxCitations'], '문헌 수를 확인하세요.')
    field(payload, 'shortfallReason', 1000, optional=True)
    seen = set()
    numbers = {row['number'] for row in claims['claims']}
    for rank, item in enumerate(citations, 1):
        require(isinstance(item, dict) and type(item.get('rank')) is int and item['rank'] == rank,
                '1위부터 순서대로 입력하세요.')
        kind = item.get('kind')
        require(kind in ('patent', 'npl'), '문헌 구분은 patent 또는 npl입니다.')
        title = field(item, 'title', 600, optional=kind == 'patent')
        field(item, 'reportMd', 30000, optional=True)
        check_link(item)
        published = field(item, 'publicationDate', 2000, optional=True)
        check_date(published, partial=kind == 'npl')
        details = {key: field(item, key, 2000, optional=True) for key in NPL_FIELDS}
        legacy = field(item, 'bibliography', 3000, optional=True)
        if kind == 'patent':
            require(not item.get('bibliography') and not any(details.values()), '특허문헌에는 비특허 서지정보를 입력할 수 없습니다.')
            signature = re.sub(r'[-\s,./]', '', field(item, 'documentNumber', 60).upper())
            require(re.fullmatch(r'[A-Z]{2}(?=.*[0-9])[A-Z0-9]{5,35}', signature), '특허 문헌번호를 확인하세요.')
        else:
            require(not item.get('documentNumber'), '비특허문헌에는 특허 문헌번호를 입력할 수 없습니다.')
            check_date(details['acquiredDate'], partial=True)
            citation = bibliography(title, details, published, legacy)
            signature = ''.join(unicodedata.normalize('NFKC', title + citation).lower().split())
        require(signature not in seen, '중복 문헌이 있습니다.')
        seen.add(signature)
        related = item.get('relatedClaims')
        if related is None:
            continue
        require(isinstance(related, list) and all(type(n) is int and n in numbers for n in related)
                and len(set(related)) == len(related), '관련 청구항을 확인하세요.')


def run_plugin(client, job, folder, program):
    # Only an operator-selected local program is executed. No portal credential in its environment.
    require(client.workspace(job) == folder, '작업 배정이 변경되었습니다.')
    env = {k: v for k, v in os.environ.items() if k.upper() != KEY_ENV}
    child = subprocess.run([sys.executable, str(program), str(folder)], cwd=folder, env=env,
                           shell=False, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                           stderr=subprocess.DEVNULL)
    require(child.returncode == 0, '로컬 검색 프로그램이 실패했습니다.')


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
        client.assigned(job, folder.name)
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
    for name in ('claim', 'download', 'release', 'failure', 'submit', 'validate'):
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
    elif command in ('release', 'failure'):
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
        sys.exit('중단했습니다. 계속하지 않을 작업은 release로 반납하세요.')
    except PortalError as error:
        sys.exit(str(error))
    except (OSError, ValueError, KeyError, TypeError):
        sys.exit('작업 파일과 응답 형식을 확인하세요. 착수 이후 실패했다면 download로 다시 내려받거나 release로 반납하세요.')
