"""Per-PC request queue. Python 3.10+, standard library only."""
import argparse
import getpass
import hashlib
import json
import os
import re
import stat
import sys
import time
from contextlib import contextmanager
from datetime import date
from pathlib import Path

from client import (Client, KEY_ENV, NPL_FIELDS, PortalError, encode, field, identifier,
                    read, require, validate, write)

MAX_ACTIVE = 5
DRAFT_TIMEOUT_SECONDS = 3 * 60 * 60
PDF_FILE = 'publication.pdf'
COMPLETED_DIR = '완료된 건'
LOCAL_ERRORS = (OSError, ValueError, KeyError, TypeError, PortalError)


def assignment_id(value):
    require(isinstance(value, str) and re.fullmatch('[0-9a-f]{32}', value), '배정 ID를 확인하세요.')
    return value


def result_name(name):
    """Keep portal model names readable, including Korean, without Windows device or receipt collisions."""
    require(isinstance(name, str) and re.fullmatch(r'[^\W_][\w. -]{0,39}', name), '모델 이름을 확인하세요.')
    stem = name.lower()
    if (stem == 'input' or stem.endswith('.receipt') or
            re.fullmatch(r'con|prn|aux|nul|(?:com|lpt)[0-9¹²³]', stem.split('.')[0].rstrip())):
        stem = '_' + stem
    return stem + '.json'


def owns_folder(folder, aid):
    try:
        return read(folder / 'input.json')['assignmentId'] == aid
    except LOCAL_ERRORS:
        return False


@contextmanager
def exclusive(folder):
    """The OS releases the per-folder lock even after an unexpected exit."""
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    with (folder / '.sync.lock').open('a+b') as lock:
        try:
            if os.name == 'nt':
                import msvcrt
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            raise PortalError('다른 동기화 프로그램이 같은 폴더를 사용 중입니다.') from exc
        yield


def assignment_folder(root, row):
    """Never reuse another assignment's files, even for the same application and model."""
    aid = assignment_id(row['assignmentId'])
    # Both 1020240000001 and 10-2024-0000001 use the same display format.
    match = re.fullmatch(r'([0-9]{2})-?([0-9]{4})-?([0-9]{7})', row['applicationNumber'])
    require(match, '출원번호를 확인하세요.')
    number = '-'.join(match.groups())
    main = root / number
    repeat = root / 'repeat' / aid / number
    if 'inputFile' in row:
        # Only accept the two paths derived from validated server identifiers.
        require(row['inputFile'] in (number + '/input.json', f'repeat/{aid}/{number}/input.json'),
                '진행 목록의 입력 파일 경로를 확인하세요.')
        folder = root / Path(row['inputFile']).parent
    elif repeat.exists() or (main.exists() and not owns_folder(main, aid)):
        folder = repeat
    else:
        folder = main
    require(folder.resolve() == folder, '연결된 폴더는 작업 폴더로 사용할 수 없습니다.')
    return folder


def check_result(result, source, model, key=None):
    """Use the existing document checks without asking the AI to repeat job metadata."""
    require(isinstance(result, dict) and not set(result) - {'documents', 'overallReportMd'}
            and isinstance(result.get('documents'), list), 'documents 배열과 종합 보고서 형식을 확인하세요.')
    raw = encode(result)
    require(len(raw) <= 1_750_000, '납품 파일이 1,750,000바이트를 초과합니다.')
    require((key is None or key.encode() not in raw) and not re.search(rb'pk_[0-9a-f]{64}', raw),
            '결과에 포털 키가 들어 있습니다.')
    citations = []
    for rank, doc in enumerate(result['documents'], 1):
        require(isinstance(doc, dict) and doc.get('kind') in ('patent', 'non-patent')
                and set(doc) <= {'kind', 'number', 'title', 'relatedClaims', 'reportMarkdown',
                                 'publicationDate', 'url', *NPL_FIELDS}, '문헌 종류와 필드를 확인하세요.')
        item = dict(doc, rank=rank, kind='patent' if doc['kind'] == 'patent' else 'npl')
        item['documentNumber'] = item.pop('number', '')
        item['reportMd'] = item.pop('reportMarkdown', '')
        citations.append(item)
    job = {'model': model['name'], 'claimSetId': source['claimSetId'], 'maxCitations': source['maxDocuments']}
    validate({**job, 'citations': citations, 'overallReportMd': result.get('overallReportMd')}, job, source)


def check_report(data, source):
    """Check evidence and dates after the common portal JSON checks."""
    docs = data['documents']
    field(data, 'overallReportMd', 120000)
    require(len(docs) <= 5, '표준 검색 프롬프트의 최대 문헌 수는 5건입니다.')
    cutoff = date.fromisoformat(source['searchReferenceDate']).isoformat()
    for doc in docs:
        field(doc, 'title', 600)
        field(doc, 'url', 2048)
        field(doc, 'reportMarkdown', 1000)
        require(doc.get('relatedClaims'), '관련 청구항 번호를 기재하세요.')
        published = (doc.get('publicationDate') or '').strip()
        if doc['kind'] == 'patent':
            require(re.fullmatch(r'[A-Z]{2}[A-Z0-9]*[0-9][A-Z][0-9]?', doc['number']),
                    '국가코드, 공개번호, 공보종류 기호를 붙여서 기재하세요.')
        elif not published:
            published = field(doc, 'acquiredDate', 10)
            field(doc, 'dateNote', 2000)
        # A year or month alone must establish that the entire period precedes the cutoff.
        require(published and published < cutoff[:len(published)], '검색 기준일 전에 공개된 근거가 필요합니다.')


def warn(item, error):
    detail = str(error) if isinstance(error, PortalError) else '파일 또는 응답 형식을 확인하세요.'
    print(f'[{item}] {detail}', file=sys.stderr, flush=True)


def delivered_folder(root, folder, active_ids):
    """Only positive receipts establish delivery. A recall also removes a row from the queue."""
    source = folder / 'input.json'
    if (folder.resolve() != folder or not source.is_file() or source.is_symlink()
            or not any(folder.glob('*.receipt.json'))):
        return None
    data = read(source)
    aid = assignment_id(data['assignmentId'])
    if aid in active_ids or any((root / 'outbox').glob(aid + '_*.json')):
        return None
    # Check the application number and (for repeated requests) the parent assignment ID.
    assignment_folder(root, {**data, 'inputFile': source.relative_to(root).as_posix()})
    confirmed = False
    for model in data['models']:
        ready = folder / result_name(model['name'])
        receipt = ready.with_suffix('.receipt.json')
        if ready.with_suffix('.tmp').exists() or receipt.is_symlink():
            return None
        if not receipt.is_file():
            # A PC may be assigned only the remaining models of an already partially delivered request.
            if model['assigned'] is False and model.get('state') == 'delivered':
                continue
            return None
        record = read(receipt)
        require(record['assignmentId'] == aid and record['jobId'] == identifier(model['jobId'])
                and record['deliveryId'], '접수증이 배정 정보와 일치하지 않아 이동하지 않았습니다.')
        confirmed = True
    return aid if confirmed else None


def archive_completed(root, active_ids):
    """After publishing the active queue, also reconcile older deliveries and retry locked folders."""
    archive = root / COMPLETED_DIR
    moved = errors = 0
    for pattern in ('??-????-???????', 'repeat/*/??-????-???????'):
        for folder in root.glob(pattern):
            if not re.fullmatch(r'[0-9]{2}-[0-9]{4}-[0-9]{7}', folder.name):
                continue
            try:
                aid = delivered_folder(root, folder, active_ids)
                if not aid:
                    continue
                target = archive / folder.name
                if target.exists() or target.is_symlink():
                    target = archive / 'repeat' / aid / folder.name
                require(target.resolve() == target and not target.exists() and not target.is_symlink(),
                        '완료된 건의 저장 경로가 이미 있거나 다른 위치에 연결되어 있습니다.')
                target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
                folder.rename(target)
            except LOCAL_ERRORS as err:
                warn(folder.relative_to(root), err if isinstance(err, PortalError) else
                     PortalError('완료 폴더로 옮기지 못했습니다. 다음 동기화 때 다시 시도합니다.'))
                errors += 1
                continue
            moved += 1
            if folder.parent != root:
                # Remove only empty repeat containers. Never delete any remaining files.
                try:
                    folder.parent.rmdir()
                    folder.parent.parent.rmdir()
                except OSError:
                    pass
    return moved, errors


class Queue:
    def __init__(self, client, limit=MAX_ACTIVE, *, download_pdf=True, check_reports=False):
        self.client = client
        self.limit = limit
        self.download_pdf = download_pdf
        self.check_reports = check_reports
        self.pdf_retries = {}
        self.root = client.output
        self.index = self.root / 'queue.json'
        self.outbox = self.root / 'outbox'
        self.outbox.mkdir(mode=0o700, parents=True, exist_ok=True)

    def folder(self, row):
        return assignment_folder(self.root, row)

    def publication(self, item, folder):
        """Download once per assignment, even if several models use this publication."""
        aid = assignment_id(item['assignmentId'])
        path = folder / PDF_FILE
        require(not path.is_symlink(), '공개공보 파일 경로를 확인하세요.')
        if path.is_file():
            with path.open('rb') as saved:
                if saved.read(5) == b'%PDF-':
                    item['publicationFile'] = PDF_FILE
                    self.pdf_retries.pop(aid, None)
                    return False
        retry_at, delay = self.pdf_retries.get(aid, (0, 60))
        if not self.download_pdf or time.monotonic() < retry_at:
            return False
        # Always send the bearer key to the configured portal, never to a URL supplied in JSON.
        try:
            data = self.client.api(f'/assignments/{aid}/publication', pdf=True, retry=False)
            write(path, data)
        except LOCAL_ERRORS:
            self.pdf_retries[aid] = (time.monotonic() + delay, min(delay * 2, 900))
            raise
        self.pdf_retries.pop(aid, None)
        item['publicationFile'] = PDF_FILE
        return True

    def has_result(self, row, model, ready):
        pending = self.outbox / (row['assignmentId'] + '_' + identifier(model['jobId']) + '.json')
        return any(p.exists() or p.is_symlink() for p in (ready, ready.with_suffix('.receipt.json'), pending))

    def expire_drafts(self, row, folder):
        """Recover interrupted investigations without sweeping unrelated temporary files."""
        cutoff = time.time_ns() - DRAFT_TIMEOUT_SECONDS * 1_000_000_000
        errors = 0
        for model in row['models']:
            if not model['assigned'] or model.get('state', 'in_progress') != 'in_progress':
                continue
            ready = folder / result_name(model['name'])
            draft = ready.with_suffix('.tmp')
            try:
                previous = draft.lstat()
                if not stat.S_ISREG(previous.st_mode) or previous.st_mtime_ns > cutoff:
                    continue
                if self.has_result(row, model, ready):
                    continue
                # An AI may have refreshed or replaced the marker while we checked the result.
                current = draft.lstat()
                if not os.path.samestat(previous, current) or current.st_mtime_ns != previous.st_mtime_ns:
                    continue
                draft.unlink()
            except FileNotFoundError:
                continue
            except OSError:
                warn(draft.relative_to(self.root), PortalError('임시 파일을 정리하지 못했습니다. 다음 동기화 때 다시 시도합니다.'))
                errors += 1
            else:
                print(f'[{draft.relative_to(self.root)}] 3시간 이상 갱신되지 않은 임시 파일을 삭제했습니다.', flush=True)
        return errors

    def research_tasks(self, rows):
        """Provide the two AIs with relative file paths in request order. No credentials or network work."""
        tasks = {}
        for row in rows:
            folder = self.folder(row)
            for model in row['models']:
                jobs = tasks.setdefault(model['name'].casefold(), [])
                if not (model['assigned'] and model.get('state') == 'in_progress' and row['publicationFile'] == PDF_FILE):
                    continue
                ready = folder / result_name(model['name'])
                if self.has_result(row, model, ready):
                    continue
                jobs.append({'inputFile': row['inputFile'],
                             'publicationFile': (folder / PDF_FILE).relative_to(self.root).as_posix(),
                             'resultFile': ready.relative_to(self.root).as_posix()})
        return tasks

    def stage(self, row):
        """Only the exact model filename for an assigned job triggers a submission."""
        aid = assignment_id(row['assignmentId'])
        folder = self.folder(row)
        errors = 0
        for model in row['models']:
            if not model['assigned'] or model.get('state', 'in_progress') != 'in_progress':
                continue
            job = identifier(model['jobId'])
            ready = folder / result_name(model['name'])
            pending = self.outbox / (aid + '_' + job + '.json')
            if not ready.is_file() or pending.exists() or ready.with_suffix('.receipt.json').exists():
                continue
            try:
                require(not ready.is_symlink() and ready.name == model['resultFile'], '결과 파일 이름을 확인하세요.')
                raw = (folder / 'input.json').read_bytes()
                require(hashlib.sha256(raw).hexdigest() == row.get('inputDigest'),
                        '입력 파일이 변경되어 원본을 다시 받습니다. 결과와 원본을 확인하세요.')
                source = json.loads(raw)
                require(source['assignmentId'] == aid and source['requestId'] == row['requestId']
                        and model in source['models'], '배정 정보와 입력 자료가 일치하지 않습니다.')
                data = read(ready)
                check_result(data, source, model, self.client.key)
                if self.check_reports:
                    check_report(data, source)
                # Freeze the exact body until the server acknowledges it, even on process restart.
                write(pending, {'body': data, 'applicationNumber': row['applicationNumber'],
                                'inputFile': row['inputFile'], 'model': model['name']})
            except LOCAL_ERRORS as err:
                warn(str(ready.relative_to(self.root)), err)
                errors += 1
        return errors

    def upload(self, path):
        aid, job = path.stem.split('_')
        assignment_id(aid)
        identifier(job)
        pending = read(path)
        if 'documents' in pending:  # Already sent by the previous client, awaiting its receipt.
            body = pending
            receipt = self.root / aid / (job + '.receipt.json')
        else:
            body = pending['body']
            folder = self.folder({**pending, 'assignmentId': aid})
            receipt = (folder / result_name(pending['model'])).with_suffix('.receipt.json')
        if receipt.exists():
            path.unlink()
            return False
        require(self.client.key.encode() not in encode(body), '결과에 포털 키가 들어 있습니다.')
        token = hashlib.sha256(encode([aid, job, body])).hexdigest()
        try:
            result = self.client.api(f'/assignments/{aid}/jobs/{job}/deliveries', body, replay=token)
        except PortalError as error:
            # A definitive rejection allows a corrected ready file. Never discard the original.
            if error.status in (400, 404, 409, 413, 422):
                path.unlink()
            raise
        require(result['assignmentId'] == aid and result['jobId'] == job and result['deliveryId'],
                '납품 접수증의 배정 ID와 작업 ID를 확인하세요.')
        write(receipt, result)
        path.unlink()
        return True

    def sync(self):
        rows = read(self.index)['items'] if self.index.is_file() else []
        # Refresh old ID-based workspaces in the new layout. Keep their files untouched.
        rows = [row for row in rows if row['inputFile'] != assignment_id(row['assignmentId']) + '/input.json']
        previous = {row['assignmentId']: row for row in rows}
        errors = sum(self.stage(row) for row in rows)
        uploaded = 0
        # A lost final receipt can outlive the assignment in the server's active list.
        for pending in sorted(self.outbox.glob('*.json'), key=lambda p: p.stat().st_mtime_ns):
            try:
                uploaded += int(self.upload(pending))
            except LOCAL_ERRORS as err:
                if isinstance(err, PortalError) and err.status in (401, 403):
                    raise
                warn(pending.name, err)
                errors += 1

        known = []
        for row in rows:
            aid = assignment_id(row['assignmentId'])
            try:
                path = self.folder(row) / 'input.json'
                if path.is_file() and hashlib.sha256(path.read_bytes()).hexdigest() == row.get('inputDigest'):
                    known.append(aid)
            except OSError:
                pass  # Request the full frozen input again.
        page = self.client.api('/assignments/sync', {'limit': self.limit, 'knownAssignmentIds': known},
                               max_bytes=16_000_000)
        items = page['items']
        require(isinstance(items, list) and len(items) <= MAX_ACTIVE and
                len({r['requestId'] for r in items}) == len(items), '서버의 의뢰 목록을 확인하세요.')
        downloaded = pdfs = 0
        active_ids = {item['assignmentId'] for item in items}
        self.pdf_retries = {aid: retry for aid, retry in self.pdf_retries.items() if aid in active_ids}
        for item in items:
            aid = assignment_id(item['assignmentId'])
            if aid in previous:
                old = previous[aid]
                require(old['requestId'] == item['requestId'] and old['applicationNumber'] == item['applicationNumber'],
                        '기존 배정과 의뢰 정보가 다릅니다.')
            folder = self.folder(previous.get(aid, item))
            folder.mkdir(mode=0o700, parents=True, exist_ok=True)
            item['publicationFile'] = None
            if item.get('publicationUrl'):
                item['publicationUrl'] = self.client.api_url(f'/assignments/{aid}/publication')
                try:
                    pdfs += int(self.publication(item, folder))
                except LOCAL_ERRORS as err:
                    if isinstance(err, PortalError) and err.status in (401, 403):
                        raise
                    warn(str(folder.relative_to(self.root) / PDF_FILE), err)
                    errors += 1
            for model in item['models']:
                identifier(model['jobId'])
                model['resultFile'] = result_name(model['name'])
            require(len({m['resultFile'].casefold() for m in item['models']}) == len(item['models']),
                    '모델별 결과 파일 이름이 겹칩니다.')
            path = folder / 'input.json'
            fresh = item.pop('input', None)
            if fresh is not None:
                fields = ('claimSetId', 'versionLabel', 'claims', 'searchReferenceDate', 'searchNotes', 'maxDocuments')
                source = {**{k: fresh[k] for k in fields if k in fresh}, **item}
                downloaded += 1
            else:
                require(aid in known, '배정 입력 자료가 없습니다.')
                source = read(path)
                require(source['requestId'] == item['requestId'] and source['assignmentId'] == aid,
                        '서버 배정과 폴더가 일치하지 않습니다.')
                source.update(item)
            data = encode(source)
            if not path.exists() or path.read_bytes() != data:
                write(path, data)
            item['inputFile'] = path.relative_to(self.root).as_posix()
            item['inputDigest'] = hashlib.sha256(data).hexdigest()
            errors += self.expire_drafts(item, folder)
        # Publish the new queue first so a restart cannot stage files from an archived assignment.
        write(self.index, {'items': items, 'research': self.research_tasks(items)})
        archived, archive_errors = archive_completed(self.root, active_ids)
        return {'active': len(items), 'downloaded': downloaded, 'pdfs': pdfs, 'uploaded': uploaded,
                'archived': archived, 'errors': errors + archive_errors}


@contextmanager
def packaged_pc(home):
    """Bind the kit's single AI work folder to one portal, bureau and key."""
    try:
        settings = read(home / 'pc-settings.json')
        require(isinstance(settings, dict) and all(isinstance(settings.get(k), str)
                                                   for k in ('url', 'bureau', 'apiKey')), '설정 형식 오류')
        client = Client(settings['url'], settings['bureau'], settings['apiKey'], home, version='v2')
    except LOCAL_ERRORS:
        raise PortalError('pc-settings.json을 확인하세요. 포털에서 받은 ZIP 전체를 새 폴더에 풀어 주세요.') from None
    work = home / 'work'
    require(work.resolve() == work and (work / 'RESEARCH.md').is_file(),
            'work 폴더와 RESEARCH.md가 필요합니다. ZIP 전체를 풀고 다시 실행하세요.')
    # The normal command-line client isolates work by a key-specific subdirectory.
    # Keep that isolation when the user selects the fixed work folder in both apps.
    with exclusive(work):
        marker = work / '.pc-id'
        scope = client.output.name
        if not marker.exists() and not (work / 'queue.json').exists() and not (work / 'outbox').exists():
            with marker.open('x', encoding='ascii') as handle:
                handle.write(scope)
        require(marker.is_file() and not marker.is_symlink() and marker.read_bytes() == scope.encode('ascii'),
                '다른 PC 설정의 작업이 남아 있습니다. ZIP을 별도 폴더에 풀고 다시 실행하세요.')
        client.output = work
        print('ChatGPT 또는 Claude에서 열 폴더', work, flush=True)
        yield client


def main():
    parser = argparse.ArgumentParser(description='선행기술조사 포털 PC 의뢰 동기화')
    parser.add_argument('--pc', action='store_true', help='ZIP에 포함된 설정과 work 폴더 사용')
    parser.add_argument('--url', default=os.environ.get('PRIOR_ART_URL'))
    parser.add_argument('--bureau', default=os.environ.get('PRIOR_ART_BUREAU'))
    parser.add_argument('--out', type=Path, default=Path.home() / 'PriorArtPortal')
    parser.add_argument('--limit', type=int, choices=range(MAX_ACTIVE + 1), default=MAX_ACTIVE,
                        help='최대 진행 의뢰 수. 0이면 새 의뢰는 받지 않음')
    parser.add_argument('--interval', type=int, default=60, help='동기화 주기(초), 기본 60초')
    parser.add_argument('--once', action='store_true', help='한 번 동기화하고 종료')
    parser.add_argument('--no-pdf', action='store_true', help='공개공보 링크만 받고 PDF 자동 다운로드 생략')
    parser.add_argument('--check-reports', action='store_true', help='AI 조사 지침의 공개일, 원문 근거, 종합 보고서도 검사')
    args = parser.parse_args()
    if args.interval < 10:
        parser.error('동기화 주기는 10초 이상이어야 합니다.')
    if args.pc:
        with packaged_pc(Path(__file__).resolve().parent) as client:
            return poll(client, args)
    if not args.url or not args.bureau:
        parser.error('--pc를 사용하거나 --url 포털주소 --bureau 심사국을 지정하세요.')
    key = os.environ.get(KEY_ENV) or getpass.getpass('포털 자동화 API 키: ')
    client = Client(args.url, args.bureau, key, args.out, version='v2')
    with exclusive(client.output):
        return poll(client, args)


def poll(client, args):
    queue = Queue(client, args.limit, download_pdf=not args.no_pdf, check_reports=args.check_reports)
    print('진행 목록', queue.index, flush=True)
    while True:
        try:
            counts = queue.sync()
            print(time.strftime('%Y-%m-%d %H:%M:%S'), json.dumps(counts), flush=True)
            if args.once:
                return int(counts['errors'] > 0)
        except LOCAL_ERRORS as err:
            warn('동기화', err)
            if args.once or isinstance(err, PortalError) and err.status in (401, 403):
                return 1
        time.sleep(args.interval)


if __name__ == '__main__':
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(0)
    except (PortalError, OSError, EOFError) as exc:
        warn('시작', exc)
        sys.exit(1)
