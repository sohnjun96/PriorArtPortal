import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import AppIcon from '@/app/components/app-icon';
import type { AdminCase, AdminReference, RecordJob, RecordOptions, RecordOwner, RecordPage } from '@/app/lib/portal/admin-records';
import { BureauPicker, Empty, modelText, numberText, PortalContext, problem, ScopePicker, Status, timeText, useData, usePortal } from './common';
import { ReportDocument } from './report-reader';
import { Utilization, UtilizationSummary } from './utilization';
import type { Evaluation, Result } from './types';

type Section = 'cases' | 'literature';
type Report = RecordOwner & Pick<RecordJob, 'jobId' | 'version' | 'model' | 'author' | 'modelVersion' | 'promptVersion'> & { rank?: number };
type Open = (report: Report) => void;

const names = { cases: '의뢰 목록', literature: 'AI 선행기술 목록' };
const requestDate = new Intl.DateTimeFormat('ko-KR', { year:'numeric', month:'2-digit', day:'2-digit', timeZone:'Asia/Seoul' });
const extra = { division:'', examiner:'', model:'', kind:'' };
const initial = { ...extra, month:'', state:'', q:'' };
const labels = { division:'심사과', examiner:'심사관 ID', model:'AI 모델', kind:'문헌 종류' };
const kinds = { patent:'특허', npl:'비특허' };
function filterText(field: keyof typeof extra, value: string) {
  if (field === 'kind') return kinds[value as keyof typeof kinds];
  return field === 'model' ? modelText(value) : value;
}
const states = {
  cases: { pending:'접수', in_progress:'조사 중', failed:'조사 실패', partial:'일부 납품', waiting:'평가 대기',
    rating:'일부 평가', evaluated:'평가 완료', cancelled:'취소' },
  literature: { waiting:'평가 대기', evaluated:'평가 완료', cited:'인용', uncited:'미인용', undecided:'인용 미확정' },
};
const citedText = (cited: number | boolean | null) => cited == null ? '미확정' : cited ? '인용' : '미인용';
const versions = (job: Pick<RecordJob, 'modelVersion' | 'promptVersion'>) =>
  [job.modelVersion, job.promptVersion && '프롬프트 ' + job.promptVersion].filter(Boolean).join(' · ');
const owner = (item: RecordOwner) => [!item.demo && item.bureau, item.division, item.examiner].filter(Boolean).join(' · ');
const dateText = (item: RecordOwner) => requestDate.format(new Date(item.requestedAt)).replace(/\. /g, '.').replace(/\.$/, '');

function RecordDialog({ title, children, close, back, size }: {
  title: ReactNode; children: ReactNode; close: () => void; back?: () => void; size: 'filters' | 'case' | 'report';
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useLayoutEffect(() => { ref.current?.querySelector<HTMLButtonElement>('header button')?.focus(); }, [size]);
  return <dialog ref={ref} className="pp-work-dialog pp-record-dialog" data-size={size} aria-labelledby={id}
    onCancel={event => { event.preventDefault(); (back ?? close)(); }}>
    <header className="pp-head">
      {back && <button type="button" aria-label="의뢰 상세로 돌아가기" onClick={back}><AppIcon name="arrow-left" /></button>}
      <h2 id={id}>{title}</h2>
      <button type="button" aria-label="닫기" onClick={close}><AppIcon name="x" size={21} /></button>
    </header>
    {children}
  </dialog>;
}

function ReportDetails({ report }: { report: Report }) {
  const portal = usePortal();
  const [rank, setRank] = useState(report.rank ?? 1);
  const bureau = report.demo ? portal.bureau : report.bureau;
  const dataPrefix = report.demo ? '/admin/deliveries' : '';
  const path = dataPrefix + '/results/' + report.jobId;
  const version = '?version=' + report.version;
  const result = useData<Result>(bureau, path + version, portal.revision);
  const evaluation = useData<{evaluation: Evaluation | null}>(bureau, path + '/evaluation' + version, portal.revision);
  const payload = result.data?.payload;
  const review = evaluation.data?.evaluation;
  const selected = payload?.citations.find(c => c.rank === rank);
  const rating = review?.ratings.find(r => r.citationId === selected?.citationId);
  const error = result.error || evaluation.error;
  return <PortalContext.Provider value={{ ...portal, bureau, dataPrefix }}>
      {error ? <div className="pp-hint pp-alert" role="alert">{problem(error)} <button onClick={portal.refresh}>다시 시도</button></div>
        : !result.data || !payload || !evaluation.data ? <div className="pp-wait" role="status">결과 불러오는 중</div>
        : <>
          <div className="pp-record-result">
            <div className="pp-stat-switch" role="group" aria-label="납품 문헌">
              {payload.citations.map(c => <button key={c.citationId} className="pp-small" aria-pressed={rank === c.rank}
                onClick={() => setRank(c.rank)}>문헌 {c.rank}</button>)}
              {payload.overallReportMd && <button className="pp-small" aria-pressed={!selected} onClick={() => setRank(0)}>종합 보고서</button>}
            </div>
            {selected && <strong>{rating ? citedText(rating.cited) + ' · ' + rating.score + '점' : '평가 대기'}</strong>}
          </div>
          <div className="pp-record-scroll" key={rank}>
            <div className="pp-record-source">
              <strong>{report.title}</strong>
              <span>의뢰일 {dateText(report)} · 심사관 {owner(report)}</span>
              {(report.author || versions(report)) && <span>{[report.author && 'AI 담당자 ' + report.author, versions(report)].filter(Boolean).join(' · ')}</span>}
            </div>
            <ReportDocument result={result.data} citation={selected} />
            {!payload.citations.length && <p className="pp-record-note">선행기술 0건{payload.shortfallReason && ' · ' + payload.shortfallReason}</p>}
            {review?.comment && <p className="pp-record-note"><b>평가 의견</b> {review.comment}</p>}
          </div>
        </>}
  </PortalContext.Provider>;
}

function CaseDetails({ item, open }: { item: AdminCase; open: Open }) {
  return <div className="pp-record-scroll pp-case-detail">
    <h3>{item.title}</h3>
    <dl>
      <dt>심사관</dt><dd>{owner(item)}</dd>
      <dt>의뢰 일시</dt><dd>{timeText(item.requestedAt)}</dd>
      {!!item.cpc.length && <><dt>CPC</dt><dd>{item.cpc.join(', ')}</dd></>}
      <dt>검색 기준일</dt><dd>{item.referenceDate}</dd>
      <dt>청구범위</dt><dd>{[item.versionLabel, item.targets.length ? '제' + item.targets.join(', ') + '항' : '전체 청구항'].filter(Boolean).join(' · ')}</dd>
      {!!item.notes && <><dt>요청사항</dt><dd>{item.notes}</dd></>}
    </dl>
    {!!item.delivered && <Utilization item={item} />}
    <div className="pp-head">
      <h3>AI 검색 결과</h3>
      {item.jobs.length > 1 && <small>납품 {item.delivered} / {item.jobs.length} · 평가 {item.evaluated} / {item.jobs.length}</small>}
    </div>
    {item.jobs.map(job => <div className="pp-case-job" key={job.jobId}>
      <div>
        <div className="pp-row"><strong>{modelText(job.model)}</strong>
          <Status state={job.evaluated ? 'evaluated' : job.state === 'delivered' ? 'waiting' : job.state} />
        </div>
        {versions(job) && <small>{versions(job)}</small>}
        {(job.author || job.deliveredAt) && <small>{[job.author && 'AI 담당자 ' + job.author,
          job.deliveredAt && timeText(job.deliveredAt)].filter(Boolean).join(' · ')}</small>}
        {job.deliveredAt && <span>문헌 {job.documents}건
          {!!job.evaluated && <> · 인용 {job.cited}건{job.avgScore != null && ' · 평균 ' + job.avgScore.toFixed(2) + '점'}</>}
        </span>}
      </div>
      {job.deliveredAt && <button className="pp-small" onClick={() => open({ ...item, ...job })}>결과 보기</button>}
    </div>)}
  </div>;
}

function RecordTable({ section, items, select, open }: {
  section: Section; items: (AdminCase | AdminReference)[]; select: (item: AdminCase) => void; open: Open;
}) {
  const { scope } = usePortal();
  const columns = section === 'cases' ? ['출원번호','발명의 명칭','심사관','의뢰일','인용 여부','품질점수','진행 상태']
    : ['출원번호','선행기술 문헌','심사관','AI 모델','인용여부','품질점수'];
  return <div className="pp-record-table">
    <table aria-label={names[section]}>
      <thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
      <tbody>{items.map(item => {
        const isCase = 'jobs' in item;
        const evaluation = isCase ? item.evaluation : undefined;
        const show = () => isCase ? select(item) : open(item);
        const number = numberText(item.applicationNumber);
        const demo = item.demo && scope !== 'demo' && <span className="pp-demo-label">데모</span>;
        const title = isCase ? item.title : item.referenceTitle || item.documentNumber || item.bibliography;
        return <tr key={isCase ? item.requestId : item.citationId} data-evaluated={isCase ? !!evaluation : undefined} onClick={event => {
          if ((event.target as Element).closest('button') || window.getSelection()?.type === 'Range') return;
          show();
        }}>
          {isCase ? <>
            <th scope="row" className="pp-record-number">
              <button type="button" aria-haspopup="dialog" onClick={show}>{number}</button>
            </th>
            <td className="pp-record-title"><span title={title}>{demo}{title}</span><UtilizationSummary items={item.assessments} /></td>
          </> : <>
            <td className="pp-record-number">{number}</td>
            <th scope="row" className="pp-record-title">
              <button type="button" aria-haspopup="dialog" onClick={show} title={title}>
                <span>{demo}{title}</span>
              </button>
              {item.kind === 'patent'
                ? item.documentNumber && item.documentNumber !== title && <small>{item.documentNumber}</small>
                : <small>비특허</small>}
            </th>
          </>}
          <td className="pp-record-owner"><span title={owner(item)}>{item.examiner}</span></td>
          <td className="pp-record-meta">{isCase ? dateText(item) : modelText(item.model)}</td>
          {isCase ? <>
            <td className="pp-record-cited" data-label="인용 여부" data-cited={!!evaluation?.cited}
              title={evaluation && '인용 문헌 수 / 전체 납품 문헌 수'}>
              {evaluation?.documents ? evaluation.cited + '/' + evaluation.documents : '—'}
            </td>
            <td className="pp-record-score" data-label="품질점수" title={evaluation && '평가한 문헌의 평균 품질점수'}>
              {evaluation?.avgScore == null ? '—' : <b>{evaluation.avgScore.toFixed(2)}</b>}
            </td>
            <td className="pp-record-state"><Status state={item.state} /></td>
          </> : <>
            <td className="pp-record-cited" data-label="인용여부" data-cited={item.cited === 1}>
              {item.score == null ? '—' : citedText(item.cited)}
            </td>
            <td className="pp-record-score" data-label="품질점수">
              {item.score == null ? <Status state="waiting" /> : <b>{item.score}점</b>}
            </td>
          </>}
        </tr>;
      })}</tbody>
    </table>
  </div>;
}

export function AdminRecords({ section, admin }: { section: Section; admin: boolean }) {
  const { bureau, bureaus, scope, dataPrefix, refresh, busy, revision } = usePortal();
  const [all, setAll] = useState(admin && bureaus.length > 1 && !dataPrefix);
  const [filters, setFilters] = useState(initial);
  const [draft, setDraft] = useState<typeof extra>();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [selected, select] = useState<AdminCase>();
  const [report, open] = useState<Report>();
  const literature = section === 'literature';
  const root = (dataPrefix || '/admin') + '/' + section;
  const params = new URLSearchParams();
  if (scope === 'combined') params.set('includeDemo', '1');
  if (admin && all) params.set('all', '1');
  if (filters.month) params.set('month', filters.month);
  // A draft division changes the available choices without changing the table until Apply.
  const choices = new URLSearchParams(params);
  const division = draft?.division ?? filters.division;
  if (division) choices.set('division', division);
  const options = useData<RecordOptions>(bureau, root + '?detail=filters&' + choices, revision);
  for (const [key, val] of Object.entries(filters)) if (val) params.set(key, val);
  params.set('page', String(page));
  const result = useData<RecordPage<AdminCase | AdminReference>>(bureau, root + '?' + params, revision);
  const data = result.data;
  const error = result.error || (!draft && options.error);
  const active = (Object.keys(extra) as (keyof typeof extra)[]).filter(field => filters[field]);

  function apply(patch: Partial<typeof initial>) {
    setPage(1);
    setFilters({ ...filters, q: query.trim(), ...patch });
  }
  function reset() {
    setPage(1);
    setQuery('');
    setFilters(initial);
  }
  function picker(field: keyof typeof extra, values?: string[]) {
    if (!draft) return null;
    return <label>{labels[field]}
      <select value={draft[field]} disabled={!values} onChange={e => setDraft({
        ...draft, ...(field === 'division' && e.target.value ? { examiner:'', model:'' } : {}), [field]: e.target.value,
      })}>
        <option value="">전체</option>
        {values?.map(v => <option key={v} value={v}>{filterText(field, v)}</option>)}
      </select>
    </label>;
  }
  function closeDetails() { select(undefined); open(undefined); }
  const detail = report ?? selected;
  return <>
    <header className="pp-head pp-record-heading">
      <div className="pp-record-name">
        <h1>{names[section]}</h1>
        <span aria-live="polite">{data && data.total.toLocaleString('ko-KR') + '건'}</span>
      </div>
      <div className="pp-row">
        <BureauPicker all={admin ? all : undefined} onChange={value => { setAll(value); reset(); }} />
        {admin && <ScopePicker />}
        <button type="button" aria-label="새로고침" title="새로고침" disabled={busy} onClick={refresh}><AppIcon name="refresh" /></button>
      </div>
    </header>
    <form className="pp-record-filters" aria-label={names[section] + ' 조회 조건'}
      onSubmit={e => { e.preventDefault(); apply({}); }}
      onReset={e => { e.preventDefault(); reset(); }}>
      <div className="pp-record-search">
        <input type="search" aria-label={names[section] + ' 검색'} maxLength={150} value={query}
          onChange={e => { setQuery(e.target.value); if (!e.target.value && filters.q) apply({q:''}); }}
          placeholder={literature ? '출원번호·문헌명·문헌번호·담당자' : '출원번호·명칭·심사관 ID·CPC'} />
        <button className="pp-primary" disabled={busy}><AppIcon name="search" size={18} />검색</button>
      </div>
      <select aria-label="의뢰월" value={filters.month} disabled={!options.data}
        onChange={e => apply(e.target.value ? { month:e.target.value, division:'', examiner:'', model:'' } : {month:''})}>
        <option value="">전체 기간</option>
        {options.data?.months.map(m => <option key={m}>{m}</option>)}
      </select>
      <select aria-label={literature ? '평가 상태' : '의뢰 상태'} value={filters.state} onChange={e => apply({state:e.target.value})}>
        <option value="">전체 상태</option>{Object.entries(states[section]).map(([id, text]) => <option key={id} value={id}>{text}</option>)}
      </select>
      <button type="button" aria-haspopup="dialog" onClick={() => setDraft({
        division:filters.division, examiner:filters.examiner, model:filters.model, kind:filters.kind,
      })}>상세 필터</button>
      {Object.values(filters).some(Boolean) && <button className="pp-record-reset" type="reset">초기화</button>}
    </form>
    {!!active.length && <div className="pp-row pp-record-applied">
      {active.map(field => {
        const value = filterText(field, filters[field]);
        return <button type="button" key={field} aria-label={labels[field] + ' ' + value + ' 필터 해제'}
          onClick={() => apply({ [field]:'' })}>
          <span>{field === 'examiner' && '심사관 '}{value}</span><AppIcon name="x" size={15} />
        </button>;
      })}
    </div>}
    {error ? <div className="pp-hint pp-alert" role="alert">{problem(error)} <button onClick={refresh}>다시 시도</button></div>
      : !data ? <div className="pp-wait" role="status">목록 불러오는 중</div>
      : !data.items.length ? <Empty>{page > 1
          ? <button className="pp-small" onClick={() => setPage(1)}>첫 페이지로 돌아가기</button>
          : '조회 결과가 없습니다.'}</Empty>
      : <RecordTable section={section} items={data.items} select={select} open={open} />}
    {data && data.pages > 1 && <nav className="pp-row pp-pager pp-record-pages" aria-label={names[section] + ' 페이지'}>
      <button className="pp-small" disabled={page === 1} onClick={() => setPage(page - 1)}>이전</button>
      {page} / {data.pages}
      <button className="pp-small" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>다음</button>
    </nav>}
    {draft && <RecordDialog size="filters" title="상세 필터" close={() => setDraft(undefined)}>
      <form onSubmit={e => { e.preventDefault(); apply(draft); setDraft(undefined); }}>
        <div className="pp-record-options">
          {picker('division', options.data?.divisions)}
          {picker('examiner', options.data?.examiners)}
          {picker('model', options.data?.models)}
          {literature && picker('kind', Object.keys(kinds))}
        </div>
        {!!options.error && <div role="alert">{problem(options.error)} <button type="button" onClick={refresh}>다시 시도</button></div>}
        <footer className="pp-row">
          <button type="button" onClick={() => setDraft(extra)}>초기화</button>
          <button className="pp-primary" disabled={!options.data}>적용</button>
        </footer>
      </form>
    </RecordDialog>}
    {detail && <RecordDialog size={report ? 'report' : 'case'} close={closeDetails}
      back={report && selected ? () => open(undefined) : undefined}
      title={<>{detail.demo && <span className="pp-demo-label">데모</span>}{numberText(detail.applicationNumber)}
        {report ? ' · ' + modelText(report.model) : selected && <Status state={selected.state} />}</>}>
      {report ? <ReportDetails report={report} /> : selected && <CaseDetails item={selected} open={open} />}
    </RecordDialog>}
  </>;
}
