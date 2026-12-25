import { useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { currentOperationMonth } from '@/app/lib/evaluation';
import { createWorkbookBlob, type ExportSheet } from '@/app/lib/export-workbook';
import { chooseSaveFile, writeChosenFile } from '@/app/lib/save-file';
import { BureauPicker, call, Data, Empty, Heading, modelText, problem, ScopePicker, timeText, useData, usePortal } from './common';
import { applicationTable, percent, reportTables, sortRows, tableRows, type Applications, type Progress, type Sort, type Stats, type Table } from './statistics-report';
import type { Actor, Go } from './types';
import { NoticeBatch, NoticeBatchButton, pendingNotices, useNoticeBatch } from './notice-batch';
import { NoticeTable } from './notice-table';
import { Charts, type ChartView } from './statistics-charts';

function Metrics({ stats: s }: { stats: Progress }) {
  const completion = percent(s.complete, s.requests);
  return <dl className="pp-stat-metrics">
    <div>
      <dt><AppIcon name="users" size={21} />참여 심사관</dt>
      <dd>{s.participants.toLocaleString('ko-KR')}<small>명</small></dd>
    </div>
    <div>
      <dt><AppIcon name="clipboard-list" size={21} />조사 의뢰</dt>
      <dd>{s.requests.toLocaleString('ko-KR')}<small>건</small></dd>
    </div>
    <div>
      <dt><AppIcon name="document-text" size={21} />AI 납품</dt>
      <dd>{s.delivered.toLocaleString('ko-KR')}<small> / {s.jobs.toLocaleString('ko-KR')}건</small></dd>
    </div>
    <div>
      <dt><AppIcon name="chart-square" size={21} />평가 완료</dt>
      <dd>{s.complete.toLocaleString('ko-KR')}<small>건</small>
        {s.requests > 0 && <small>({completion})</small>}
      </dd>
    </div>
  </dl>;
}

export function OperationsSummary({ go, data, error }: { go: Go; data?: Progress; error?: unknown }) {
  const { bureau, discard, refresh, busy } = usePortal();
  if (error) return <div role="alert" className="pp-hint pp-alert">{problem(error)}
    <button onClick={() => { if (discard()) refresh(); }}>다시 시도</button></div>;
  if (!data) return <div role="status" className="pp-wait">운영 현황 불러오는 중</div>;
  return <section className="pp-operation" aria-label="운영 현황">
    <div className="pp-head">
      <h2>{bureau} 운영 현황 <small>전체 기간</small></h2>
      <button className="pp-small" disabled={busy} onClick={() => go({ page: 'stats' })}>상세 통계<AppIcon name="arrow-right" size={17} /></button>
    </div>
    {data.requests ? <Metrics stats={data} /> : <p>접수된 의뢰가 없습니다.</p>}
  </section>;
}

function Grid({ table, sortable = true }: { table: Table; sortable?: boolean }) {
  const [sort, setSort] = useState<Sort>();
  if (!table.rows.length) return <Empty>집계 자료가 없습니다.</Empty>;
  const styles = table.columns.map(name =>
    ['심사과', '심사관 ID', 'AI 모델', '비교 모델', '모델 버전', '프롬프트 버전', '상태'].includes(name) ? 'pp-stat-label'
      : ['의뢰 활용률', '확정분 인용률', '완료율'].includes(name) ? 'pp-stat-rate' : undefined);
  const cells = (row: (string | number)[]) => row.map((value,i) =>
    i === 0 ? <th key={i} scope="row">{value}</th> : <td key={i} className={value === '—' ? 'pp-stat-none' : styles[i]}>{value}</td>);
  const canSort = sortable && table.rows.length > 1;
  const rows = canSort && sort ? sortRows(table.rows, sort) : table.rows;

  function order(index: number) {
    const ascending = sort?.index === index ? sort.direction === 'descending' : index === 0 || styles[index] === 'pp-stat-label';
    setSort({ index, direction: ascending ? 'ascending' : 'descending' });
  }

  return <div className="pp-table pp-stat-grid" role="region" aria-label={table.name} tabIndex={0}>
    <table>
      <thead><tr>{table.columns.map((col, i) => <th key={col} className={styles[i]} scope="col"
        aria-sort={canSort && sort?.index === i ? sort.direction : undefined}>
        {canSort ? <button type="button" onClick={() => order(i)}>{col}
          <svg viewBox="0 0 12 16" width="12" height="16" fill="currentColor" aria-hidden="true">
            <path d="M1.5 6.5 6 1.5l4.5 5Z" /><path d="M1.5 9.5 6 14.5l4.5-5Z" />
          </svg>
        </button> : col}
      </th>)}</tr></thead>
      <tbody>{rows.map((row,i) => <tr key={i}>{cells(row)}</tr>)}</tbody>
      {table.total && rows.length > 1 && <tfoot><tr>{cells(table.total)}</tr></tfoot>}
    </table>
  </div>;
}

const applicationPath = (filter: string, page: number) =>
  '/stats/monthly?' + (filter && filter + '&') + 'detail=applications&page=' + page;

function ApplicationDetails({ filter, all }: { filter: string; all: boolean }) {
  const { dataPrefix } = usePortal();
  const [page, setPage] = useState(1);
  return <Data<Applications> path={dataPrefix + applicationPath(filter, page)}>{result => <>
    <Grid table={applicationTable(result.items, { all })} sortable={page === 1 && !result.hasMore} />
    {(result.hasMore || page > 1) && <div className="pp-row pp-pager">
      <button disabled={page === 1} onClick={() => setPage(page - 1)}>이전</button>{page}
      <button disabled={!result.hasMore} onClick={() => setPage(page + 1)}>다음</button>
    </div>}
  </>}</Data>;
}

async function download(bureau: string, filter: string, s: Stats, scope: string, tables: Table[], dataPrefix: string) {
  const destination = await chooseSaveFile('조사통계_' + scope + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx');
  if (!destination) return;
  const sheets: ExportSheet[] = [{ name: '운영 현황', rows: [
    ['항목', '집계'], ['조회 범위', scope], ['조회 시각', timeText(s.asOf)], ['참여 심사관', s.participants],
    ['조사 의뢰', s.requests], ['납품 문헌', s.documents], ['AI 작업', s.jobs], ['납품', s.delivered],
    ['조사 중', s.inProgress], ['실패', s.failed], ['일부 납품', s.partial], ['납품 완료 의뢰', s.fullyDelivered],
    ['평가 완료 의뢰', s.complete], ['의뢰 완료율', percent(s.complete, s.requests)], ['납품 후 평가율', percent(s.complete, s.fullyDelivered)],
  ] }];
  for (const table of tables) if (table.rows.length) sheets.push({ name: table.name, rows: tableRows(table) });
  if (s.accounts) {
    const items: Applications['items'] = [];
    for (let page = 1; ; page++) {
      const data = await call<Applications>(bureau, dataPrefix + applicationPath(filter, page));
      items.push(...data.items);
      if (!data.hasMore) break;
    }
    if (items.length !== s.jobs) throw new Error('작업 수가 바뀌었습니다. 다시 조회한 뒤 저장하세요.');
    const table = applicationTable(items);
    sheets.push({ name: table.name, rows: tableRows(table) });
  }
  await writeChosenFile(destination, await createWorkbookBlob(sheets));
}

const qualityViews = {
  performance: 'AI 모델별', versions: '프롬프트 버전별', paired: '동일 의뢰 비교', distribution: '점수 분포', ranks: '문헌 순위별',
};
const workViews = { models: 'AI 작업 현황', groups: '심사과별', accounts: '심사관별' };
const sections = { quality: '모델 성과', notices: '통지서 분석', work: '업무 현황', applications: '출원별' };
type Section = keyof typeof sections;
type Detail = keyof typeof qualityViews | keyof typeof workViews;
const labels = { ...qualityViews, ...workViews };
type Choices = { section: Section; quality: Detail; work: Detail; noticeDetails: boolean };
const initialChoices: Choices = { section: 'quality', quality: 'performance', work: 'models', noticeDetails: false };

function Report({ stats: s, filter, all, choices, changeView, batch, chart, changeChart }: {
  stats: Stats; filter: string; all: boolean; choices: Choices; changeView: (next: Choices) => void;
  batch: ReturnType<typeof useNoticeBatch>; chart: ChartView; changeChart: (next: ChartView) => void;
}) {
  const tables = reportTables(s, all, 'screen');
  const assessed = s.models.some(m => m.evaluated || m.ratings);
  const available = { quality: assessed, notices: s.noticeStats.total.delivered > 0, work: true, applications: !!s.accounts };
  const tabs = (Object.keys(sections) as Section[]).filter(key => available[key]);
  const active = available[choices.section] ? choices.section : 'work';
  const group = active === 'quality' || active === 'work' ? active : undefined;
  const views = (Object.keys(group === 'quality' ? qualityViews : workViews) as Detail[]).filter(key => {
    if (key === 'versions') return s.versions.some(v => v.modelVersion || v.methodVersion);
    if (key === 'distribution') return s.models.some(m => m.ratings);
    return tables[key].rows.length > 0;
  });
  const view = group && views.includes(choices[group]) ? choices[group] : views[0];
  const pending = pendingNotices(s.noticeStats);
  return <div className="pp-stat-report">
    <Charts stats={s} view={chart} changeView={changeChart} />
    <section className="pp-stat-panel pp-stat-detail" aria-label="상세 통계">
      <header>
        <div className="pp-stat-tabs" role="group" aria-label="상세 통계 보기">
          {tabs.map(key => <button key={key} type="button" disabled={batch.busy} aria-pressed={active === key}
            onClick={() => changeView({ ...choices, section: key })}>
            {sections[key]}
            {key === 'notices' && pending > 0 && <span title="심사이력 조회 대상"><span className="ui-sr-only">조회 대상 </span>{pending}</span>}
          </button>)}
        </div>
        {group && views.length > 1 && <span className="pp-stat-picker">
          <select aria-label={sections[group] + ' 상세 기준'} value={view} onChange={e => changeView({...choices, [group]: e.target.value})}>
            {views.map(key => <option key={key} value={key}>{labels[key]}</option>)}
          </select>
          <span className="pp-chevron" aria-hidden="true" />
        </span>}
        {active === 'notices' && <div className="pp-row pp-stat-notice-actions">
          <div className="pp-stat-switch" role="group" aria-label="통지서 분석 보기">
            {['활용 현황', '세부 지표'].map((name, i) => <button type="button" key={name}
              aria-pressed={choices.noticeDetails === !!i} onClick={() => changeView({ ...choices, noticeDetails: !!i })}>{name}</button>)}
          </div>
          <NoticeBatchButton stats={s.noticeStats} batch={batch} />
        </div>}
      </header>
      {group && view && <>
        <h2 className="pp-stat-print">{tables[view].name}</h2>
        <Grid key={view} table={tables[view]} />
      </>}
      {active === 'applications' && <>
        <h2 className="pp-stat-print">출원별 AI 문헌 평가</h2>
        <ApplicationDetails key={filter} filter={filter} all={all} />
      </>}
      {assessed && (active !== 'quality' || view !== 'performance') && <div className="pp-stat-print">
        <h2>{tables.performance.name}</h2>
        <Grid table={tables.performance} sortable={false} />
      </div>}
      {available.notices && <div className={active === 'notices' ? 'pp-stat-notices' : 'pp-stat-notices pp-stat-print'}>
        <h2 className="pp-stat-print">통지서 분석</h2>
        {active === 'notices' && <NoticeBatch stats={s.noticeStats} batch={batch} />}
        <NoticeTable key={filter + ':' + active} details={active !== 'notices' || choices.noticeDetails}
          table={tables.notices} stats={s.noticeStats} filter={filter} />
      </div>}
    </section>
  </div>;
}

type FilterOptions = {
  months: string[]; divisions: string[]; examiners?: string[]; models: string[]; cpcs: string[];
};

type VersionPair = { modelVersion: string; promptVersion: string };
const initialFilters = (demo: boolean) => ({
  all: '', month: demo ? '' : currentOperationMonth(), division: '', examiner: '', model: '', modelVersion: '', promptVersion: '', cpc: '',
});
type Filters = ReturnType<typeof initialFilters>;

function statsQuery(filters: Partial<Filters>, combined: boolean) {
  const params = new URLSearchParams();
  if (combined) params.set('includeDemo', '1');
  for (const [name, value] of Object.entries(filters)) if (value) params.set(name, value);
  if (filters.cpc) params.set('cpcExact', '1');
  return params.toString();
}

function monthText(month: string) {
  return month.slice(0, 4) + '년 ' + Number(month.slice(5)) + '월';
}

export function Statistics({ actor }: { actor: Actor }) {
  const { bureau, bureaus, busy, revision, refresh, run, dataPrefix, scope: selection } = usePortal();
  const combined = selection === 'combined';
  const [filters, setFilters] = useState(() => initialFilters(!!dataPrefix));
  const [views, setViews] = useState(initialChoices);
  const [chart, setChart] = useState<ChartView>({});
  const filter = statsQuery(filters, combined);
  const batch = useNoticeBatch(filter);
  const { all, month, division, model, modelVersion, examiner, cpc } = filters;
  const choices = statsQuery({ all, month, division }, combined);
  const options = useData<FilterOptions>(bureau, dataPrefix + '/stats/monthly?detail=filters' + (choices && '&' + choices), revision);
  const lists = options.data;
  const versionQuery = statsQuery({ all, month, division, model, examiner, cpc }, combined);
  const versions = useData<{ items: VersionPair[] }>(bureau, model
    ? dataPrefix + '/stats/monthly?detail=versions&' + versionQuery : '', revision);
  const pairs = versions.data?.items ?? [];
  const modelVersions = [...new Set(pairs.map(p => p.modelVersion).filter(Boolean))];
  const promptVersions = [...new Set(pairs.filter(p => !modelVersion || p.modelVersion === modelVersion)
    .map(p => p.promptVersion).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));
  const { data, error } = useData<Stats>(bureau, dataPrefix + '/stats/monthly' + (filter && '?' + filter), revision);
  const admin = actor.role === 'admin';
  const label = dataPrefix ? '데모' : combined ? '데모 포함' : '';
  const scope = [!dataPrefix && (all ? '전체 심사국' : bureau), label, month || '전체 기간', division, examiner,
    modelText(model), modelVersion && '모델 ' + modelVersion, filters.promptVersion && '프롬프트 ' + filters.promptVersion, cpc].filter(Boolean).join(' · ');
  const months = Array.from(new Set([currentOperationMonth(), ...(lists?.months ?? [])])).sort().reverse();
  const index = months.indexOf(month);
  const earlier = index >= 0 ? months[index + 1] : undefined;
  const later = index > 0 ? months[index - 1] : undefined;
  const chooseBureau = bureaus.length > 1 && !dataPrefix;
  const reset = () => setFilters(initialFilters(!!dataPrefix));

  function change(name: keyof Filters, value: string) {
    if (name === 'all' || name === 'month' || name === 'division') {
      setFilters({ ...filters, division: '', examiner: '', model: '', modelVersion: '', promptVersion: '', cpc: '', [name]: value });
    } else if (name === 'model' || name === 'examiner' || name === 'cpc') {
      setFilters({ ...filters, modelVersion: '', promptVersion: '', [name]: value });
    } else if (name === 'modelVersion') {
      setFilters({ ...filters, modelVersion: value, promptVersion: '' });
    } else setFilters({ ...filters, [name]: value });
  }

  function picker(name: keyof Filters, label: string, values: string[] = [], format = (value: string) => value) {
    const selected = filters[name];
    const noVersions = (name === 'modelVersion' || name === 'promptVersion') && !values.length;
    return <label>{label}
      <span className="pp-stat-picker">
        <select name={name} value={selected} disabled={busy || noVersions || (!lists && name !== 'month')}
          onChange={e => change(name, e.target.value)}>
          <option value="">{name === 'month' ? '전체 기간' : noVersions ? versions.data ? '버전 없음' : '조회 중' : '전체'}</option>
          {selected && !values.includes(selected) && <option value={selected}>{format(selected)}</option>}
          {values.map(value => <option key={value} value={value}>{format(value)}</option>)}
        </select>
        <span aria-hidden="true" className="pp-chevron" />
      </span>
    </label>;
  }

  return <div className="pp-stat">
    <Heading title="조사 통계">
      <div className="pp-row pp-stat-actions">
        {admin && <span className="pp-stat-picker"><ScopePicker /><span aria-hidden="true" className="pp-chevron" /></span>}
        <button className="pp-small" aria-label="조회 결과 인쇄" disabled={!data?.jobs || busy} onClick={() => window.print()}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6zM16 11h2"/>
          </svg>인쇄
        </button>
        <button className="pp-primary pp-small" aria-label="조회 결과 엑셀 저장" disabled={!data?.jobs || busy}
          onClick={() => data && run(() => download(bureau, filter, data, scope, Object.values(reportTables(data, !!all)), dataPrefix))}>
          <AppIcon name="document-download" size={18} />엑셀 저장
        </button>
      </div>
    </Heading>
    <strong className="pp-stat-print">{scope}</strong>
    <div className="pp-stat-filters" role="group" aria-label="통계 조회 조건" data-wide={chooseBureau && admin}>
      <div className="pp-stat-period">
        {picker('month', '의뢰월', months, monthText)}
        {months.length > 1 && <>
          <button type="button" aria-label="이전 의뢰월" title={earlier && monthText(earlier)} disabled={busy || !earlier}
            onClick={() => earlier && change('month', earlier)}><AppIcon name="arrow-left" size={17} /></button>
          <button type="button" aria-label="다음 의뢰월" title={later && monthText(later)} disabled={busy || !later}
            onClick={() => later && change('month', later)}><AppIcon name="arrow-right" size={17} /></button>
        </>}
      </div>
      {chooseBureau && <label>심사국
        <span className="pp-stat-picker">
          <BureauPicker all={admin ? !!all : undefined} onChange={value => change('all', value ? '1' : '')} />
          <span aria-hidden="true" className="pp-chevron" />
        </span>
      </label>}
      {picker('division', '심사과', lists?.divisions)}
      {admin && picker('examiner', '심사관 ID', lists?.examiners)}
      {picker('model', 'AI 모델', lists?.models, modelText)}
      {picker('cpc', 'CPC', lists?.cpcs)}
      <button type="button" className="pp-stat-reset" onClick={reset} disabled={busy}>
        <AppIcon name="refresh" size={17} />초기화
      </button>
      {model && <div className="pp-stat-versions">
        {picker('modelVersion', '모델 버전', modelVersions)}
        {picker('promptVersion', '프롬프트 버전', promptVersions)}
      </div>}
    </div>
    {(error || options.error || versions.error) ? <div role="alert" className="pp-hint pp-alert">{problem(error || options.error || versions.error)} <button onClick={refresh}>다시 시도</button></div>
      : !data ? <div role="status" className="pp-stat-loading"><span className="ui-sr-only">통계 집계 중</span></div>
      : !data.requests ? <div className="pp-stat-panel"><Empty>조건에 맞는 의뢰가 없습니다.
        {month ? <button type="button" className="pp-small" onClick={() => change('month', '')}>전체 기간 보기</button>
          : (division || examiner || model || cpc) && <button type="button" className="pp-small" onClick={reset}>초기화</button>}
      </Empty></div>
      : <Report filter={filter} all={!!all} stats={data} choices={views} changeView={setViews}
          chart={chart} changeChart={setChart} batch={batch} />}
  </div>;
}
