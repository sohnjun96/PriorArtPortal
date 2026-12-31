import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import AppIcon from '@/app/components/app-icon';
import { NoticePanel } from './notice';
import { Pager } from './pager';
import { defaultJobStates, jobStateNames, jobStates } from '@/app/lib/portal/job-states';
import { requestAvailability, type RequestQuota } from '@/app/lib/portal/quota';
import { MANUAL_SEARCH_INSTRUCTIONS } from '@/app/lib/standard-search-prompt';
import { resultImportPrompt } from './citation-import';
import { BureauPicker, call, dateText, Download, Empty, Heading, modelText, numberText, problem, Status, timeText, useData, usePortal } from './common';
import type { Actor, Go, Job, RequestRow } from './types';

type Case = RequestRow | Job;
type Action = (job: Job, op: 'claim' | 'release' | 'failure' | 'retry' | 'recall', success: string, reason?: string) => void;

function CaseRow({ item, state, open, details, children }: {
  item: Case; state: string; open?: () => void; details?: () => void; children?: ReactNode;
}) {
  const { busy } = usePortal();
  const number = numberText(item.applicationNumber);
  const request = 'jobs' in item;
  const partial = request && item.state === 'partial';
  return <tr className="pp-work-row" data-item={request ? item.requestId : item.jobId} data-clickable={!!open && !busy} onClick={event => {
    if (!open || busy || event.defaultPrevented || !(event.target instanceof Element)) return;
    if (event.target.closest('button, a, dialog, input, select, textarea') || window.getSelection()?.type === 'Range') return;
    open();
  }}>
    <th scope="row" className="pp-work-number">{details || open
      ? <button className="pp-work-link" type="button" disabled={busy} onClick={details ?? open}
          aria-haspopup={details ? 'dialog' : undefined} title={details && '의뢰 상세'} aria-label={details && number + ' 상세 보기'}>{number}</button> : number}</th>
    <td className="pp-work-title">{request
      ? <button type="button" className="pp-case-open" disabled={busy} onClick={open} aria-haspopup={open === details ? 'dialog' : undefined}>
          <span className="pp-request-title" title={item.title}>{item.title}</span>
          {(item.versionLabel || partial) && <small>{item.versionLabel}
            {partial && <span className="pp-partial-result">{item.versionLabel && ' · '}
              결과 {item.jobs.filter(job => job.resultId).length}/{item.jobs.length}건 도착</span>}
          </small>}
        </button>
      : <>{item.title}{item.versionLabel && <small>{item.versionLabel}</small>}
        {item.resultId && item.hasDeliveryDraft && <small>수정 초안 있음</small>}</>}</td>
    {request ? <td className="pp-work-date"><time dateTime={item.requestedAt} title={timeText(item.requestedAt)}>{dateText(item.requestedAt)}</time></td>
      : <td className="pp-work-summary">{modelText(item.model)}</td>}
    <td className="pp-work-state"><Status state={state} /></td>
    <td className="pp-work-action"><div>{children ?? (request ? null : '—')}</div></td>
  </tr>;
}

function WorkList({ requests = false, children, restore }: {
  requests?: boolean; children: ReactNode; restore: (list: HTMLDivElement | null) => void;
}) {
  return <div className="pp-work-list" data-requests={requests} ref={restore}>
    <table aria-label={requests ? '내 의뢰 목록' : 'AI 검색 목록'}>
      <thead><tr>
        <th scope="col">출원번호</th><th scope="col">발명의 명칭</th>
        <th scope="col">{requests ? '의뢰일' : 'AI 모델'}</th>
        <th scope="col">{requests ? '진행 상태' : '상태'}</th>
        <th className="pp-work-action" scope="col">{requests ? '다음 작업' : '작업'}</th>
      </tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>;
}

function openResult(go: Go, item: RequestRow, job: Job, showResults = false) {
  if (job.resultId) go({ page: 'read', from: 'requests', demo: item.demo, title: item.title, resultId: job.resultId, job, jobs: item.jobs, showResults });
}

function resultAction(job: Job) {
  if (job.draftAt != null) return job.evaluated ? '수정 계속' : '이어서 평가';
  return job.evaluated ? '결과 보기' : '평가하기';
}

function RequestItem({ item, go, showDetails }: {
  item: RequestRow; go: Go; showDetails: () => void;
}) {
  const { busy } = usePortal();
  const unfinished = item.jobs.filter(job => job.resultId && (!job.evaluated || job.draftAt != null));
  const next = unfinished.sort((a, b) => (b.draftAt ?? -1) - (a.draftAt ?? -1))[0]
    ?? item.jobs.find(job => job.resultId);
  const open = next ? () => openResult(go, item, next, item.evaluationState === 'complete' && !unfinished.length) : showDetails;
  const state = item.evaluationState === 'reviewing' ? 'reviewing' : next && !next.evaluated ? 'waiting'
    : item.evaluationState === 'complete' ? 'evaluated' : item.state === 'pending' ? 'queued' : item.state;
  const action = next ? resultAction(next) : '의뢰 상세';
  return <CaseRow item={item} state={state} open={open} details={showDetails}>
    <button type="button" className="pp-small pp-request-action" data-pending={!!unfinished.length}
      disabled={busy} onClick={open} aria-haspopup={next ? undefined : 'dialog'}
      aria-label={numberText(item.applicationNumber) + ' ' + action}>{action}</button>
  </CaseRow>;
}

function RequestDetails({ item, go, close, cancelButton }: {
  item: RequestRow; go: Go; close: () => void; cancelButton: ReactNode;
}) {
  const { busy } = usePortal();
  const dialog = useRef<HTMLDialogElement>(null);
  const label = useId();
  const number = numberText(item.applicationNumber);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog ref={dialog} aria-labelledby={label} className="pp-work-dialog pp-work-request" onCancel={close}>
    <div className="pp-head">
      <h2 id={label}>{number}</h2>
      <button type="button" aria-label="닫기" onClick={close}><AppIcon name="x" size={21} /></button>
    </div>
    <h3>{item.title}</h3>
    <dl>
      <dt>의뢰 일시</dt><dd>{timeText(item.requestedAt)}</dd>
      {item.division && <><dt>심사과</dt><dd>{item.division}</dd></>}
      {!!item.cpc?.length && <><dt>CPC</dt><dd>{item.cpc.join(', ')}</dd></>}
      <dt>검색 기준일</dt><dd>{item.searchReferenceDate}</dd>
      {item.versionLabel && <><dt>청구범위</dt><dd>{item.versionLabel}</dd></>}
      {item.searchNotes && <><dt>요청사항</dt><dd>{item.searchNotes}</dd></>}
      {item.jobs.length > 1 && <>
        <dt>조사 결과</dt><dd>{item.jobs.filter(job => job.resultId).length} / {item.jobs.length}건 도착</dd>
      </>}
    </dl>
    {item.jobs.map(job => <div className="pp-work-model" key={job.jobId}>
      <strong>{modelText(job.model)}</strong><Status state={job.evaluated ? 'evaluated' : job.draftAt != null ? 'reviewing' : job.resultId ? 'waiting' : job.state} />
      {job.resultId && <button className={job.evaluated ? 'pp-small' : 'pp-primary pp-small'} disabled={busy}
        onClick={() => { dialog.current?.close(); openResult(go, item, job); }}>
        {resultAction(job)}
      </button>}
    </div>)}
    {cancelButton && <div className="pp-work-options">{cancelButton}</div>}
  </dialog>;
}

function SearchField({ value, change }: { value: string; change: (value: string) => void }) {
  return <label className="pp-work-search">
    <AppIcon name="search" size={19} />
    <input type="search" aria-label="출원번호 또는 발명의 명칭" placeholder="출원번호 또는 명칭"
      maxLength={120} value={value} onChange={event => change(event.target.value)} />
  </label>;
}

type ListFilters = { q: string; page: number };
type ListProps<T extends ListFilters> = {
  go: Go; actor: Actor; filters: T; setFilters: (value: T) => void; returnTo?: string;
};

function useWorkList<T extends ListFilters>({ filters, setFilters, returnTo }: ListProps<T>) {
  const [search, setSearch] = useState(filters.q);
  const pending = useRef(returnTo);
  useEffect(() => {
    if (search === filters.q) return;
    const timer = setTimeout(() => setFilters({ ...filters, q: search, page: 1 }), 250);
    return () => clearTimeout(timer);
  }, [search, filters, setFilters]);
  function filter(patch: Partial<T>) {
    setFilters({ ...filters, q: search, page: 1, ...patch });
  }
  function changePage(page: number) {
    setFilters({ ...filters, page });
    window.scrollTo(0, 0);
  }
  function reset(initial: T) {
    setSearch('');
    setFilters(initial);
  }
  // Consume the return target once. A later filter change must never steal focus.
  function restore(list: HTMLDivElement | null) {
    if (!list || !pending.current) return;
    const row = list.querySelector<HTMLElement>('[data-item="' + CSS.escape(pending.current) + '"]');
    pending.current = undefined;
    if (!row) return;
    row.querySelector<HTMLButtonElement>('.pp-work-action button:enabled')?.focus({ preventScroll: true });
    row.scrollIntoView({ block: 'nearest' });
  }
  return { search, setSearch, filter, reset, restore, changePage };
}

const tabs = [
  ['all', '전체'], ['waiting', '평가 대기'], ['reviewing', '평가 중'], ['searching', '조사 단계'], ['evaluated', '평가 완료'],
] as const;
const emptyStatus = {
  waiting: '평가를 시작할 의뢰가 없습니다.', reviewing: '평가 중인 의뢰가 없습니다.',
  searching: '조사 단계에 있는 의뢰가 없습니다.', evaluated: '평가를 마친 의뢰가 없습니다.',
};
type Tab = typeof tabs[number][0];
type Filters = ListFilters & { tab: Tab; month: string };
export const initialFilters: Filters = { tab: 'all', q: '', month: '', page: 1 };
type Overview = RequestQuota & {
  items: RequestRow[]; pages: number;
  counts: Record<Tab, number>; months: string[];
};

export function Requests(props: ListProps<Filters>) {
  const { go, actor, filters, setFilters } = props;
  const { search, setSearch, filter, reset, restore, changePage } = useWorkList(props);
  const { busy, refresh, revision, bureau, run } = usePortal();
  const canRequest = actor.bureau === bureau || actor.role === 'admin';
  const [selected, setSelected] = useState<RequestRow>();
  const { q, tab, month, page } = filters;
  const query = new URLSearchParams({ overview: '1', page: String(page) });
  if (q.trim()) query.set('q', q.trim());
  if (month) query.set('month', month);
  if (tab !== 'all') query.set('status', tab);
  const { data, previous, error } = useData<Overview>(bureau, '/requests?' + query, revision);
  const summary = data ?? previous;
  const availability = canRequest && summary ? requestAvailability(summary) : undefined;
  const months = new Set([...(summary?.months ?? []), ...(month ? [month] : [])]);
  const filtered = q || month || tab !== 'all' || page > 1;
  const firstRequest = !filtered && summary?.counts.all === 0 && !!availability?.remaining;
  const start = <button type="button" disabled={busy || !data || !availability?.remaining} className="pp-primary"
    onClick={() => go({ page: 'lookup' })}>
    <AppIcon name="plus" size={20} />{firstRequest ? '출원번호로 새 의뢰' : '새 의뢰'}
  </button>;
  function cancelButton(item: RequestRow) {
    if (!item.canCancel) return null;
    const number = numberText(item.applicationNumber);
    function cancel() {
      if (!confirm([number, item.versionLabel].filter(Boolean).join(' · ') + '\n이 의뢰를 취소할까요?')) return;
      setSelected(undefined);
      run(async () => {
        try {
          await call(bureau, '/requests/' + item.requestId + '/cancel', 'POST', {});
          if (page > 1 && data?.items.length === 1 && page === data.pages) {
            setFilters({ ...filters, page: page - 1 });
          }
        } finally {
          // A PC may have started the search while the confirmation was open.
          refresh();
        }
      }, '의뢰를 취소했습니다.');
    }
    return <button type="button" className="pp-danger pp-small" disabled={busy}
      aria-label={number + ' 의뢰 취소'} onClick={cancel}>의뢰 취소</button>;
  }
  return <>
    <NoticePanel />
    <Heading title="내 의뢰">
      <div className="pp-row pp-request-tools">
        {availability && summary && <div className="pp-work-limit" role="status">
          {availability.reason ? <span className="pp-admin-warning">{availability.reason}</span> : <>
            이번 달 <strong>{availability.remaining.toLocaleString('ko-KR')}건</strong> 더 의뢰 가능
          </>}
          <small>개인 {summary.used.toLocaleString('ko-KR')} / {summary.limit.toLocaleString('ko-KR')}건 사용
            {summary.bureauLimit !== null && <> · 심사국 {summary.bureauUsed.toLocaleString('ko-KR')} / {summary.bureauLimit.toLocaleString('ko-KR')}건 사용</>}
          </small>
        </div>}
        <div className="pp-row">
          {!firstRequest && <button type="button" className="pp-request-refresh" onClick={refresh}
            aria-label="의뢰 목록 새로고침" title="의뢰 목록 새로고침" disabled={busy || (!error && !data)}>
            <AppIcon name="refresh" size={20} />
          </button>}
          {canRequest ? !firstRequest && start : <a className="pp-text" href={'/' + encodeURIComponent(actor.bureau) + '/portal'}>소속 심사국으로 이동</a>}
        </div>
      </div>
    </Heading>
    <div className="pp-requests">
      {!firstRequest && <div className="pp-request-bar">
        <div className="pp-request-tabs" role="group" aria-label="진행 상태">
          {tabs.map(([value, label]) =>
            <button key={value} type="button" disabled={busy} aria-pressed={tab === value} onClick={() => filter({ tab: value })}>
              {label} <span>{summary?.counts[value] ?? '–'}</span>
            </button>)}
        </div>
        <div className="pp-request-search">
          <div className="pp-query">
            <SearchField value={search} change={setSearch} />
            {search && <button type="button" aria-label="검색어 지우기" onClick={event => {
              event.currentTarget.parentElement?.querySelector('input')?.focus();
              setSearch('');
            }}>×</button>}
          </div>
          <label><AppIcon name="calendar" size={18} />
            <select aria-label="의뢰월" value={month} onChange={e => filter({ month: e.target.value })}>
              <option value="">전체 기간</option>
              {Array.from(months, value => <option key={value} value={value}>{value.slice(0,4)}년 {Number(value.slice(5))}월</option>)}
            </select>
            <span className="pp-chevron" aria-hidden="true" />
          </label>
        </div>
      </div>}
      <div aria-busy={!data && !error}>
        {error ? <div role="alert" className="pp-hint pp-alert">{problem(error)} <button onClick={refresh}>다시 시도</button></div>
          : !data ? <div role="status" className="pp-wait">불러오는 중</div>
          : data.items.length ? <WorkList requests restore={restore}>{data.items.map(item =>
            <RequestItem key={item.requestId} item={item} go={go} showDetails={() => setSelected(item)} />)}</WorkList>
          : firstRequest ? <Empty><h2>아직 의뢰한 건이 없습니다</h2>{start}</Empty>
          : <Empty>{filtered ? <>{!q && !month && tab !== 'all' && page === 1
            ? emptyStatus[tab] : '조건에 맞는 의뢰가 없습니다.'}
            <button className="pp-small" onClick={() => reset(initialFilters)}><AppIcon name="refresh" size={16} />전체 의뢰 보기</button>
          </> : '의뢰 내역이 없습니다.'}</Empty>}
      </div>
    </div>
    {data && <Pager label="내 의뢰" page={page} pages={data.pages} onChange={changePage} />}
    {selected && <RequestDetails item={selected} go={go} close={() => setSelected(undefined)}
      cancelButton={cancelButton(selected)} />}
  </>;
}

function JobActions({ job, act }: { job: Job; act: Action }) {
  const { busy, run } = usePortal();
  const content = job.prompt?.content;
  const referenceDate = job.searchReferenceDate ? '검색 기준일은 ' + job.searchReferenceDate + '입니다.\n\n' : '';
  const dialog = useRef<HTMLDialogElement>(null);
  const label = useId();
  const close = () => dialog.current?.close();
  const copyPrompt = (text: string) => run(async () => {
    try { await navigator.clipboard.writeText(text); }
    catch { throw new Error('클립보드 권한을 확인해 주세요.'); }
  }, '프롬프트를 복사했습니다.');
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
        {content && <button className="pp-small" type="button" disabled={busy} onClick={() => copyPrompt(content)}>등록 프롬프트 복사</button>}
        <button className="pp-small" type="button" disabled={busy}
          onClick={() => copyPrompt(referenceDate + MANUAL_SEARCH_INSTRUCTIONS + '\n\n' + resultImportPrompt(Math.min(5, job.maxCitations)))}>
          표준 검색 프롬프트 복사
        </button>
      </div>
      {job.state === 'in_progress' && <div className="pp-work-options">
        {job.mine && job.leaseId ? <>
          <button disabled={busy} className="pp-small" onClick={() => {
            if (!confirm('이 작업을 대기 목록으로 돌려보낼까요? 저장된 납품 초안은 삭제됩니다.')) return;
            close();
            act(job, 'release', '작업을 반납했습니다.');
          }}>작업 반납</button>
          <button disabled={busy} className="pp-small pp-danger" onClick={() => {
            const reason = prompt('검색에 실패한 이유를 입력하세요. 실패로 등록하면 저장된 납품 초안은 삭제됩니다.')?.trim();
            if (!reason) return;
            close();
            act(job, 'failure', '실패 사유를 등록했습니다.', reason);
          }}>검색 실패 등록</button>
        </> : <button className="pp-small pp-danger" disabled={busy} onClick={() => {
          if (!confirm('작업을 회수할까요? 기존 담당자의 납품 초안이 삭제되고 작업은 대기 목록으로 돌아갑니다.')) return;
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
    {active ? job.hasDeliveryDraft ? '이어서 작성' : '결과 납품' : '결과 보기'}</button>;
  else if (admin && job.state === 'failed') action = <button className="pp-small" disabled={busy} onClick={() =>
    act(job, 'retry', '대기 목록으로 옮겼습니다.')}>대기로 전환</button>;
  const canManage = admin || active;
  return <CaseRow item={job} state={job.state} open={open}>
    {action || canManage ? <>{action}{canManage && <JobActions job={job} act={act} />}</> : null}
  </CaseRow>;
}

type JobFilters = ListFilters & { states: string[]; model: string };
export const initialJobFilters: JobFilters = { states: defaultJobStates, model: '', q: '', page: 1 };

function JobStateFilter({ states, onChange }: { states: string[]; onChange: (states: string[]) => void }) {
  const { busy } = usePortal();
  const all = states.length === jobStates.length;
  function toggle(state: string, checked: boolean) {
    onChange(jobStates.filter(item => item === state ? checked : states.includes(item)));
  }
  return <div className="pp-job-states" role="group" aria-label="조사 상태">
    <label className="pp-check">
      <input type="checkbox" disabled={busy} checked={all}
        ref={input => { if (input) input.indeterminate = !all && states.length > 0; }}
        onChange={event => onChange(event.target.checked ? jobStates : [])} />
      전체 상태
    </label>
    {jobStates.map(state => <label className="pp-check" key={state}>
      <input type="checkbox" disabled={busy} checked={states.includes(state)} onChange={event => toggle(state, event.target.checked)} />
      {jobStateNames[state]}
    </label>)}
  </div>;
}

export function Jobs(props: ListProps<JobFilters>) {
  const { go, actor, filters, setFilters } = props;
  const { run, busy, bureau, refresh, revision } = usePortal();
  const { search, setSearch, filter, reset, restore, changePage } = useWorkList(props);
  const { states, model, q, page } = filters;
  const statesChanged = states.length !== defaultJobStates.length || defaultJobStates.some(state => !states.includes(state));
  const allStates = states.length === jobStates.length;
  const query = new URLSearchParams({ includeModels: '1', page: String(page) });
  if (q.trim()) query.set('q', q.trim());
  if (!allStates) query.set('state', states.join(','));
  if (model) query.set('model', model);
  const path = states.length ? '/jobs?' + query : '';
  const { data: result, previous, error } = useData<{ items: Job[]; models?: string[]; pages: number }>(bureau, path, revision);
  const models = (result ?? previous)?.models ?? (model ? [model] : []);
  // Delivering the last matching job on a page can remove that page from the filtered list.
  const lastPage = Math.max(1, result?.pages ?? page);
  useEffect(() => {
    if (page > lastPage) setFilters({ ...filters, page: lastPage });
  }, [filters, lastPage, page, setFilters]);
  const data = page > lastPage ? undefined : result;
  const act: Action = (job, op, success, reason) => run(async () => {
    const path = (op === 'retry' || op === 'recall' ? '/admin' : '') + '/jobs/' + job.jobId + '/' + op;
    await call(bureau, path, 'POST', op === 'recall' ? { assignmentRevision: job.assignmentRevision } : { leaseId: job.leaseId, reason });
    refresh();
  }, success);
  return <>
    <Heading title="AI 검색">
      <div className="pp-row">
        <BureauPicker />
        <button disabled={busy} className="pp-small" onClick={refresh}><AppIcon name="refresh" size={18} />새로고침</button>
      </div>
    </Heading>
    <div className="pp-requests">
      <div className="pp-work-filters" role="group" aria-label="AI 검색 조회 조건">
        <SearchField value={search} change={setSearch} />
        <select aria-label="AI 모델" value={model} disabled={busy} onChange={e => filter({ model: e.target.value })}>
          <option value="">전체 모델</option>
          {models.map(name => <option key={name} value={name}>{modelText(name)}</option>)}
        </select>
        <JobStateFilter states={states} onChange={states => filter({ states })} />
        <button disabled={busy || !(statesChanged || model || search || page > 1)} onClick={() => reset(initialJobFilters)}>
          <AppIcon name="refresh" size={16} />초기화
        </button>
      </div>
      {!states.length ? <Empty>조회할 조사 상태를 선택해 주세요.</Empty>
        : error ? <div role="alert" className="pp-hint pp-alert">{problem(error)} <button onClick={refresh}>다시 시도</button></div>
        : !data ? <div className="pp-wait" role="status">불러오는 중</div>
        : data.items.length ? <WorkList restore={restore}>{data.items.map(job =>
          <JobItem key={job.jobId} job={job} go={go} admin={actor.role === 'admin'} act={act} />)}</WorkList>
        : <Empty>{!allStates || model || q ? '조건에 맞는 작업이 없습니다.' : '검색 작업이 없습니다.'}</Empty>}
    </div>
    {data && <Pager label="AI 검색" page={page} pages={data.pages} onChange={changePage} />}
  </>;
}
