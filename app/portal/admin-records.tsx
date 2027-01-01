import { useId, useRef, useState } from 'react';
import type { SortingState } from '@tanstack/react-table';
import AppIcon from '@/app/components/app-icon';
import type { AdminCase, AdminReference, CaseSort, ReferenceSort, RecordJob, RecordOptions, RecordOwner, RecordPage } from '@/app/lib/portal/admin-records';
import { utilizationFilters } from '@/app/lib/portal/utilization';
import { BureauPicker, Empty, evaluationColumns, modelText, numberText, PortalContext, problem, RequestEvaluationCells, Status, useData, usePortal } from './common';
import { ReportDocument } from './report-reader';
import { RecordDialog } from './admin-dialog';
import { AdminTable, type AdminSort } from './admin-table';
import { Pager } from './pager';
import { Utilization, UtilizationBadge } from './utilization';
import type { Evaluation, Result } from './types';

type Section = 'cases' | 'literature';
type Report = RecordOwner & Pick<RecordJob, 'jobId' | 'version' | 'model'> & { rank?: number };
type Open = (report: Report) => void;

const names = { cases: '의뢰 목록', literature: 'AI 선행기술 목록' };
const requestDate = new Intl.DateTimeFormat('ko-KR', { year:'numeric', month:'2-digit', day:'2-digit', timeZone:'Asia/Seoul' });
const extra = { division:'', examiner:'', model:'', kind:'' };
const initial = { ...extra, month:'', state:'', utilization:'', citation:'', score:'', q:'' };
const labels = { division:'심사과', examiner:'심사관 ID', model:'AI 모델', kind:'문헌 종류' };
const kinds = { patent:'특허', npl:'비특허' };
function filterText(field: keyof typeof extra, value: string) {
  if (field === 'kind') return kinds[value as keyof typeof kinds];
  return field === 'model' ? modelText(value) : value;
}
const states = {
  cases: { pending:'접수', in_progress:'조사 중', failed:'조사 실패', waiting:'평가 대기',
    rating:'일부 평가', evaluated:'평가 완료', cancelled:'취소' },
  literature: { waiting:'평가 대기', evaluated:'평가 완료' },
};
const citedText = (cited: number | boolean | null) => cited == null ? '미확정' : cited ? '인용' : '미인용';
const owner = (item: RecordOwner) => [!item.demo && item.bureau, item.division, item.examiner].filter(Boolean).join(' · ');
const dateText = (item: RecordOwner) => requestDate.format(new Date(item.requestedAt)).replace(/\. /g, '.').replace(/\.$/, '');

const multiFilters = {
  score: { name:'품질점수', options:['5','4','3','2','1'].map(score => [score, score + '점']) },
  utilization: { name:'활용여부', options:Object.entries(utilizationFilters) },
};
function MultiFilter({ field, value, onChange }: {
  field: keyof typeof multiFilters; value: string; onChange: (value: string) => void;
}) {
  const id = useId();
  const { name, options } = multiFilters[field];
  const selected = value ? value.split(',') : [];
  const label = options.filter(([key]) => selected.includes(key)).map(([,text]) => text).join(', ');
  const caption = field === 'utilization' && selected.length > 1 ? name + ' ' + selected.length + '개'
    : field === 'score' && selected.length > 3 ? selected.join('·') + '점' : label || name + ' 전체';
  function toggle(key: string, checked: boolean) {
    const next = options.filter(([item]) => item === key ? checked : selected.includes(item));
    onChange(next.map(([item]) => item).join(','));
  }
  return <>
    <button type="button" className="pp-multi-filter" popoverTarget={id} data-active={!!value}
      aria-label={name + ' ' + (label || '전체')}>
      {caption}
      <span className="pp-chevron" aria-hidden="true" />
    </button>
    <div id={id} popover="auto" className="pp-multi-options" role="group" aria-label={name}>
      <div>
        <strong>{name}</strong>
        <button type="button" disabled={!value} onClick={() => onChange('')}>선택 해제</button>
      </div>
      {options.map(([key,text]) => <label key={key} className="pp-check">
        <input type="checkbox" checked={selected.includes(key)} onChange={e => toggle(key, e.target.checked)} />
        {text}
      </label>)}
    </div>
  </>;
}

function ReportDetails({ report }: { report: Report }) {
  const portal = usePortal();
  const [rank, setRank] = useState(report.rank ?? 1);
  const bureau = report.demo ? portal.bureau : report.bureau;
  const dataPrefix = report.demo ? '/admin/deliveries' : '';
  const path = dataPrefix + '/results/' + report.jobId;
  const version = '?version=' + report.version;
  const result = useData<Result>(bureau, path + version, portal.revision);
  const evaluation = useData<{evaluation: Evaluation | null}>(bureau, path + '/evaluation', portal.revision);
  const payload = result.data?.payload;
  const submitted = evaluation.data?.evaluation;
  const review = submitted?.resultVersionId === result.data?.resultVersionId ? submitted : null;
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
            <h3 className="pp-record-source">{report.title}</h3>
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
      <dt>의뢰일</dt><dd>{dateText(item)}</dd>
      {!!item.cpc.length && <><dt>CPC</dt><dd>{item.cpc.join(', ')}</dd></>}
      <dt>검색 기준일</dt><dd>{item.referenceDate}</dd>
      <dt>청구범위</dt><dd>{item.versionLabel || '전체 청구항'}</dd>
      {!!item.notes && <><dt>요청사항</dt><dd>{item.notes}</dd></>}
    </dl>
    <h3>AI 검색 결과</h3>
    <table className="pp-case-jobs" aria-label="AI 검색 결과">
      <thead><tr>
        <th scope="col">AI 모델</th>
        {evaluationColumns.map(column => <th key={column} scope="col">{column}</th>)}
        <th scope="col"><span className="ui-sr-only">보기</span></th>
      </tr></thead>
      <tbody>{item.jobs.map(job => {
        const show = job.deliveredAt ? () => open({ ...item, ...job }) : undefined;
        const model = modelText(job.model);
        return <tr key={job.jobId} onClick={show}>
          <th scope="row">{show
            ? <button type="button">{model}<span className="ui-sr-only"> 결과 보기</span></button>
            : model}</th>
          {job.evaluated ? <RequestEvaluationCells evaluation={job} />
            : <td colSpan={2}>{show ? '평가 대기' : <Status state={job.state} />}</td>}
          <td>{show && <span className="pp-chevron pp-chevron-right" aria-hidden="true" />}</td>
        </tr>;
      })}</tbody>
    </table>
    {item.state === 'evaluated' && <Utilization item={item} />}
  </div>;
}

const recordColumns = {
  cases: [
    { id: 'applicationNumber', header: '출원번호' }, { id: 'title', header: '발명의 명칭' },
    { id: 'examiner', header: '심사관' }, { id: 'requestedAt', header: '의뢰일' },
    { id: 'cited', header: evaluationColumns[0], sortDescFirst: true },
    { id: 'score', header: evaluationColumns[1], sortDescFirst: true },
    { id: 'state', header: '진행 상태' }, { id: 'utilization', header: '활용여부' },
  ],
  literature: [
    { id: 'applicationNumber', header: '출원번호' }, { id: 'referenceTitle', header: '선행기술 문헌' },
    { id: 'examiner', header: '심사관' }, { id: 'model', header: 'AI 모델' },
    { id: 'cited', header: '인용여부', sortDescFirst: true }, { id: 'score', header: '품질점수', sortDescFirst: true },
  ],
} satisfies { [S in Section]: { id: S extends 'cases' ? CaseSort : ReferenceSort; header: string; sortDescFirst?: boolean }[] };

function RecordTable({ section, items, sort, select, open, showUsage }: {
  sort: AdminSort;
  section: Section; items: (AdminCase | AdminReference)[]; select: (item: AdminCase) => void; open: Open;
  showUsage: (item: AdminCase) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  return <div ref={list} className="pp-record-table" data-section={section}>
    <AdminTable label={names[section]} columns={recordColumns[section]} data={items} manual mobile
      getRowId={item => 'jobs' in item ? item.requestId : item.citationId}
      sort={{ sorting: sort.sorting, onChange: next => {
        list.current?.scrollTo(0, 0);
        sort.onChange(next);
      } }}>
      {item => {
        const isCase = 'jobs' in item;
        const evaluation = isCase ? item.evaluation : undefined;
        const show = () => isCase ? select(item) : open(item);
        const number = numberText(item.applicationNumber);
        const demo = item.demo && <span className="pp-demo-label">데모</span>;
        const title = isCase ? item.title : item.referenceTitle || item.documentNumber || item.bibliography;
        return <tr data-evaluated={isCase ? !!evaluation : undefined} onClick={event => {
          if ((event.target as Element).closest('button') || window.getSelection()?.type === 'Range') return;
          show();
        }}>
          {isCase ? <>
            <th scope="row" className="pp-record-number">
              <button type="button" aria-haspopup="dialog" onClick={show}>{number}</button>
            </th>
            <td className="pp-record-title"><span title={title}>{demo}{title}</span></td>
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
          <td className="pp-record-owner"><span title={owner(item)}>{item.examiner || '—'}</span></td>
          <td className="pp-record-meta">{isCase ? dateText(item) : modelText(item.model)}</td>
          {isCase ? <>
            <RequestEvaluationCells evaluation={evaluation} />
            <td className="pp-record-state"><Status state={item.state} /></td>
            <td className="pp-record-usage">
              {item.state === 'evaluated' && <UtilizationBadge item={item} number={number} open={() => showUsage(item)} />}
            </td>
          </> : <>
            <td className="pp-record-cited" data-label="인용여부" data-cited={item.cited === 1}>
              {item.score == null ? '—' : citedText(item.cited)}
            </td>
            <td className="pp-record-score" data-label="품질점수">
              {item.score == null ? <Status state="waiting" /> : <b>{item.score}점</b>}
            </td>
          </>}
        </tr>;
      }}
    </AdminTable>
  </div>;
}

export function AdminRecords({ section, admin }: { section: Section; admin: boolean }) {
  const { bureau, bureaus, refresh, busy, revision } = usePortal();
  const [all, setAll] = useState(admin && bureaus.length > 1);
  const [filters, setFilters] = useState(initial);
  const [draft, setDraft] = useState<typeof extra>();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [selected, select] = useState<AdminCase>();
  const [report, open] = useState<Report>();
  const [usage, showUsage] = useState<AdminCase>();
  const literature = section === 'literature';
  const root = '/admin/' + section;
  const params = new URLSearchParams();
  if (admin && !literature) params.set('includeDemo', '1');
  if (admin && all) params.set('all', '1');
  if (filters.month) params.set('month', filters.month);
  // A draft division changes the available choices without changing the table until Apply.
  const choices = new URLSearchParams(params);
  const division = draft?.division ?? filters.division;
  if (division) choices.set('division', division);
  const options = useData<RecordOptions>(bureau, root + '?detail=filters&' + choices, revision);
  for (const [key, val] of Object.entries(filters)) if (val) params.set(key, val);
  params.set('page', String(page));
  if (sorting[0]) {
    params.set('sort', sorting[0].id);
    params.set('order', sorting[0].desc ? 'desc' : 'asc');
  }
  const result = useData<RecordPage<AdminCase | AdminReference>>(bureau, root + '?' + params, revision);
  const data = result.data;
  const error = result.error || (!draft && options.error);
  const hasFilters = !!sorting.length || Object.values(filters).some(Boolean);
  const active = (Object.keys(extra) as (keyof typeof extra)[]).filter(field => filters[field]);
  const selectedUsage = filters.utilization ? filters.utilization.split(',') : [];

  function apply(patch: Partial<typeof initial>) {
    setPage(1);
    const next = { ...filters, q: query.trim(), ...patch };
    if (patch.state && patch.state !== 'evaluated') next.utilization = '';
    if (patch.utilization && next.state !== 'evaluated') next.state = '';
    if (patch.state === 'waiting') {
      next.citation = '';
      next.score = '';
    } else if (next.state === 'waiting' && (next.citation || next.score)) {
      next.state = '';
    }
    setFilters(next);
  }
  function reset() {
    setPage(1);
    setSorting([]);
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
        <button type="button" aria-label="새로고침" title="새로고침" disabled={busy} onClick={refresh}><AppIcon name="refresh" /></button>
      </div>
    </header>
    <form className="pp-record-filters" data-section={section} aria-label={names[section] + ' 조회 조건'}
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
      {literature ? <>
        <select aria-label="인용 여부" value={filters.citation} onChange={e => apply({citation:e.target.value})}>
          <option value="">인용 여부 전체</option>
          <option value="cited">인용</option>
          <option value="uncited">미인용</option>
          <option value="undecided">인용 미확정</option>
        </select>
        <MultiFilter field="score" value={filters.score} onChange={score => apply({score})} />
      </> : <MultiFilter field="utilization" value={filters.utilization} onChange={utilization => apply({utilization})} />}
      <div className="pp-record-actions">
        <button type="button" aria-haspopup="dialog" onClick={() => setDraft({
          division:filters.division, examiner:filters.examiner, model:filters.model, kind:filters.kind,
        })}>상세 필터</button>
        <button className="pp-record-reset" type="reset" disabled={!hasFilters}>초기화</button>
      </div>
    </form>
    {(!!active.length || selectedUsage.length > 1) && <div className="pp-row pp-record-applied">
      {selectedUsage.length > 1 && selectedUsage.map(key => {
        const label = utilizationFilters[key as keyof typeof utilizationFilters];
        return <button type="button" key={key} aria-label={'활용여부 ' + label + ' 필터 해제'}
          onClick={() => apply({utilization:selectedUsage.filter(item => item !== key).join(',')})}>
          <span>{label}</span><AppIcon name="x" size={15} />
        </button>;
      })}
      {active.map(field => {
        const value = filterText(field, filters[field]);
        return <button type="button" key={field} aria-label={labels[field] + ' ' + value + ' 필터 해제'}
          onClick={() => apply({ [field]:'' })}>
          <span>{field === 'examiner' && '심사관 '}{value}</span><AppIcon name="x" size={15} />
        </button>;
      })}
    </div>}
    {error ? <div className="pp-hint pp-alert" role="alert">{problem(error)} <button onClick={refresh}>다시 시도</button></div>
      : data && !data.items.length ? <Empty>{page > 1
          ? <button className="pp-small" onClick={() => setPage(1)}>첫 페이지로 돌아가기</button>
          : '조회 결과가 없습니다.'}</Empty>
      : <RecordTable section={section} items={data?.items ?? []} select={select} open={open} showUsage={showUsage}
          sort={{ sorting, onChange: next => { setSorting(next); setPage(1); } }} />}
    {!error && !data && <div className="pp-wait" role="status">목록 불러오는 중</div>}
    {data && data.pages > 1 && <Pager label={names[section]} page={page} pages={data.pages}
      onChange={next => { setPage(next); window.scrollTo(0, 0); }} />}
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
    {usage && <RecordDialog size="utilization" close={() => showUsage(undefined)}
      title={<>활용여부 상세 <small>{numberText(usage.applicationNumber)}</small></>}>
      <div className="pp-record-scroll">
        <h3 className="pp-record-source">{usage.demo && <span className="pp-demo-label">데모</span>}{usage.title}</h3>
        <Utilization item={usage} standalone />
      </div>
    </RecordDialog>}
    {/* A non-cancelable native dismissal must not close the case dialog when returning from a report. */}
    {detail && <RecordDialog key={report ? 'report' : 'case'} size={report ? 'report' : 'case'} close={closeDetails}
      back={report && selected ? () => open(undefined) : undefined}
      title={<>{detail.demo && <span className="pp-demo-label">데모</span>}{numberText(detail.applicationNumber)}
        {report ? ' · ' + modelText(report.model) : selected && <Status state={selected.state} />}</>}>
      {report ? <ReportDetails report={report} /> : selected && <CaseDetails item={selected} open={open} />}
    </RecordDialog>}
  </>;
}
