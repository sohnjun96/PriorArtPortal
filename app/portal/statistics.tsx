import { useState, type ReactNode } from 'react';
import AppIcon from '@/app/components/app-icon';
import { currentOperationMonth } from '@/app/lib/evaluation';
import { createWorkbookBlob, type ExportSheet } from '@/app/lib/export-workbook';
import { chooseSaveFile, writeChosenFile } from '@/app/lib/save-file';
import { call, Data, Empty, Heading, modelText, problem, ScopePicker, timeText, useData, usePortal } from './common';
import { applicationTable, percent, reportTables, tableRows, type Applications, type Progress, type Stats, type Table } from './statistics-report';
import type { Actor, Go } from './types';

function Metrics({ stats: s }: { stats: Progress }) {
  const metrics = [
    ['참여 심사관', s.participants + '명', s.participants ? '1인당 ' + (s.requests / s.participants).toFixed(1) + '건' : ''],
    ['조사 의뢰', s.requests + '건', '납품 문헌 ' + s.documents + '건'],
    ['납품 완료 작업', s.delivered + '건', '전체 ' + s.jobs + '건 중 ' + percent(s.delivered, s.jobs)],
    ['평가 완료 의뢰', s.complete + '건', '전체 의뢰의 ' + percent(s.complete, s.requests)],
  ];
  return <dl className="pp-stat-metrics">
    {metrics.map(([name, value, hint]) => <div key={name}><dt>{name}</dt><dd>{value}{hint && <small>{hint}</small>}</dd></div>)}
  </dl>;
}

export function OperationsSummary({ go, bureau }: { go: Go; bureau: string }) {
  const { bureau: current, revision, discard, refresh, busy } = usePortal();
  const { data, error } = useData<Progress>(bureau, '/stats/monthly?summary=1', revision);
  if (error) return <div role="alert" className="pp-hint pp-alert">{problem(error)}
    <button onClick={() => { if (discard()) refresh(); }}>다시 시도</button></div>;
  if (!data) return <div role="status" className="pp-wait">운영 현황 불러오는 중</div>;
  return <section className="pp-operation" aria-label="운영 현황">
    <div className="pp-head">
      <h2>{bureau} 운영 현황 <small>전체 기간</small></h2>
      {current === bureau && <button className="pp-small" disabled={busy} onClick={() => go({ page: 'stats' })}>상세 통계<AppIcon name="arrow-right" size={17} /></button>}
    </div>
    {data.requests ? <Metrics stats={data} /> : <p>아직 접수된 의뢰가 없습니다.</p>}
  </section>;
}

function Grid({ table }: { table: Table }) {
  if (!table.rows.length) return <Empty>집계할 자료가 없습니다.</Empty>;
  const cells = (row: (string | number)[]) => row.map((value,i) =>
    i === 0 ? <th key={i} scope="row">{value}</th> : <td key={i}>{value}</td>);
  return <div className="pp-table" role="region" aria-label={table.name} tabIndex={0}>
    <table>
      <thead><tr>{table.columns.map(col => <th key={col} scope="col">{col}</th>)}</tr></thead>
      <tbody>{table.rows.map((row,i) => <tr key={i}>{cells(row)}</tr>)}</tbody>
      {table.total && <tfoot><tr>{cells(table.total)}</tr></tfoot>}
    </table>
  </div>;
}

function Panel({ table, children }: { table: Table; children?: ReactNode }) {
  return <section className="pp-stat-panel">
    <header className="pp-head"><h2>{table.name}</h2>{children}</header>
    <Grid table={table} />
  </section>;
}

const applicationPath = (filter: string, page: number) =>
  '/stats/monthly?' + (filter && filter + '&') + 'detail=applications&page=' + page;

function ProgressDetails({ stats: s, accounts, filter }: { stats: Stats; accounts: Table; filter: string }) {
  const { dataPrefix } = usePortal();
  const [applications, setApplications] = useState(false);
  const [page, setPage] = useState(1);
  return <section className="pp-stat-panel">
    <header className="pp-head">
      <div><h2>의뢰 진행 현황</h2>
        <small>미평가 {s.requests - s.complete - s.evaluating}건 · 일부 평가 {s.evaluating}건 · 평가 완료 {s.complete}건</small>
      </div>
      <div className="pp-stat-switch" role="group" aria-label="진행 현황 보기">
        <button className="pp-small" aria-pressed={!applications} onClick={() => setApplications(false)}>심사관별</button>
        <button className="pp-small" aria-pressed={applications} onClick={() => setApplications(true)}>출원별</button>
      </div>
    </header>
    {!applications ? <Grid table={accounts} /> :
      <Data<Applications> path={dataPrefix + applicationPath(filter, page)}>{result => <>
        <Grid table={applicationTable(result.items)} />
        {(result.hasMore || page > 1) && <div className="pp-row pp-pager">
          <button disabled={page === 1} onClick={() => setPage(page - 1)}>이전</button>{page}
          <button disabled={!result.hasMore} onClick={() => setPage(page + 1)}>다음</button>
        </div>}
      </>}</Data>}
  </section>;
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

function exportCsv(table: Table, label: string) {
  const csv = tableRows(table).map(row => row.map(cell => {
    const text = String(cell).replace(/"/g, '""');
    return '"' + (/^[=+@-]/.test(text) ? "'" : '') + text + '"';
  }).join(',')).join('\r\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob(['\ufeff', csv], { type:'text/csv;charset=utf-8' }));
  link.download = (label ? label + '_' : '') + '모델별_조사통계.csv';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

function Report({ stats: s, filter }: { stats: Stats; filter: string }) {
  const { bureau, busy, run, dataPrefix } = usePortal();
  if (!s.requests) return <Empty>{filter ? '조건에 맞는 의뢰가 없습니다.' : '아직 접수된 의뢰가 없습니다.'}</Empty>;
  const params = new URLSearchParams(filter);
  const all = params.get('all') === '1';
  const label = dataPrefix ? '데모' : params.has('includeDemo') ? '데모 포함' : '';
  const scope = [!dataPrefix && (all ? '전체 심사국' : bureau), label, params.get('month') || '전체 기간', params.get('division'), params.get('examiner'),
    modelText(params.get('model') || ''), params.get('modelVersion') && '모델 ' + params.get('modelVersion'),
    params.get('promptVersion') && '프롬프트 ' + params.get('promptVersion'), params.get('cpc')].filter(Boolean).join(' · ');
  const tables = reportTables(s, all);
  return <div className="pp-stat-report">
    <div className="pp-head">
      <strong>{scope}</strong>
      <div className="pp-row pp-stat-actions">
        <button className="pp-small" aria-label="조회 결과 인쇄" disabled={!s.jobs || busy} onClick={() => window.print()}>인쇄</button>
        <button className="pp-small" aria-label="조회 결과 엑셀 저장" disabled={!s.jobs || busy}
          onClick={() => run(() => download(bureau, filter, s, scope, Object.values(tables), dataPrefix))}>
          <AppIcon name="document-download" size={18} />엑셀 저장
        </button>
      </div>
    </div>
    <Metrics stats={s} />
    <div className="pp-stat-status">
      <div><strong>AI 작업</strong><span>조사 중 <b>{s.inProgress}건</b></span><span>실패 <b>{s.failed}건</b></span></div>
      <div><strong>의뢰</strong><span>일부 납품 <b>{s.partial}건</b></span>
        <span>납품 완료 <b>{s.fullyDelivered}건 ({percent(s.fullyDelivered, s.requests)})</b></span>
        <span>납품 후 평가율 <b>{percent(s.complete, s.fullyDelivered)}</b></span>
      </div>
    </div>
    {s.divisions && <Panel table={tables.groups} />}
    <div className="pp-stat-pair"><Panel table={tables.performance} /><Panel table={tables.distribution} /></div>
    {s.accounts && <ProgressDetails stats={s} accounts={tables.accounts} filter={filter} />}
    <Panel table={tables.models}><button className="pp-small" aria-label="모델별 검색 성과 CSV 저장" onClick={() => exportCsv(tables.models, label)}>CSV 저장</button></Panel>
    {[tables.paired, tables.versions, tables.ranks].map(table => table.rows.length > 0 && <Panel key={table.name} table={table} />)}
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
  const { bureau, busy, revision, refresh, dataPrefix, scope: selection } = usePortal();
  const combined = selection === 'combined';
  const [draft, setDraft] = useState(() => initialFilters(!!dataPrefix));
  const [filter, setFilter] = useState(() => statsQuery(draft, combined));
  const { all, month, division, model, modelVersion, examiner, cpc } = draft;
  const scope = statsQuery({ all, month, division }, combined);
  const options = useData<FilterOptions>(bureau, dataPrefix + '/stats/monthly?detail=filters' + (scope && '&' + scope), revision);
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
  const apply = (next: string) => next === filter ? refresh() : setFilter(next);
  const months = Array.from(new Set([currentOperationMonth(), ...(lists?.months ?? [])])).sort().reverse();

  function change(name: keyof Filters, value: string) {
    if (name === 'all' || name === 'month' || name === 'division') {
      setDraft({ ...draft, division: '', examiner: '', model: '', modelVersion: '', promptVersion: '', cpc: '', [name]: value });
    } else if (name === 'model' || name === 'examiner' || name === 'cpc') {
      setDraft({ ...draft, modelVersion: '', promptVersion: '', [name]: value });
    } else if (name === 'modelVersion') {
      setDraft({ ...draft, modelVersion: value, promptVersion: '' });
    } else setDraft({ ...draft, [name]: value });
  }

  function picker(name: keyof Filters, label: string, values: string[] = [], format = (value: string) => value) {
    const selected = draft[name];
    const noVersions = (name === 'modelVersion' || name === 'promptVersion') && !values.length;
    return <label>{label}
      <select name={name} value={selected} disabled={busy || noVersions || (!lists && name !== 'month')}
        onChange={e => change(name, e.target.value)}>
        <option value="">{name === 'month' ? '전체 기간' : noVersions ? versions.data ? '버전 없음' : '조회 중' : '전체'}</option>
        {selected && !values.includes(selected) && <option value={selected}>{format(selected)}</option>}
        {values.map(value => <option key={value} value={value}>{format(value)}</option>)}
      </select>
    </label>;
  }

  return <div className="pp-stat">
    <Heading title="조사 통계">{admin && <ScopePicker />}</Heading>
    <form className="pp-tools" aria-label="통계 조회 조건" onReset={e => {
      e.preventDefault();
      const defaults = initialFilters(!!dataPrefix);
      setDraft(defaults);
      apply(statsQuery(defaults, combined));
    }} onSubmit={e => { e.preventDefault(); apply(statsQuery(draft, combined)); }}>
      {admin && bureau !== '샘플' && !dataPrefix && <label>심사국<select name="all" value={all} disabled={busy} onChange={e => change('all', e.target.value)}>
        <option value="">{bureau}</option><option value="1">전체 심사국</option>
      </select></label>}
      {picker('month', '의뢰월', months, monthText)}
      {picker('division', '심사과', lists?.divisions)}
      {admin && picker('examiner', '심사관 ID', lists?.examiners)}
      {picker('model', 'AI 모델', lists?.models, modelText)}
      {model && picker('modelVersion', '모델 버전', modelVersions)}
      {model && picker('promptVersion', '프롬프트 버전', promptVersions)}
      {picker('cpc', 'CPC', lists?.cpcs)}
      <div className="pp-row"><button disabled={busy} className="pp-primary">조회</button><button type="reset" disabled={busy}>초기화</button></div>
    </form>
    {(error || options.error || versions.error) ? <div role="alert" className="pp-hint pp-alert">{problem(error || options.error || versions.error)} <button onClick={refresh}>다시 시도</button></div>
      : data ? <Report filter={filter} stats={data} /> : <div role="status" className="pp-wait">통계 집계 중</div>}
  </div>;
}
