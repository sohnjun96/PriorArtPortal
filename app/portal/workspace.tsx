import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import AppIcon from '@/app/components/app-icon';
import ApplicationNumberForm from './application-number';
import { call, dateText, Download, Empty, Heading, modelText, numberText, problem, ScopePicker, Status, timeText, useData, usePortal } from './common';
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
    <Heading title="새 의뢰">
      <button aria-label="내 의뢰로 돌아가기" disabled={busy} onClick={() => go({ page: 'requests' })}><AppIcon name="arrow-left" />내 의뢰</button>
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
      <div className="pp-head">
        <h2>{lookup.title}</h2>
        {lookup.history.length > 0 && <button type="button" className="pp-small" aria-haspopup="dialog"
          onClick={() => historyDialog.current?.showModal()}>행정처리 이력 ({lookup.history.length})</button>}
      </div>
      <dl className="pp-meta">
        <div><dt>출원일</dt><dd>{lookup.applicationDate}</dd></div>
        <div><dt>공개번호</dt><dd>{numberText(lookup.publicationNumber)}</dd></div>
        <div><dt>공개일</dt><dd>{lookup.publicationDate}</dd></div>
        <div><dt>CPC</dt><dd>{lookup.cpc.join(', ') || '미확인'}</dd></div>
      </dl>
      {!!lookup.priorities?.length && <div className="pp-hint"><b>우선권 주장</b>
        {lookup.priorities.map((priority, i) => <p key={i}>{[priority.country, priority.number, priority.date].filter(Boolean).join(' · ')}</p>)}
      </div>}
      {lookup.history.length > 0 && <dialog className="pp-work-dialog pp-work-request" aria-label="행정처리 이력" ref={historyDialog}>
          <div className="pp-head">
            <h2>행정처리 이력</h2>
            <button type="button" aria-label="닫기" onClick={() => historyDialog.current?.close()}><AppIcon name="x" size={20} /></button>
          </div>
          <dl>{lookup.history.map((event, i) =>
            <Fragment key={i}><dt>{event.date}</dt><dd>{event.title}</dd></Fragment>)}</dl>
      </dialog>}
      {bureau !== '샘플' && lookup.warnings.map((text, i) => <div className="pp-hint" key={i}>{text}</div>)}
      {set ? <>
        <div className="pp-request-fields">
          <label>
            <span>청구범위 {lookup.claimSets.length > 1 && <small>({lookup.claimSets.length}개 버전)</small>}</span>
            {lookup.claimSets.length > 1
              ? <select className="pp-claim-version" value={index} disabled={busy} onChange={e => {
                setIndex(Number(e.target.value));
                setSelected([]);
                resetToken(crypto.randomUUID());
              }}>
                {lookup.claimSets.map((s, i) => <option key={s.claimSetId} value={i}>{versionText(s)}</option>)}
              </select>
              : <output className="pp-fixed-version">{versionText(set)}</output>}
          </label>
          <label>검색 기준일<input type="date" name="date" required defaultValue={lookup.applicationDate} />
            {!!lookup.priorities?.length && <small>우선일을 확인하세요.</small>}
          </label>
        </div>
        <fieldset key={set.claimSetId} disabled={busy}>
          <legend>중점 청구항 <small aria-live="polite">{selected.length ? selected.length + '개 선택' : '전체 조사'}</small></legend>
          <div className="pp-claims">{set.claims.map(c => <label key={c.number} className="pp-check">
            <input type="checkbox" checked={selected.includes(c.number)} onChange={e => setSelected(e.target.checked ? [...selected, c.number] : selected.filter(n => n !== c.number))} />
            <span><strong>제{c.number}항</strong> {c.text}</span>
          </label>)}</div>
        </fieldset>
        <label>요청사항 (선택)<textarea name="notes" rows={2} maxLength={2000} placeholder="중점 조사할 기술, 참고 문헌 등" /></label>
        <div className="pp-head"><small className="pp-expiry" title={timeText(lookup.expiresAt)}><AppIcon name="clock-circle" size={16} />
          조회 만료 {new Date(lookup.expiresAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' })}</small>
          <button disabled={busy} className="pp-primary">의뢰하기</button></div>
      </> : <p>원문을 확인한 청구범위가 없어 의뢰할 수 없습니다.</p>}
    </form>}
  </>;
}

function versionText(set: Lookup['claimSets'][number]) {
  return [set.versionLabel, !set.versionLabel.includes(set.sourceDate) && set.sourceDate, '총 ' + set.claims.length + '항']
    .filter(Boolean).join(' · ');
}

function Pager({ stack, update, next }: { stack: string[]; update: (value: string[]) => void; next?: string }) {
  return (next || stack.length > 0) && <div className="pp-row pp-pager">
    <button disabled={!stack.length} onClick={() => update(stack.slice(0, -1))}>이전</button>{stack.length + 1}
    <button disabled={!next} onClick={() => next && update(stack.concat(next))}>다음</button>
  </div>;
}

type Case = RequestRow | Job;
type Action = (job: Job, op: 'claim' | 'release' | 'failure' | 'retry' | 'recall', success: string, reason?: string) => void;

function CaseRow({ item, state, open, details, children }: {
  item: Case; state: string; open?: () => void; details?: () => void; children: ReactNode;
}) {
  const { busy, scope } = usePortal();
  const number = numberText(item.applicationNumber);
  const request = 'jobs' in item;
  return <tr className="pp-work-row" data-clickable={!!open && !busy} onClick={event => {
    if (!open || busy || event.defaultPrevented || !(event.target instanceof Element)) return;
    if (event.target.closest('button, a, dialog, input, select, textarea') || window.getSelection()?.type === 'Range') return;
    open();
  }}>
    <th scope="row" className="pp-work-number">{details || open
      ? <button className="pp-work-link" type="button" disabled={busy} onClick={details ?? open}
          aria-haspopup={details ? 'dialog' : undefined} title={details && '의뢰 상세'} aria-label={details && number + ' 상세 보기'}>{number}</button> : number}</th>
    <td className="pp-work-title">{request
      ? <span className="pp-request-title" title={item.title}>
          {item.demo && scope !== 'demo' && <span className="pp-demo-label">데모</span>}{item.title}
        </span>
      : <>{item.title}{item.versionLabel && <small>{item.versionLabel}</small>}</>}</td>
    {request ? <td className="pp-work-date"><time dateTime={item.requestedAt} title={timeText(item.requestedAt)}>{dateText(item.requestedAt)}</time></td>
      : <td className="pp-work-summary">{modelText(item.model)}</td>}
    <td className="pp-work-state"><Status state={state} /></td>
    <td className="pp-work-action"><div>{children ?? '—'}</div></td>
  </tr>;
}

function WorkList({ requests = false, children }: { requests?: boolean; children: ReactNode }) {
  return <div className="pp-work-list" data-requests={requests}>
    <table aria-label={requests ? '내 의뢰 목록' : 'AI 검색 목록'}>
      <thead><tr>
        <th scope="col">출원번호</th><th scope="col">발명의 명칭</th>
        <th scope="col">{requests ? '의뢰일' : 'AI 모델'}</th>
        <th scope="col">{requests ? '진행 상태' : '상태'}</th><th scope="col">{requests ? <span className="ui-sr-only">보기</span> : '작업'}</th>
      </tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>;
}

function openResult(go: Go, item: RequestRow, job: Job) {
  if (job.resultId) go({ page: 'read', from: 'requests', demo: item.demo, title: item.title, resultId: job.resultId, job, jobs: item.jobs });
}

function RequestItem({ item, go, showDetails }: { item: RequestRow; go: Go; showDetails: () => void }) {
  const { busy } = usePortal();
  const next = item.jobs.find(job => job.resultId && !job.evaluated) ?? item.jobs.find(job => job.resultId);
  const open = next ? () => openResult(go, item, next) : showDetails;
  const state = item.state === 'cancelled' ? 'cancelled' : next && !next.evaluated ? 'waiting'
    : item.evaluationState === 'complete' ? 'evaluated' : item.state === 'pending' ? 'in_progress' : item.state;
  return <CaseRow item={item} state={state} open={open} details={showDetails}>
    <button type="button" className="pp-case-open" disabled={busy} onClick={open} data-waiting={state === 'waiting'}
      aria-haspopup={next ? undefined : 'dialog'}>
      {next ? '결과 보기' : '상세 보기'}<span className="pp-chevron pp-chevron-right" aria-hidden="true" />
    </button>
  </CaseRow>;
}

function RequestDetails({ item, go, close }: { item: RequestRow; go: Go; close: () => void }) {
  const { busy, bureau, run, refresh } = usePortal();
  const dialog = useRef<HTMLDialogElement>(null);
  const label = useId();
  const number = numberText(item.applicationNumber);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  function cancel() {
    if (!confirm([number, item.versionLabel].filter(Boolean).join(' · ') + '\n이 의뢰를 취소할까요?')) return;
    close();
    run(async () => {
      await call(bureau, '/requests/' + item.requestId + '/cancel', 'POST', {}); refresh();
    }, '의뢰를 취소했습니다.');
  }
  return <dialog ref={dialog} aria-labelledby={label} className="pp-work-dialog pp-work-request" onCancel={close}>
    <div className="pp-head">
      <h2 id={label}>{item.demo && <span className="pp-demo-label">데모</span>}{number}</h2>
      <button type="button" aria-label="닫기" onClick={close}><AppIcon name="x" size={21} /></button>
    </div>
    <h3>{item.title}</h3>
    <dl>
      <dt>의뢰 일시</dt><dd>{timeText(item.requestedAt)}</dd>
      {item.division && <><dt>심사과</dt><dd>{item.division}</dd></>}
      {!!item.cpc?.length && <><dt>CPC</dt><dd>{item.cpc.join(', ')}</dd></>}
      <dt>검색 기준일</dt><dd>{item.searchReferenceDate}</dd>
      {item.versionLabel && <><dt>청구범위</dt><dd>{item.versionLabel}</dd></>}
      <dt>중점 청구항</dt><dd>{item.targetClaimNumbers?.length ? item.targetClaimNumbers.map(n => '제' + n + '항').join(', ') : '전체'}</dd>
      {item.searchNotes && <><dt>요청사항</dt><dd>{item.searchNotes}</dd></>}
      {item.state !== 'cancelled' && item.jobs.length > 1 && <>
        <dt>납품</dt><dd>{item.jobs.filter(job => job.resultId).length} / {item.jobs.length}건</dd>
      </>}
    </dl>
    {item.jobs.map(job => <div className="pp-work-model" key={job.jobId}>
      <strong>{modelText(job.model)}</strong><Status state={job.evaluated ? 'evaluated' : job.state} />
      {job.resultId && <button className={job.evaluated ? 'pp-small' : 'pp-primary pp-small'} disabled={busy}
        onClick={() => { dialog.current?.close(); openResult(go, item, job); }}>{job.evaluated ? '결과 보기' : '결과 평가'}</button>}
    </div>)}
    {item.canCancel && <div className="pp-work-options">
      <button className="pp-danger pp-small" disabled={busy} onClick={cancel}>의뢰 취소</button>
    </div>}
  </dialog>;
}

const tabs = [
  ['all', '전체'], ['searching', '조사 중'], ['waiting', '평가 대기'], ['evaluated', '평가 완료'], ['cancelled', '취소'],
] as const;
type Tab = typeof tabs[number][0];
type Filters = { tab: Tab; q: string; month: string; stack: string[] };
export const initialFilters: Filters = { tab: 'all', q: '', month: '', stack: [] };
type Overview = {
  items: RequestRow[]; used?: number; limit?: number; nextCursor?: string;
  counts: Record<Tab, number>; months: string[];
};

export function Requests({ go, actor, filters, setFilters }: {
  go: Go; actor: Actor; filters: Filters; setFilters: (value: Filters) => void;
}) {
  const { busy, refresh, revision, bureau, scope, dataPrefix } = usePortal();
  const canRequest = actor.bureau === bureau || actor.role === 'admin';
  const [selected, setSelected] = useState<RequestRow>();
  const { q, tab, month, stack } = filters;
  const [search, setSearch] = useState(q);
  useEffect(() => {
    if (search === q) return;
    const timer = setTimeout(() => setFilters({ ...filters, q: search, stack: [] }), 250);
    return () => clearTimeout(timer);
  }, [search, q, filters, setFilters]);
  const query = new URLSearchParams({ overview: '1' });
  if (scope === 'combined') query.set('includeDemo', '1');
  if (q.trim()) query.set('q', q.trim());
  if (month) query.set('month', month);
  if (tab !== 'all') query.set('status', tab);
  if (stack.length) query.set('cursor', stack.at(-1)!);
  const { data, previous, error } = useData<Overview>(bureau, dataPrefix + '/requests?' + query, revision);
  const summary = data ?? previous;
  const months = new Set([...(summary?.months ?? []), ...(month ? [month] : [])]);
  const filter = (patch: Partial<Filters>) => setFilters({ ...filters, stack: [], q: search, ...patch });
  return <>
    <Heading title="내 의뢰">
      <div className="pp-row pp-request-tools">
        {actor.role === 'admin' && <ScopePicker />}
        <button className="pp-request-refresh" onClick={refresh} aria-label="새로고침" title="새로고침" disabled={busy}>
          <AppIcon name="refresh" size={19} />
        </button>
        {canRequest && summary?.limit !== undefined && summary.used !== undefined &&
          <span className="pp-work-limit" title={'총 ' + summary.limit + '건'}>남은 의뢰 <strong>{Math.max(0, summary.limit - summary.used)}건</strong></span>}
        {canRequest ? <button disabled={busy} className="pp-primary" onClick={() => go({ page: 'lookup' })}>
          <AppIcon name="plus" size={20} />새 의뢰
        </button> : <a className="pp-text" href={'/' + encodeURIComponent(actor.bureau) + '/portal'}>소속 심사국으로 이동</a>}
      </div>
    </Heading>
    <div className="pp-requests">
      <div className="pp-request-bar">
        <div className="pp-request-tabs" role="group" aria-label="진행 상태">
          {tabs.map(([value, label]) => (value !== 'cancelled' || tab === value || !!summary?.counts.cancelled) &&
            <button key={value} type="button" disabled={busy} aria-pressed={tab === value} onClick={() => filter({ tab: value })}>
              {label} <span>{summary?.counts[value] ?? '–'}</span>
            </button>)}
        </div>
        <div className="pp-request-search">
          <label><AppIcon name="search" size={19} />
            <input type="search" aria-label="출원번호 또는 발명의 명칭" placeholder="출원번호 또는 발명의 명칭"
              maxLength={120} value={search} onChange={e => setSearch(e.target.value)} />
          </label>
          <label><AppIcon name="calendar" size={18} />
            <select aria-label="의뢰월" value={month} onChange={e => filter({ month: e.target.value })}>
              <option value="">전체 기간</option>
              {Array.from(months, value => <option key={value} value={value}>{value.slice(0,4)}년 {Number(value.slice(5))}월</option>)}
            </select>
            <span className="pp-chevron" aria-hidden="true" />
          </label>
        </div>
      </div>
      <div aria-busy={!data && !error}>
        {error ? <div role="alert" className="pp-hint pp-alert">{problem(error)} <button onClick={refresh}>다시 시도</button></div>
          : !data ? <div role="status" className="pp-wait">불러오는 중</div>
          : data.items.length ? <WorkList requests>{data.items.map(item =>
            <RequestItem key={item.requestId} item={item} go={go} showDetails={() => setSelected(item)} />)}</WorkList>
          : <Empty>{q || month || tab !== 'all' ? '조건에 맞는 의뢰가 없습니다.' : '의뢰 내역이 없습니다.'}</Empty>}
      </div>
    </div>
    {data && <Pager stack={stack} update={stack => { setFilters({ ...filters, stack }); window.scrollTo(0, 0); }} next={data.nextCursor} />}
    {selected && <RequestDetails item={selected} go={go} close={() => setSelected(undefined)} />}
  </>;
}

function JobActions({ job, act }: { job: Job; act: Action }) {
  const { busy, run } = usePortal();
  const content = job.prompt?.content;
  const dialog = useRef<HTMLDialogElement>(null);
  const label = useId();
  const close = () => dialog.current?.close();
  return <>
    <button type="button" className="pp-small" aria-haspopup="dialog" disabled={busy}
      onClick={() => dialog.current?.showModal()}>{job.state === 'in_progress' ? '작업 관리' : '자료 받기'}</button>
    <dialog ref={dialog} aria-labelledby={label} className="pp-work-dialog">
      <div className="pp-head">
        <h2 id={label}>{numberText(job.applicationNumber)} · {modelText(job.model)}</h2>
        <button type="button" aria-label="닫기" onClick={close}><AppIcon name="x" size={21} /></button>
      </div>
      {job.versionLabel && <small>{job.versionLabel}</small>}
      {job.prompt && <div className="pp-job-prompt">
        <strong>{job.prompt.modelVersion} · 프롬프트 {job.prompt.version}</strong>
        {job.prompt.effectiveDate && <small>자동 적용일 {job.prompt.effectiveDate}</small>}
        {job.prompt.description && <p>{job.prompt.description}</p>}
      </div>}
      <div className="pp-work-options" onClick={event => {
        if (event.target instanceof Element && event.target.closest('button')) close();
      }}>
        <Download path={'/jobs/' + job.jobId + '/publication'}>공개공보 PDF</Download>
        <Download path={'/jobs/' + job.jobId + '/claims'}>청구범위 JSON</Download>
        {content && <button className="pp-small" type="button" disabled={busy} onClick={() => run(async () => {
          try { await navigator.clipboard.writeText(content); }
          catch { throw new Error('클립보드 권한을 확인해 주세요.'); }
        }, '프롬프트를 복사했습니다.')}>프롬프트 복사</button>}
      </div>
      {job.state === 'in_progress' && <div className="pp-work-options">
        {job.mine && job.leaseId ? <>
          <button disabled={busy} className="pp-small" onClick={() => {
            if (!confirm('이 작업을 대기 목록으로 돌려보낼까요?')) return;
            close();
            act(job, 'release', '작업을 반납했습니다.');
          }}>작업 반납</button>
          <button disabled={busy} className="pp-small pp-danger" onClick={() => {
            const reason = prompt('검색에 실패한 이유를 입력하세요.')?.trim();
            if (!reason) return;
            close();
            act(job, 'failure', '실패 사유를 등록했습니다.', reason);
          }}>검색 실패 등록</button>
        </> : <button className="pp-small pp-danger" disabled={busy} onClick={() => {
          if (!confirm('작업을 회수할까요? 기존 담당자는 납품할 수 없으며 작업은 대기 목록으로 돌아갑니다.')) return;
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
  const open = active ? () => go({ page: 'deliver', job })
    : job.resultId ? () => go({ page: 'read', resultId: job.resultId!, title: job.title, from: 'jobs', job }) : undefined;
  let action: ReactNode;
  if (job.state === 'queued') action = <button className="pp-primary pp-small" disabled={busy} onClick={() =>
    act(job, 'claim', '조사를 시작했습니다.')}>조사 시작</button>;
  else if (open) action = <button className={active ? 'pp-primary pp-small' : 'pp-small'} disabled={busy} onClick={open}>
    {active ? '결과 납품' : '결과 보기'}</button>;
  else if (admin && job.state === 'failed') action = <button className="pp-small" disabled={busy} onClick={() =>
    act(job, 'retry', '대기 목록으로 옮겼습니다.')}>대기로 전환</button>;
  const canManage = admin || active;
  return <CaseRow item={job} state={job.state} open={open}>
    {action || canManage ? <>{action}{canManage && <JobActions job={job} act={act} />}</> : null}
  </CaseRow>;
}

export function Jobs({ go, actor }: { go: Go; actor: Actor }) {
  const { run, busy, bureau, refresh, revision } = usePortal();
  const [state, setState] = useState('');
  const [model, setModel] = useState('');
  const [stack, update] = useState<string[]>([]);
  const query = new URLSearchParams({ includeModels: '1' });
  if (state) query.set('state', state);
  if (model) query.set('model', model);
  if (stack.length) query.set('cursor', stack.at(-1)!);
  const { data, error } = useData<{ items: Job[]; models?: string[]; nextCursor?: string }>(bureau, '/jobs?' + query, revision);
  const models = data?.models ?? (model ? [model] : []);
  const act: Action = (job, op, success, reason) => run(async () => {
    const path = (op === 'retry' || op === 'recall' ? '/admin' : '') + '/jobs/' + job.jobId + '/' + op;
    await call(bureau, path, 'POST', op === 'recall' ? { assignmentRevision: job.assignmentRevision } : { leaseId: job.leaseId, reason });
    refresh();
  }, success);
  return <>
    <Heading title="AI 검색">
      <div className="pp-tools pp-work-filters">
        <select aria-label="AI 모델" value={model} disabled={busy} onChange={e => { setModel(e.target.value); update([]); }}>
          <option value="">전체 모델</option>
          {models.map(name => <option key={name} value={name}>{modelText(name)}</option>)}
        </select>
        <select aria-label="조사 상태" value={state} disabled={busy} onChange={e => { setState(e.target.value); update([]); }}>
          <option value="">전체 상태</option><option value="queued">조사 대기</option><option value="in_progress">조사 중</option>
          <option value="failed">조사 실패</option><option value="delivered">납품 완료</option>
          <option value="cancelled">취소</option>
        </select>
        <button disabled={busy} aria-label="새로고침" title="새로고침" onClick={refresh}><AppIcon name="refresh" /></button>
      </div>
    </Heading>
    {error ? <div role="alert" className="pp-hint pp-alert">{problem(error)} <button onClick={refresh}>다시 시도</button></div>
      : !data ? <div className="pp-wait" role="status">불러오는 중</div> : <>
      {data.items.length ? <WorkList>{data.items.map(job =>
        <JobItem key={job.jobId} job={job} go={go} admin={actor.role === 'admin'} act={act} />)}</WorkList>
        : <Empty>{state || model ? '조건에 맞는 작업이 없습니다.' : '검색 작업이 없습니다.'}</Empty>}
      <Pager stack={stack} update={update} next={data.nextCursor} />
    </>}
  </>;
}
