import { Fragment, useId, useRef, useState, type ReactNode } from 'react';
import AppIcon from '@/app/components/app-icon';
import ApplicationNumberForm from './application-number';
import { call, Data, Download, Empty, Heading, modelText, numberText, Status, timeText, usePortal } from './common';
import type { Actor, Go, Job, Lookup, RequestRow } from './types';

export function NewRequest({ go }: { go: Go }) {
  const { bureau, run, busy } = usePortal();
  const [lookup, setLookup] = useState<Lookup>();
  const historyDialog = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(0);
  const [selected, setSelected] = useState<number[]>([]);
  const set = lookup?.claimSets[index];
  const [token, resetToken] = useState('');
  return <>
    <Heading title="조사 의뢰">
      <button disabled={busy} onClick={() => go({ page: 'requests' })}><AppIcon name="arrow-left" />목록으로</button>
    </Heading>
    <ApplicationNumberForm onEdit={() => setLookup(undefined)} onLookup={applicationNumber => run(async () => {
      const data = await call<Lookup>(bureau, '/applications/lookup', 'POST', { applicationNumber });
      setLookup(data); setIndex(0); setSelected([]); resetToken(crypto.randomUUID());
    })} />
    {lookup && <form className="pp-card pp-stack" onSubmit={e => {
      e.preventDefault();
      const fields = new FormData(e.currentTarget);
      if (!set) return;
      run(async () => {
        await call(bureau, '/requests', 'POST', {
          lookupId: lookup.lookupId, claimSetId: set.claimSetId, targetClaimNumbers: selected,
          searchNotes: fields.get('notes'), searchReferenceDate: fields.get('date') || undefined,
        }, token);
        go({ page: 'requests' });
      }, '조사 의뢰를 접수했습니다.');
    }}>
      <div><span className="pp-eyebrow">{numberText(lookup.applicationNumber)}</span><h2>{lookup.title}</h2></div>
      <dl className="pp-meta">
        <div><dt>출원일</dt><dd>{lookup.applicationDate}</dd></div>
        <div><dt>공개번호</dt><dd>{lookup.publicationNumber}</dd></div>
        <div><dt>공개일</dt><dd>{lookup.publicationDate}</dd></div>
        <div><dt>CPC</dt><dd>{lookup.cpc.join(', ') || '미확인'}</dd></div>
      </dl>
      {!!lookup.priorities?.length && <div className="pp-hint"><b>우선권 주장</b>
        {lookup.priorities.map((priority, i) => <p key={i}>{priority.country} · {priority.number} · {priority.date}</p>)}
      </div>}
      {lookup.history.length > 0 && <div className="pp-row">
        <button type="button" className="pp-small" aria-haspopup="dialog" onClick={() => historyDialog.current?.showModal()}>
          행정처리 이력 {lookup.history.length}건
        </button>
        <dialog className="pp-work-dialog pp-work-request" aria-label="행정처리 이력" ref={historyDialog}>
          <div className="pp-head">
            <h2>행정처리 이력</h2>
            <button type="button" aria-label="닫기" onClick={() => historyDialog.current?.close()}><AppIcon name="x" size={20} /></button>
          </div>
          <dl>{lookup.history.map((event, i) =>
            <Fragment key={i}><dt>{event.date}</dt><dd>{event.title}</dd></Fragment>)}</dl>
        </dialog>
      </div>}
      {bureau !== '샘플' && lookup.warnings.map((text, i) => <div className="pp-hint" key={i}>{text}</div>)}
      {set ? <>
        <label>
          <span>조사 대상 청구범위 {lookup.claimSets.length > 1 && <small>({lookup.claimSets.length}개 버전)</small>}</span>
          <select className="pp-claim-version" value={index} disabled={busy} onChange={e => {
            setIndex(Number(e.target.value));
            setSelected([]);
            resetToken(crypto.randomUUID());
          }}>
            {lookup.claimSets.map((s, i) => <option key={s.claimSetId} value={i}>
              {s.versionLabel}{!s.versionLabel.includes(s.sourceDate) && ' · ' + s.sourceDate} · 총 {s.claims.length}항
            </option>)}
          </select>
        </label>
        <fieldset key={set.claimSetId} disabled={busy}><legend>중점 조사 청구항</legend>
          <small>{selected.length ? selected.length + '개 항 선택' : '미선택 시 전체 청구항 조사'}</small>
          <div className="pp-claims">{set.claims.map(c => <label key={c.number} className="pp-check">
            <input type="checkbox" checked={selected.includes(c.number)} onChange={e => setSelected(e.target.checked ? [...selected, c.number] : selected.filter(n => n !== c.number))} />
            <span><strong>제{c.number}항</strong> {c.text}</span>
          </label>)}</div>
        </fieldset>
        <label>검색 기준일<input type="date" name="date" required defaultValue={lookup.applicationDate} />
          {bureau !== '샘플' && <small>기본값은 출원일입니다. 우선권을 확인하세요.</small>}
        </label>
        <label>조사 요청사항 (선택)<textarea name="notes" rows={3} maxLength={2000} placeholder="중점 조사할 기술이나 기존 검색 문헌 등" /></label>
        <div className="pp-head"><small>조회 만료 · {timeText(lookup.expiresAt)}</small>
          <button disabled={busy} className="pp-primary">조사 의뢰 접수</button></div>
      </> : <p>원문을 확인한 청구범위가 없어 의뢰할 수 없습니다.</p>}
    </form>}
  </>;
}

function Pager({ stack, update, next }: { stack: string[]; update: (value: string[]) => void; next?: string }) {
  return (next || stack.length > 0) && <div className="pp-row pp-pager">
    <button disabled={!stack.length} onClick={() => update(stack.slice(0, -1))}>이전</button>{stack.length + 1}
    <button disabled={!next} onClick={() => next && update(stack.concat(next))}>다음</button>
  </div>;
}

type Case = RequestRow | Job;
type Action = (job: Job, op: 'claim' | 'release' | 'failure' | 'retry' | 'recall', success: string, reason?: string) => void;

function CaseRow({ item, state, summary, number, children }: {
  item: Case; state: string; summary: ReactNode; number?: ReactNode; children: ReactNode;
}) {
  return <tr className="pp-work-row">
    <th scope="row" className="pp-work-number">{number ?? numberText(item.applicationNumber)}</th>
    <td className="pp-work-title">{item.title}{item.versionLabel && <small>{item.versionLabel}</small>}</td>
    <td className="pp-work-summary">{summary}</td>
    <td className="pp-work-state"><Status state={state} /></td>
    <td className="pp-work-action"><div>{children ?? '—'}</div></td>
  </tr>;
}

function WorkList({ requests = false, children }: { requests?: boolean; children: ReactNode }) {
  return <div className="pp-work-list">
    <table aria-label={requests ? '내 의뢰 목록' : 'AI 검색 목록'}>
      <thead><tr>
        <th scope="col">출원번호</th><th scope="col">발명의 명칭</th>
        <th scope="col">{requests ? '납품 현황' : 'AI 모델'}</th>
        <th scope="col">진행 상태</th><th scope="col">작업</th>
      </tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>;
}

function RequestItem({ item, go }: { item: RequestRow; go: Go }) {
  const { busy, bureau, run, refresh } = usePortal();
  const dialog = useRef<HTMLDialogElement>(null);
  const label = useId();
  const number = numberText(item.applicationNumber);
  const results = item.jobs.filter(job => job.resultId);
  const next = results.find(job => !job.evaluated) ?? results[0];
  const state = item.state !== 'complete' ? item.state
    : item.evaluationState === 'complete' ? 'evaluated' : item.evaluationState === 'partial' ? 'rating' : 'waiting';
  const close = () => dialog.current?.close();
  const read = (job: Job) => <button className={job.evaluated ? 'pp-small' : 'pp-primary pp-small'} disabled={busy}
    onClick={event => {
      if (!job.resultId) return;
      event.currentTarget.closest('dialog')?.close();
      go({ page: 'read', from: 'requests', title: item.title, resultId: job.resultId, job, jobs: item.jobs });
    }}>{job.evaluated ? '보고서 보기' : '보고서 평가'}</button>;
  const cancel = item.canCancel ? <button className="pp-danger pp-small" disabled={busy} onClick={() => {
    if (!confirm('착수 전인 이 의뢰를 취소할까요?')) return;
    close();
    run(async () => {
      await call(bureau, '/requests/' + item.requestId + '/cancel', 'POST', {}); refresh();
    }, '의뢰를 취소했습니다.');
  }}>의뢰 취소</button> : null;
  const details = <>
    <button className="pp-work-link" type="button" aria-haspopup="dialog" disabled={busy}
      onClick={() => dialog.current?.showModal()}>{number}</button>
    <dialog ref={dialog} aria-labelledby={label} className="pp-work-dialog pp-work-request">
      <div className="pp-head">
        <h2 id={label}>{number}</h2>
        <button type="button" aria-label="닫기" onClick={close}><AppIcon name="x" size={21} /></button>
      </div>
      <h3>{item.title}</h3>
      <dl>
        <dt>의뢰일시</dt><dd>{timeText(item.requestedAt)}</dd>
        <dt>검색 기준일</dt><dd>{item.searchReferenceDate}</dd>
        {item.versionLabel && <><dt>청구범위</dt><dd>{item.versionLabel}</dd></>}
        <dt>조사 대상</dt><dd>{item.targetClaimNumbers?.length ? '제' + item.targetClaimNumbers.join(', ') + '항' : '전체 청구항'}</dd>
        {item.searchNotes && <><dt>요청사항</dt><dd>{item.searchNotes}</dd></>}
      </dl>
      {item.jobs.map(job => <div className="pp-work-model" key={job.jobId}>
        <strong>{modelText(job.model)}</strong><Status state={job.evaluated ? 'evaluated' : job.state} />
        {job.resultId && read(job)}
      </div>)}
      {cancel && <div className="pp-work-options">{cancel}</div>}
    </dialog>
  </>;
  return <CaseRow item={item} state={state} number={details}
    summary={item.state === 'cancelled' ? '—' : <><span className="pp-work-mobile">납품 </span>{results.length} / {item.jobs.length}건</>}>
    {next ? read(next) : cancel}
  </CaseRow>;
}

export function Requests({ go, canRequest }: { go: Go; canRequest: boolean }) {
  const { busy, refresh } = usePortal();
  const [stack, update] = useState<string[]>([]);
  return <>
    <Heading title="내 의뢰">
      <div className="pp-row">
        <button onClick={refresh} disabled={busy}><AppIcon name="refresh" />새로고침</button>
        {canRequest && <button disabled={busy} className="pp-primary" onClick={() => go({ page: 'lookup' })}>
          <AppIcon name="plus" />새 조사 의뢰
        </button>}
      </div>
    </Heading>
    <Data<{ items: RequestRow[]; used: number; limit: number; nextCursor?: string }> path={'/requests' + (stack.length ? '?cursor=' + encodeURIComponent(stack.at(-1)!) : '')}>
      {data => <>
        <div className="pp-work-limit">{canRequest ? <>의뢰 한도 <strong>{data.used} / {data.limit}건</strong></>
          : <>내 정보에서 소속 심사국으로 이동해 의뢰하세요.</>}</div>
        {data.items.length ? <WorkList requests>{data.items.map(item =>
          <RequestItem key={item.requestId} item={item} go={go} />)}</WorkList>
          : <Empty>등록한 의뢰가 없습니다.</Empty>}
        <Pager stack={stack} update={update} next={data.nextCursor} />
      </>}
    </Data>
  </>;
}

function JobActions({ job, act }: { job: Job; act: Action }) {
  const { busy } = usePortal();
  const dialog = useRef<HTMLDialogElement>(null);
  const label = useId();
  const close = () => dialog.current?.close();
  return <>
    <button type="button" className="pp-small" aria-haspopup="dialog" disabled={busy}
      onClick={() => dialog.current?.showModal()}>관리</button>
    <dialog ref={dialog} aria-labelledby={label} className="pp-work-dialog">
      <div className="pp-head">
        <h2 id={label}>{numberText(job.applicationNumber)} · {modelText(job.model)}</h2>
        <button type="button" aria-label="닫기" onClick={close}><AppIcon name="x" size={21} /></button>
      </div>
      {job.versionLabel && <small>{job.versionLabel}</small>}
      <div className="pp-work-options" onClick={event => {
        if (event.target instanceof Element && event.target.closest('button')) close();
      }}>
        <Download path={'/jobs/' + job.jobId + '/publication'}>공개공보 PDF</Download>
        <Download path={'/jobs/' + job.jobId + '/claims'}>청구범위 JSON</Download>
      </div>
      {job.state === 'in_progress' && <div className="pp-work-options">
        {job.mine && job.leaseId ? <>
          <button disabled={busy} className="pp-small" onClick={() => {
            if (!confirm('다른 사람이 이 조사를 맡을 수 있도록 반납할까요?')) return;
            close();
            act(job, 'release', '작업을 반납했습니다.');
          }}>반납</button>
          <button disabled={busy} className="pp-small pp-danger" onClick={() => {
            const reason = prompt('검색에 실패한 이유를 입력하세요.')?.trim();
            if (!reason) return;
            close();
            act(job, 'failure', '실패 사유를 등록했습니다.', reason);
          }}>실패 등록</button>
        </> : <button className="pp-small pp-danger" disabled={busy} onClick={() => {
          if (!confirm('현재 담당자의 작업을 회수할까요? 기존 담당자는 납품할 수 없고, 작업은 대기 목록으로 돌아갑니다.')) return;
          close();
          act(job, 'recall', '작업을 회수했습니다.');
        }}>작업 회수</button>}
      </div>}
    </dialog>
  </>;
}

function JobItem({ job, go, admin, act }: { job: Job; go: Go; admin: boolean; act: Action }) {
  const { busy } = usePortal();
  const active = job.state === 'in_progress' && job.mine && job.leaseId;
  let action: ReactNode;
  if (job.state === 'queued') action = <button className="pp-primary pp-small" disabled={busy} onClick={() =>
    act(job, 'claim', '조사를 맡았습니다.')}>조사 착수</button>;
  else if (active) action = <button className="pp-primary pp-small" disabled={busy} onClick={() =>
    go({ page: 'deliver', job })}>결과 납품</button>;
  else if (job.resultId) action = <button className="pp-small" disabled={busy} onClick={() =>
    go({ page: 'read', resultId: job.resultId!, title: job.title, from: 'jobs', job })}>납품 결과 보기</button>;
  else if (admin && job.state === 'failed') action = <button className="pp-small" disabled={busy} onClick={() =>
    act(job, 'retry', '대기 목록으로 되돌렸습니다.')}>재배정</button>;
  const canManage = admin || active;
  return <CaseRow item={job} state={job.state} summary={modelText(job.model)}>
    {action || canManage ? <>{action}{canManage && <JobActions job={job} act={act} />}</> : null}
  </CaseRow>;
}

export function Jobs({ go, actor }: { go: Go; actor: Actor }) {
  const { run, busy, bureau, refresh } = usePortal();
  const [state, setState] = useState('');
  const [model, setModel] = useState('');
  const [stack, update] = useState<string[]>([]);
  const query = new URLSearchParams();
  if (state) query.set('state', state);
  if (model) query.set('model', model);
  if (stack.length) query.set('cursor', stack.at(-1)!);
  const act: Action = (job, op, success, reason) => run(async () => {
    const path = (op === 'retry' || op === 'recall' ? '/admin' : '') + '/jobs/' + job.jobId + '/' + op;
    await call(bureau, path, 'POST', op === 'recall' ? { assignmentRevision: job.assignmentRevision } : { leaseId: job.leaseId, reason });
    refresh();
  }, success);
  return <>
    <Heading title="AI 검색">
      <form className="pp-tools pp-work-filters" onSubmit={e => {
        e.preventDefault();
        const value = String(new FormData(e.currentTarget).get('model')).trim();
        if (value === model) refresh();
        else { setModel(value); update([]); }
      }}>
        <label><input name="model" aria-label="모델 이름" placeholder="전체 모델" maxLength={40} /></label>
        <select aria-label="조사 상태" value={state} onChange={e => { setState(e.target.value); update([]); }}>
          <option value="">모든 상태</option><option value="queued">조사 대기</option><option value="in_progress">조사 중</option>
          <option value="failed">조사 실패</option><option value="delivered">납품 완료</option>
          <option value="cancelled">취소</option>
        </select><button disabled={busy}><AppIcon name="search" size={18} />조회</button>
      </form>
    </Heading>
    <Data<{ items: Job[]; nextCursor?: string }> path={'/jobs' + (query.size ? '?' + query : '')}>{data => <>
      {data.items.length ? <WorkList>{data.items.map(job =>
        <JobItem key={job.jobId} job={job} go={go} admin={actor.role === 'admin'} act={act} />)}</WorkList>
        : <Empty>조회 조건에 맞는 검색 건이 없습니다.</Empty>}
      <Pager stack={stack} update={update} next={data.nextCursor} />
    </>}</Data>
  </>;
}
