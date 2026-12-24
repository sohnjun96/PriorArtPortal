import { useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { currentOperationMonth } from '@/app/lib/evaluation';
import { createWorkbookBlob, type ExportSheet } from '@/app/lib/export-workbook';
import { chooseSaveFile, writeChosenFile } from '@/app/lib/save-file';
import { BureauPicker, call, Data, Empty, Heading, modelText, problem, ScopePicker, timeText, useData, usePortal } from './common';
import { applicationTable, percent, reportTables, tableRows, type Applications, type Progress, type Stats, type Table } from './statistics-report';
import type { Actor, Go } from './types';
import { NoticeBatch, useNoticeBatch } from './notice-batch';

function Metrics({ stats: s }: { stats: Progress }) {
  return <dl className="pp-stat-metrics">
    <div><dt>참여 심사관</dt><dd>{s.participants}명</dd></div>
    <div><dt>조사 의뢰</dt><dd>{s.requests}건</dd></div>
    <div><dt>AI 납품</dt><dd>{s.delivered}<small> / {s.jobs}건</small></dd></div>
    <div><dt>평가 완료</dt><dd>{s.complete}건 <small>{percent(s.complete, s.requests)}</small></dd></div>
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

function Grid({ table, alwaysTotal = false }: { table: Table; alwaysTotal?: boolean }) {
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
      {table.total && (alwaysTotal || table.rows.length > 1) && <tfoot><tr>{cells(table.total)}</tr></tfoot>}
    </table>
  </div>;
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

function exportCsv(table: Table, label: string, name = '모델별_조사통계') {
  const csv = tableRows(table).map(row => row.map(cell => {
    const text = String(cell).replace(/"/g, '""');
    return '"' + (/^[=+@-]/.test(text) ? "'" : '') + text + '"';
  }).join(',')).join('\r\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob(['\ufeff', csv], { type:'text/csv;charset=utf-8' }));
  link.download = (label ? label + '_' : '') + name + '.csv';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

const detailLabels = {
  versions: '프롬프트 버전별', paired: '동일 의뢰 비교', groups: '심사과별', accounts: '심사관별',
  applications: '출원별', models: 'AI 작업 현황', distribution: '점수 분포', ranks: '문헌 순위별',
};
type Detail = keyof typeof detailLabels;

function Report({ stats: s, filter, all, label, detail, onSelect, batch }: {
  batch: ReturnType<typeof useNoticeBatch>;
  stats: Stats; filter: string; all: boolean; label: string; detail: Detail; onSelect: (value: Detail) => void;
}) {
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
    <section className="pp-stat-panel pp-stat-performance">
      <header className="pp-head">
        <h2>{tables.performance.name}</h2>
        <button className="pp-small" aria-label="모델별 검색 성과 CSV 저장"
          onClick={() => exportCsv(reportTables(s, all).models, label)}>CSV 저장</button>
      </header>
      <Grid table={tables.performance} />
    </section>
    <section className="pp-stat-panel pp-stat-notices">
      <header className="pp-head">
        <h2>{tables.notices.name}</h2>
        <button className="pp-small" aria-label="통지서 분석 통계 CSV 저장" disabled={!notice.delivered || batch.busy}
          onClick={() => exportCsv(reportTables(s, all).notices, label, '통지서_분석_통계')}>CSV 저장</button>
      </header>
      <div className="pp-stat-notice-summary">
        <span>심사이력 확인 <b>{notice.checked} / {notice.delivered}건</b></span>
        <span>의뢰 후 착수 <b>{notice.started}건</b></span>
        <details>
          <summary>집계 기준</summary>
          <p>가장 최근에 저장한 심사이력에서 의뢰일 다음 날부터 의견제출통지서, 거절결정서 또는 등록결정서가
            발송된 의뢰를 착수 1건으로 셉니다. 모델별로 납품한 의뢰만 포함하며, AI 전체는 조회한 모델의 문헌을 합쳐 판정합니다.</p>
          <p>첫 통지에서 기재불비만 지적했거나 통지 없이 바로 등록된 경우는 전부활용입니다.
            의뢰 후 첫 통지 기준의 판정이 없거나 확인·재평가가 필요한 건은 미판정에 포함합니다.</p>
          <p>일괄 조회는 현재 조회 조건의 미확인·미착수 의뢰만 확인합니다. 두 평가 기준 중 하나라도 전부활용·일부활용·미활용이
            확정된 의뢰는 제외합니다. 납품 후 문헌이 바뀌어도 의뢰 목록에서 직접 다시 평가해야 합니다.</p>
        </details>
      </div>
      <NoticeBatch stats={s.noticeStats} batch={batch} />
      {notice.delivered ? <Grid table={tables.notices} alwaysTotal /> : <Empty>아직 납품된 의뢰가 없습니다.</Empty>}
      {notice.delivered > 0 && <p className="pp-stat-notice-note">
        활용률은 ‘의뢰 후 첫 통지’ 기준의 등급별 건수를 착수 건수로 나눈 값입니다.
        {notice.unresolved > 0 && <> 착수 건수에는 미판정도 포함됩니다.</>}
        {notice.checked < notice.delivered && <> 심사이력 미확인 {notice.delivered - notice.checked}건은 제외했습니다.</>}
      </p>}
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
      <select name={name} value={selected} disabled={busy || noVersions || (!lists && name !== 'month')}
        onChange={e => change(name, e.target.value)}>
        <option value="">{name === 'month' ? '전체 기간' : noVersions ? versions.data ? '버전 없음' : '조회 중' : '전체'}</option>
        {selected && !values.includes(selected) && <option value={selected}>{format(selected)}</option>}
        {values.map(value => <option key={value} value={value}>{format(value)}</option>)}
      </select>
    </label>;
  }

  return <div className="pp-stat">
    <Heading title="조사 통계">
      <div className="pp-row pp-stat-actions">
        {admin && <ScopePicker />}
        <button className="pp-small" aria-label="조회 결과 인쇄" disabled={!data?.jobs || busy} onClick={() => window.print()}>인쇄</button>
        <button className="pp-small" aria-label="조회 결과 엑셀 저장" disabled={!data?.jobs || busy}
          onClick={() => data && run(() => download(bureau, filter, data, scope, Object.values(reportTables(data, !!all)), dataPrefix))}>
          <AppIcon name="document-download" size={18} />엑셀 저장
        </button>
      </div>
    </Heading>
    <strong className="pp-stat-print">{scope}</strong>
    <div className="pp-tools" role="group" aria-label="통계 조회 조건">
      {bureaus.length > 1 && !dataPrefix && <label>심사국
        <BureauPicker all={admin ? !!all : undefined} onChange={value => change('all', value ? '1' : '')} />
      </label>}
      {picker('month', '의뢰월', months, monthText)}
      {picker('division', '심사과', lists?.divisions)}
      {admin && picker('examiner', '심사관 ID', lists?.examiners)}
      {picker('model', 'AI 모델', lists?.models, modelText)}
      {model && picker('modelVersion', '모델 버전', modelVersions)}
      {model && picker('promptVersion', '프롬프트 버전', promptVersions)}
      {picker('cpc', 'CPC', lists?.cpcs)}
      <button disabled={busy} onClick={() => setFilters(initialFilters(!!dataPrefix))}>초기화</button>
    </div>
    {(error || options.error || versions.error) ? <div role="alert" className="pp-hint pp-alert">{problem(error || options.error || versions.error)} <button onClick={refresh}>다시 시도</button></div>
      : data ? <Report filter={filter} all={!!all} label={label} stats={data} detail={detail} onSelect={setDetail} batch={batch} />
      : <div role="status" className="pp-wait">통계 집계 중</div>}
  </div>;
}
