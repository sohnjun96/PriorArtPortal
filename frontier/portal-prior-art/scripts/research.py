"""Coordinate one local research run with the PC queue. No API key or network access."""
import argparse
import hashlib
import json
import os
import re
import secrets
import sys
import tempfile
import time
from datetime import date
from pathlib import Path

# The portal ZIP puts both shared helpers beside this file. In the source tree
# they live in frontier/. Never import modules from a queue or application folder.
HERE = Path(__file__).resolve().parent
if not (HERE / 'pc_sync.py').is_file():
    if HERE.parent.parent.name != 'frontier':
        sys.exit('스킬 ZIP에서 scripts/client.py와 scripts/pc_sync.py도 함께 설치하세요.')
    sys.path.insert(0, str(HERE.parent.parent))

from client import PortalError, encode, field, identifier, read, require, write
from pc_sync import (LOCAL_ERRORS, MAX_ACTIVE, PDF_FILE, assignment_folder, assignment_id,
                     check_result, exclusive, result_name)

# Only hold the short OS lock for local state changes. A crashed research run
# eventually expires, and its stale process can no longer publish a result.
RUN_SECONDS = 3 * 60 * 60


def locate(path):
    if path:
        index = Path(path).expanduser().absolute()
    else:
        base = Path.home() / 'PriorArtPortal'
        found = [p for p in base.glob('*/queue.json') if re.fullmatch('[0-9a-f]{12}', p.parent.name)]
        require(len(found) == 1, '기본 진행 목록이 없거나 여러 개입니다. pc_sync.py의 queue.json 경로를 --queue로 지정하세요.')
        index = found[0]
    require(index.name == 'queue.json' and index.is_file() and not index.is_symlink(),
            '동기화 프로그램의 queue.json 파일을 지정하세요.')
    return index.resolve()


def load_rows(index):
    rows = read(index)['items']
    require(isinstance(rows, list) and len(rows) <= MAX_ACTIVE and
            len({assignment_id(r['assignmentId']) for r in rows}) == len(rows), '진행 목록을 확인하세요.')
    return rows


def document(folder, name):
    path = folder / name
    require(path.is_file() and path.resolve() == path, f'{name} 파일을 확인하세요.')
    return path


def job_data(root, row, model):
    aid = assignment_id(row['assignmentId'])
    job = identifier(model['jobId'])
    require(model['assigned'] is True and model['state'] == 'in_progress', '담당 작업이 아닙니다.')
    require(row['inputFile'] and model['resultFile'] == result_name(model['name']), '작업 경로가 다릅니다.')
    folder = assignment_folder(root, row)
    target = folder / model['resultFile']
    for path in (target, target.with_suffix('.receipt.json'), root / 'outbox' / f'{aid}_{job}.json'):
        require(not path.exists() and not path.is_symlink(), '결과, 접수증 또는 전송 대기 파일이 이미 있습니다.')

    path = document(folder, 'input.json')
    require(path.stat().st_size <= 3_000_000, '입력 크기를 확인하세요.')
    raw = path.read_bytes()
    require(hashlib.sha256(raw).hexdigest() == row['inputDigest'], '입력이 갱신 중이거나 변경되었습니다.')
    source = json.loads(raw)
    require(all(source[k] == row[k] for k in ('assignmentId', 'requestId', 'applicationNumber', 'models'))
            and model in source['models'], '입력과 배정 정보가 다릅니다.')
    require(source['claims'] and source['claimSetId'] and type(source['maxDocuments']) is int
            and source['maxDocuments'] > 0, '청구범위와 문헌 수를 확인하세요.')
    date.fromisoformat(source['searchReferenceDate'])
    require(source.get('publicationFile') == PDF_FILE and row.get('publicationFile') == PDF_FILE,
            '공개공보 다운로드 대기 중입니다.')
    pdf = document(folder, PDF_FILE)
    require(pdf.stat().st_size <= 32 * 1024 * 1024, '공보 크기를 확인하세요.')
    with pdf.open('rb') as stream:
        require(stream.read(5) == b'%PDF-', 'PDF 원문을 확인하세요.')
        digest = hashlib.sha256()
        for block in iter(lambda: stream.read(262144), b''):
            digest.update(block)
    # A different model can finish while research is underway. Ignore just that
    # activity, while binding the result to this model, PDF and frozen input.
    snapshot = {k: v for k, v in source.items() if k != 'models'}
    digest.update(encode([snapshot, model, row['inputFile']]))
    return source, target, digest.hexdigest()


def plan(index, name):
    jobs, skipped, others = [], [], set()
    for row in load_rows(index):
        for model in row['models']:
            if not model['assigned'] or model['state'] != 'in_progress':
                continue
            if model['name'].casefold() != name.casefold():
                others.add(model['name'])
                continue
            try:
                source, target, fingerprint = job_data(index.parent, row, model)
            except LOCAL_ERRORS as err:
                message = str(err) if isinstance(err, PortalError) else '입력 파일을 확인하세요.'
                skipped.append({'applicationNumber': row['applicationNumber'], 'reason': message})
                continue
            jobs.append({'assignmentId': source['assignmentId'], 'jobId': model['jobId'], 'model': model['name'],
                         'applicationNumber': source['applicationNumber'], 'input': str(target.parent / 'input.json'),
                         'pdf': str(target.parent / PDF_FILE), 'maxDocuments': min(5, source['maxDocuments']),
                         'fingerprint': fingerprint})
    return {'queue': str(index), 'jobs': jobs, 'skipped': skipped, 'otherModels': sorted(others)}


def verify_report(data, source, model, no_matches):
    check_result(data, source, model)
    docs = data['documents']
    field(data, 'overallReportMd', 120000)
    require(len(docs) <= 5, '표준 검색 프롬프트의 최대 문헌 수는 5건입니다.')
    require(bool(docs) != no_matches, '조사를 마친 뒤 문헌이 없을 때만 --no-matches를 지정하세요.')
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


def publish(target, data):
    # The sync process must see either a complete JSON or no file at all.
    with tempfile.NamedTemporaryFile(dir=target.parent, suffix='.tmp', delete=False) as f:
        tmp = Path(f.name)
    try:
        tmp.write_bytes(encode(data))
        if os.name == 'nt':
            tmp.rename(target)  # Windows rejects an existing destination.
        else:
            os.link(tmp, target)  # Same no-clobber behavior on POSIX.
    finally:
        tmp.unlink(missing_ok=True)


def draft_path(work, run, job):
    return work / (run + '-' + identifier(job) + '.tmp')


def save(index, work, run, job, no_matches):
    expected = run['jobs'].get(identifier(job))
    require(expected, '이번 조사 목록에 없는 작업입니다.')
    draft = draft_path(work, run['id'], job)
    data = read(document(work, draft.name))
    for row in load_rows(index):
        for model in row['models']:
            if model['jobId'] != job:
                continue
            source, target, fingerprint = job_data(index.parent, row, model)
            require(fingerprint == expected, '배정 또는 자료가 바뀌었습니다. 다음 실행에서 다시 조사하세요.')
            verify_report(data, source, model, no_matches)
            publish(target, data)
            draft.unlink(missing_ok=True)
            return {'status': 'saved', 'result': str(target), 'documents': len(data['documents'])}
    raise PortalError('회수되거나 종료된 배정입니다.')


def dispatch(index, args):
    if args.command == 'status':
        return plan(index, args.model)
    work = index.parent / '.portal-prior-art'
    require(work.resolve() == work, '조사 임시 폴더 경로를 확인하세요.')
    with exclusive(work):
        state = work / 'active.json'
        active = read(document(work, state.name)) if state.exists() else None
        if active and active['expires'] <= time.time():
            active = None
        if args.command == 'begin':
            if active:
                return {'status': 'busy'}
            info = plan(index, args.model)
            if not info['jobs']:
                return dict(info, status='idle')
            token = secrets.token_hex(16)
            jobs = {}
            for item in info['jobs']:
                job = item['jobId']
                jobs[job] = item.pop('fingerprint')
                item['draft'] = str(draft_path(work, token, job))
            write(state, {'id': token, 'expires': time.time() + RUN_SECONDS, 'jobs': jobs})
            return dict(info, status='ready', run=token)
        require(active and active['id'] == args.run and re.fullmatch('[0-9a-f]{32}', args.run),
                '실행이 종료되었거나 다른 실행입니다.')
        if args.command == 'finish':
            state.unlink()
            return {'status': 'finished'}
        result = save(index, work, active, args.job, args.no_matches)
        del active['jobs'][args.job]
        active['expires'] = time.time() + RUN_SECONDS
        write(state, active)
        return result


def main():
    parser = argparse.ArgumentParser(description='PC 진행 목록에서 조사할 의뢰를 확인하고 결과를 저장합니다.')
    parser.add_argument('--queue', default=os.environ.get('PRIOR_ART_QUEUE'), help='동기화 프로그램이 표시한 queue.json 경로')
    commands = parser.add_subparsers(dest='command', required=True)
    for cmd in ('status', 'begin'):
        commands.add_parser(cmd).add_argument('--model', default='chatgpt')
    commands.add_parser('finish').add_argument('run')
    save_cmd = commands.add_parser('save')
    save_cmd.add_argument('run')
    save_cmd.add_argument('job')
    save_cmd.add_argument('--no-matches', action='store_true')
    args = parser.parse_args()
    try:
        result = dispatch(locate(args.queue), args)
        print(json.dumps(result, ensure_ascii=False))
    except LOCAL_ERRORS as err:
        print(str(err) if isinstance(err, PortalError) else '진행 목록, 파일 권한 또는 JSON 형식을 확인하세요.',
              file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
