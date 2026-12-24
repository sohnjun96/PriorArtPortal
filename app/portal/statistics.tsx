import { useState, type CSSProperties } from 'react';
import AppIcon from '@/app/components/app-icon';
import { currentOperationMonth } from '@/app/lib/evaluation';
import { createWorkbookBlob, type ExportSheet } from '@/app/lib/export-workbook';
import { chooseSaveFile, writeChosenFile } from '@/app/lib/save-file';
import { BureauPicker, call, Data, Empty, Heading, modelText, problem, ScopePicker, timeText, useData, usePortal } from './common';
import { applicationTable, percent, reportTables, tableRows, type Applications, type Progress, type Row, type Stats, type Table } from './statistics-report';
import type { Actor, Go } from './types';
import { NoticeBatch, NoticeBatchButton, useNoticeBatch } from './notice-batch';
import { NoticeTable } from './notice-table';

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
        <span className="pp-stat-ring" style={{ '--rate': s.requests ? completion : '0%' } as CSSProperties}>
          <span>{completion}</span>
        </span>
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
    {data.requests ? <Metrics stats={data} /> : <p>아직 접수된 의뢰가 없습니다.</p>}
  </section>;
}

function Grid({ table }: { table: Table }) {
  if (!table.rows.length) return <Empty>집계할 자료가 없습니다.</Empty>;
  const styles = table.columns.map(name =>
    ['심사과', '심사관 ID', 'AI 모델', '비교 모델', '모델 버전', '프롬프트 버전', '상태'].includes(name) ? 'pp-stat-label'
      : ['의뢰 활용률', '확정분 인용률', '완료율'].includes(name) ? 'pp-stat-rate' : undefined);
  const cells = (row: (string | number)[]) => row.map((value,i) =>
    i === 0 ? <th key={i} scope="row">{value}</th> : <td key={i} className={value === '—' ? 'pp-stat-none' : styles[i]}>{value}</td>);
  return <div className="pp-table" role="region" aria-label={table.name} tabIndex={0}>
    <table>
      <thead><tr>{table.columns.map((col, i) => <th key={col} className={styles[i]} scope="col">{col}</th>)}</tr></thead>
      <tbody>{table.rows.map((row,i) => <tr key={i}>{cells(row)}</tr>)}</tbody>
      {table.total && table.rows.length > 1 && <tfoot><tr>{cells(table.total)}</tr></tfoot>}
    </table>
  </div>;
}

type ViewChoice = readonly [boolean, (value: boolean) => void];

function ViewSwitch({ label, choices, view: [second, select] }: {
  label: string; choices: [string, string]; view: ViewChoice;
}) {
  return <div className="pp-stat-switch" role="group" aria-label={label}>
    <button type="button" aria-pressed={!second} onClick={() => select(false)}>{choices[0]}</button>
    <button type="button" aria-pressed={second} onClick={() => select(true)}>{choices[1]}</button>
  </div>;
}

function Performance({ table, view }: { table: Table; view: ViewChoice }) {
  const [showTable] = view;
  const rate = (value: string | number, counts: string | number, label: string) =>
    <td data-label={label}>
      <div className="pp-stat-bar">
        <span className="pp-stat-track" aria-hidden="true">
          {value !== '—' && <span style={{ width: String(value) }} />}
        </span>
        <strong>{value}</strong>
        {counts !== '—' && <small>{counts}</small>}
      </div>
    </td>;
  const row = ([model, usage, citation, score, used, cited, rated]: Row) => <tr key={model}>
    <th scope="row">{model}</th>
    {rate(usage, used, '의뢰 활용률')}
    {rate(citation, cited, '확정분 인용률')}
    <td data-label="평균 점수">{score}</td>
    <td data-label="평가 문헌">{rated}건</td>
  </tr>;
  return <section className="pp-stat-panel pp-stat-performance">
    <header className="pp-head">
      <h2>{table.name}<small>{table.rows.length}개</small></h2>
      {!!table.rows.length && <ViewSwitch label="성과 표시 방식" choices={['그래프', '표']} view={view} />}
    </header>
    {showTable || !table.rows.length ? <Grid table={table} /> :
      <div className="pp-table pp-performance-chart" role="region" aria-label={table.name} tabIndex={0}>
        <table>
          <thead><tr>
            <th scope="col">AI 모델</th>
            <th scope="col">의뢰 활용률 <small>활용 / 평가</small></th>
            <th scope="col">확정분 인용률 <small>인용 / 확정</small></th>
            <th scope="col">평균 점수</th>
            <th scope="col">평가 문헌</th>
          </tr></thead>
          <tbody>{table.rows.map(row)}</tbody>
          {table.total && table.rows.length > 1 && <tfoot>{row(table.total)}</tfoot>}
        </table>
      </div>}
  </section>;
}

const applicationPath = (filter: string, page: number) =>
  '/stats/monthly?' + (filter && filter + '&') + 'detail=applications&page=' + page;

function ApplicationDetails({ filter, all }: { filter: string; all: boolean }) {
  const { dataPrefix } = usePortal();
  const [page, setPage] = useState(1);
  return <Data<Applications> path={dataPrefix + applicationPath(filter, page)}>{result => <>
    <Grid table={applicationTable(result.items, { all })} />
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

const detailLabels = {
  versions: '프롬프트 버전별', paired: '동일 의뢰 비교', groups: '심사과별', accounts: '심사관별',
  applications: '출원별', models: 'AI 작업 현황', distribution: '점수 분포', ranks: '문헌 순위별',
};
type Detail = keyof typeof detailLabels;

function Report({ stats: s, filter, all, detail, onSelect, batch, performanceView, noticeView }: {
  performanceView: ViewChoice; noticeView: ViewChoice;
  batch: ReturnType<typeof useNoticeBatch>;
  stats: Stats; filter: string; all: boolean; detail: Detail; onSelect: (value: Detail) => void;
}) {
  const [details] = noticeView;
  if (!s.requests) return <Empty>조건에 맞는 의뢰가 없습니다.</Empty>;
  const tables = reportTables(s, all, 'screen');
  const tabs = (Object.keys(detailLabels) as Detail[]).filter(key => {
    if (key === 'applications') return !!s.accounts;
    if (key === 'versions') return s.versions.some(v => v.modelVersion || v.methodVersion);
    if (key === 'distribution') return s.models.some(m => m.ratings);
    return tables[key].rows.length > 0;
  });
  const active = tabs.includes(detail) ? detail : tabs[0];
  const notice = s.noticeStats.total;
  return <div className="pp-stat-report">
    <Metrics stats={s} />
    <Performance table={tables.performance} view={performanceView} />
    <section className="pp-stat-panel pp-stat-notices">
      <header className="pp-head">
        <div className="pp-row">
          <h2>{tables.notices.name}</h2>
          {!!notice.delivered && <ViewSwitch label="통지서 분석 보기" choices={['활용 현황', '세부 지표']} view={noticeView} />}
        </div>
        <NoticeBatchButton stats={s.noticeStats} batch={batch} />
      </header>
      <NoticeBatch stats={s.noticeStats} batch={batch} />
      {notice.delivered
        ? <NoticeTable key={filter} details={details} table={tables.notices} stats={s.noticeStats} filter={filter} />
        : <Empty>아직 납품된 의뢰가 없습니다.</Empty>}
    </section>
    {active && <section className="pp-stat-panel pp-stat-detail" aria-label="상세 통계">
      <header className="pp-head">
        <h2 className="pp-stat-print">{active === 'applications' ? '출원별 AI 문헌 평가' : tables[active].name}</h2>
        <div className="pp-stat-tabs" role="group" aria-label="상세 통계 보기">
          {tabs.map(key => <button key={key} aria-pressed={active === key} onClick={() => onSelect(key)}>{detailLabels[key]}</button>)}
        </div>
      </header>
      {active === 'applications' ? <ApplicationDetails key={filter} filter={filter} all={all} /> : <Grid key={active} table={tables[active]} />}
    </section>}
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
  const [detail, setDetail] = useState<Detail>('versions');
  const performanceView = useState(false);
  const noticeView = useState(false);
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
        {name === 'month' && <AppIcon name="calendar" size={18} />}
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
        <button className="pp-small" aria-label="조회 결과 인쇄" disabled={!data?.jobs || busy} onClick={() => window.print()}>인쇄</button>
        <button className="pp-primary pp-small" aria-label="조회 결과 엑셀 저장" disabled={!data?.jobs || busy}
          onClick={() => data && run(() => download(bureau, filter, data, scope, Object.values(reportTables(data, !!all)), dataPrefix))}>
          <AppIcon name="document-download" size={18} />엑셀 저장
        </button>
      </div>
    </Heading>
    <strong className="pp-stat-print">{scope}</strong>
    <div className="pp-tools" role="group" aria-label="통계 조회 조건">
      {bureaus.length > 1 && !dataPrefix && <label>심사국
        <span className="pp-stat-picker">
          <BureauPicker all={admin ? !!all : undefined} onChange={value => change('all', value ? '1' : '')} />
          <span aria-hidden="true" className="pp-chevron" />
        </span>
      </label>}
      {picker('month', '의뢰월', months, monthText)}
      {picker('division', '심사과', lists?.divisions)}
      {admin && picker('examiner', '심사관 ID', lists?.examiners)}
      {picker('model', 'AI 모델', lists?.models, modelText)}
      {model && picker('modelVersion', '모델 버전', modelVersions)}
      {model && picker('promptVersion', '프롬프트 버전', promptVersions)}
      {picker('cpc', 'CPC', lists?.cpcs)}
      <button disabled={busy} onClick={() => setFilters(initialFilters(!!dataPrefix))}>
        <AppIcon name="refresh" size={17} />초기화
      </button>
    </div>
    {(error || options.error || versions.error) ? <div role="alert" className="pp-hint pp-alert">{problem(error || options.error || versions.error)} <button onClick={refresh}>다시 시도</button></div>
      : data ? <Report filter={filter} all={!!all} stats={data} detail={detail} onSelect={setDetail}
        performanceView={performanceView} noticeView={noticeView} batch={batch} />
      : <div role="status" className="pp-wait">통계 집계 중</div>}
  </div>;
}
