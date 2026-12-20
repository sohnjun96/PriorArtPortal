import { useId, useState, type ReactNode } from 'react';
import AppIcon from '@/app/components/app-icon';
import ApplicationNumberForm from './application-number';
import { call, Data, Download, Empty, Heading, modelText, numberText, Status, timeText, usePortal } from './common';
import type { Actor, Go, Job, Lookup, RequestRow } from './types';

export function NewRequest({ go }: { go: Go }) {
  const { bureau, run, busy } = usePortal();
  const [lookup, setLookup] = useState<Lookup>();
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
      {lookup.history.length > 0 && <details><summary>행정처리 이력 {lookup.history.length}건</summary>
        {lookup.history.map((event, i) => <p key={i}>{event.date} · {event.title}</p>)}
      </details>}
      {bureau !== '샘플' && lookup.warnings.map((text, i) => <div className="pp-hint" key={i}>{text}</div>)}
      {set ? <>
        <label>조사 대상 청구범위<select value={index} onChange={e => { setIndex(Number(e.target.value)); setSelected([]); }}>
          {lookup.claimSets.map((s, i) => <option key={s.claimSetId} value={i}>{s.versionLabel} · {s.sourceDate} · {s.claims.length}개 항</option>)}
        </select></label>
        <fieldset><legend>중점 조사 청구항</legend>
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

function CaseRow({ item, state, summary, action, expandLabel = '상세 보기', children }: {
  item: Case; state: string; summary: ReactNode; action?: ReactNode; expandLabel?: string; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const number = numberText(item.applicationNumber);
  const toggle = () => setOpen(value => !value);
  return <tbody>
    <tr className="pp-work-row">
      <th scope="row">
        <button type="button" className="pp-work-number" aria-expanded={open} aria-controls={id}
          aria-label={number + ('model' in item ? ' ' + modelText(item.model) : '') + ' 상세 정보'} onClick={toggle}>{number}</button>
      </th>
      <td className="pp-work-title"><span title={item.title}>{item.title}</span></td>
      <td className="pp-work-summary">{summary}</td>
      <td className="pp-work-state"><Status state={state} /></td>
      <td className="pp-work-action">{action ?? <button type="button" className="pp-small" onClick={toggle}
        aria-controls={id} aria-expanded={open}>{open ? '접기' : expandLabel}</button>}</td>
    </tr>
    <tr id={id} hidden={!open} className="pp-work-details"><td colSpan={5}>
      {open && <>
        <h3>{item.title}</h3>
        <dl>
          <div><dt>의뢰일시</dt><dd>{timeText(item.requestedAt)}</dd></div>
          <div><dt>소속</dt><dd>{item.bureau} · {item.division}</dd></div>
          <div><dt>CPC</dt><dd>{item.cpc?.join(', ') || '미확인'}</dd></div>
          <div><dt>검색 기준일</dt><dd>{item.searchReferenceDate || '—'}</dd></div>
          <div><dt>청구범위</dt><dd>{item.versionLabel || item.claimSetId}</dd></div>
          <div><dt>조사 대상</dt><dd>{item.targetClaimNumbers?.length ? '제' + item.targetClaimNumbers.join(', ') + '항' : '전체 청구항'}</dd></div>
          <div><dt>의뢰번호</dt><dd>{item.requestId}</dd></div>
        </dl>
        {item.searchNotes && <p><b>요청사항</b> {item.searchNotes}</p>}
        {children}
      </>}
    </td></tr>
  </tbody>;
}

function WorkList({ requests = false, children }: { requests?: boolean; children: ReactNode }) {
  return <div className="pp-work-list">
    <table aria-label={requests ? '내 의뢰 목록' : '조사 작업 목록'}>
      <thead><tr>
        <th scope="col">출원번호</th><th scope="col">발명의 명칭</th>
        <th scope="col">{requests ? '납품 현황' : 'AI 모델'}</th>
        <th scope="col">진행 상태</th><th scope="col">작업</th>
      </tr></thead>
      {children}
    </table>
  </div>;
}

function RequestItem({ item, go }: { item: RequestRow; go: Go }) {
  const { busy, bureau, run, refresh } = usePortal();
  const results = item.jobs.filter(job => job.resultId);
  const outstanding = results.find(job => !job.evaluated);
  const state = item.state !== 'complete' ? item.state
    : item.evaluationState === 'complete' ? 'evaluated' : item.evaluationState === 'partial' ? 'rating' : 'waiting';
  const open = (job: Job) => {
    if (job.resultId) go({ page: 'read', from: 'requests', title: item.title, resultId: job.resultId, job });
  };
  const next = outstanding || (results.length === 1 ? results[0] : undefined);
  return <CaseRow item={item} state={state} expandLabel={results.length ? '보고서 목록' : '상세 보기'}
    summary={item.state === 'cancelled' ? '—' : <><span className="pp-work-mobile">납품 </span>{results.length} / {item.jobs.length}건</>}
    action={next && <button className={outstanding ? 'pp-primary pp-small' : 'pp-small'} disabled={busy}
      title={modelText(next.model)} onClick={() => open(next)}>{outstanding ? '보고서 평가' : '보고서 보기'}</button>}>
    <div className="pp-work-models">
      {item.jobs.map(job => <div key={job.jobId}>
        <strong>{modelText(job.model)}</strong><Status state={job.evaluated ? 'evaluated' : job.state} />
        {job.resultId && <button className="pp-small" disabled={busy} onClick={() => open(job)}>
          {job.evaluated ? '보고서와 평가 보기' : '보고서 평가하기'}<AppIcon name="arrow-right" size={16} />
        </button>}
      </div>)}
    </div>
    {item.canCancel && <div className="pp-row"><button className="pp-danger pp-small" disabled={busy} onClick={() => {
      if (confirm('착수 전인 이 의뢰를 취소할까요?')) run(async () => {
        await call(bureau, '/requests/' + item.requestId + '/cancel', 'POST', {}); refresh();
      }, '의뢰를 취소했습니다.');
    }}>의뢰 취소</button></div>}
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
  return <CaseRow item={job} state={job.state} summary={modelText(job.model)} action={action}>
    {job.failureReason && <p><b>실패 사유</b> {job.failureReason}</p>}
    {job.state === 'in_progress' && !active && <p>다른 담당자가 조사 중입니다.</p>}
    {(admin || (job.state === 'in_progress' && job.mine)) && <div className="pp-row">
      <Download path={'/jobs/' + job.jobId + '/publication'}>공개공보 PDF</Download>
      <Download path={'/jobs/' + job.jobId + '/claims'}>청구범위 JSON</Download>
      {admin && !active && job.state === 'in_progress' && <button className="pp-small pp-danger" disabled={busy} onClick={() => {
        if (confirm('현재 담당자의 작업을 회수할까요? 기존 담당자는 납품할 수 없고, 작업은 대기 목록으로 돌아갑니다.'))
          act(job, 'recall', '작업을 회수했습니다.');
      }}>작업 회수</button>}
      {active && <>
        <button disabled={busy} className="pp-small" onClick={() => {
          if (confirm('다른 사람이 이 조사를 맡을 수 있도록 반납할까요?')) act(job, 'release', '작업을 반납했습니다.');
        }}>반납</button>
        <button disabled={busy} className="pp-small pp-danger" onClick={() => {
          const reason = prompt('검색에 실패한 이유를 입력하세요.')?.trim();
          if (reason) act(job, 'failure', '실패 사유를 등록했습니다.', reason);
        }}>실패 등록</button>
      </>}
    </div>}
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
    <Heading title="조사 작업">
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
        : <Empty>조회 조건에 맞는 조사 작업이 없습니다.</Empty>}
      <Pager stack={stack} update={update} next={data.nextCursor} />
    </>}</Data>
  </>;
}
