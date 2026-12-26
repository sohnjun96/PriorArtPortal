import { useEffect, useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { currentOperationMonth } from '@/app/lib/evaluation';
import { createWorkbookBlob, type ExportSheet } from '@/app/lib/export-workbook';
import { chooseSaveFile, writeChosenFile } from '@/app/lib/save-file';
import { BureauPicker, Empty, Heading, modelText, problem, ScopePicker, timeText, useData, usePortal } from './common';
import { bureauLabel, detailTables, exportTables, percent, reportTables, sortRows, tableRows, type ModelGroup, type Row, type Sort, type Stats, type Table } from './statistics-report';
import { OperationControls } from './administration';
import type { Actor } from './types';
import { NoticeBatch, NoticeBatchButton, useNoticeBatch } from './notice-batch';
import { NoticeTable } from './notice-table';
import { Charts, Overview, type ChartView } from './statistics-charts';

type OpenModels = (group: ModelGroup) => void;

function Grid({ table, openModels }: { table: Table; openModels?: OpenModels }) {
  const [sort, setSort] = useState<Sort>();
  const { busy } = usePortal();
  if (!table.rows.length) return <Empty>집계 자료가 없습니다.</Empty>;
  const styles = table.columns.map(name =>
    ['CPC 앞 4자리', '심사과', '심사관 ID', 'AI 모델', '비교 모델', '모델 버전', '프롬프트 버전', '상태'].includes(name) ? 'pp-stat-label'
      : ['평가율', '납품률', '인용률', '인용 의뢰 비율', '확정분 인용률', '완료율'].includes(name) ? 'pp-stat-rate' : undefined);
  function renderRow(row: Row, index: number) {
    const group = table.modelGroups?.get(row);
    const open = group && openModels ? () => openModels(group) : undefined;
    return <tr key={index} className={open ? 'pp-stat-group' : undefined} onClick={busy ? undefined : open}>
      <th scope="row">{open ? <button type="button" disabled={busy} aria-label={row[0] + ' AI 모델별 통계 보기'}>
        {row[0]}<AppIcon name="arrow-right" size={16} />
      </button> : row[0]}</th>
      {row.slice(1).map((value,i) => <td key={i} className={value === '—' ? 'pp-stat-none' : styles[i+1]}>{value}</td>)}
    </tr>;
  }
  const canSort = table.rows.length > 1;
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
      <tbody>{rows.map(renderRow)}</tbody>
      {table.total && rows.length > 1 && <tfoot>{renderRow(table.total, -1)}</tfoot>}
    </table>
  </div>;
}

async function download(s: Stats, scope: string, all: boolean) {
  const destination = await chooseSaveFile('조사통계_' + scope + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx');
  if (!destination) return;
  const sheets: ExportSheet[] = [{ name: '운영 현황', rows: [
    ['항목', '집계'], ['조회 범위', scope], ['조회 시각', timeText(s.asOf)], ['참여 심사관', s.participants],
    ['집계 기준', '출원번호별로 배정된 모든 AI의 납품·평가 완료 여부'], ['조사 의뢰', s.applications],
    ['납품 완료', s.deliveredApplications], ['평가 완료', s.evaluatedApplications],
    ['의뢰 완료율', percent(s.evaluatedApplications, s.applications)], ['납품 후 평가율', percent(s.evaluatedApplications, s.deliveredApplications)],
    ['납품 문헌', s.documents], ['AI 작업', s.jobs], ['조사 중인 작업', s.inProgress], ['실패한 작업', s.failed],
    ['CPC 집계 기준', '출원별로 서로 다른 앞 네 자리에 한 번씩 포함하고 전체 건수에서 중복 제외'],
    ['활용률 기준', '전부활용·일부활용·미활용으로 판정된 건의 합계'],
  ] }];
  for (const table of exportTables(s, all)) if (table.rows.length) sheets.push({ name: table.name, rows: tableRows(table) });
  await writeChosenFile(destination, await createWorkbookBlob(sheets));
}

const sections = { model: 'AI 모델별', division: '심사과별', cpc: 'CPC 앞 4자리별', notices: '통지서 점검' };
type Section = keyof typeof sections;
const modelViews = {
  performance: '인용 성과', versions: '프롬프트 버전별', paired: '동일 의뢰 비교',
  distribution: '점수 분포', ranks: '문헌 순위별', models: 'AI 작업 현황',
};
type ModelView = keyof typeof modelViews;

function ModelAnalysis({ stats }: { stats: Stats }) {
  const tables = reportTables(stats, false, 'screen');
  const [selected, select] = useState<ModelView>('distribution');
  const views = (Object.keys(modelViews) as ModelView[]).filter(key => {
    if (key === 'versions') return stats.versions.some(v => v.modelVersion || v.methodVersion);
    if (key === 'distribution') return stats.models.some(m => m.ratings);
    return tables[key].rows.length > 0;
  });
  const view = views.includes(selected) ? selected : views[0];
  if (!view) return null;
  return <section className="pp-stat-panel">
    <header>
      <h2>{tables[view].name}</h2>
      <span className="pp-stat-picker">
        <select aria-label="모델 분석 기준" value={view} onChange={e => select(e.target.value as ModelView)}>
          {views.map(key => <option key={key} value={key}>{modelViews[key]}</option>)}
        </select>
        <span className="pp-chevron" aria-hidden="true" />
      </span>
    </header>
    <Grid key={view} table={tables[view]} />
  </section>;
}

function Details({ stats, all, active, batch, filter, openModels }: {
  stats: Stats; all: boolean; active: Section; batch: ReturnType<typeof useNoticeBatch>; filter: string; openModels: OpenModels;
}) {
  if (active === 'notices') {
    const notices = stats.noticeStats;
    return <section className="pp-stat-panel pp-stat-notices">
      <header>
        <h2>통지서 활용 판정 점검</h2>
        {notices.total.delivered > 0 && <NoticeBatchButton stats={notices} batch={batch} />}
      </header>
      <p>납품 의뢰 {notices.total.delivered.toLocaleString('ko-KR')}건 중 심사이력을 확인한 의뢰는 {notices.total.checked.toLocaleString('ko-KR')}건입니다.
        의뢰 후 첫 통지를 기준으로 판정하며, 등급별 건수를 선택하면 근거를 확인할 수 있습니다.</p>
      {notices.total.delivered > 0 && <div className="pp-stat-history"><NoticeBatch stats={notices} batch={batch} /></div>}
      <NoticeTable key={filter} stats={notices} table={reportTables(stats, all, 'screen').notices} filter={filter} />
    </section>;
  }
  const { evaluation, usage } = detailTables(stats, all, active);
  return <>
    <section className="pp-stat-panel">
      <header><h2>{evaluation.name}</h2></header>
      {active === 'cpc' && <p>한 출원에 여러 CPC가 있으면 앞 네 자리가 다른 분류마다 한 번씩 집계합니다. 전체 건수는 중복을 제외합니다.</p>}
      <Grid key={active} table={evaluation} openModels={openModels} />
      <p>출원번호별로 배정된 모든 AI의 납품과 평가가 끝나야 각각 완료로 집계합니다. 납품률은 의뢰 건수, 평가율은 납품 완료 건수 기준입니다.
        인용률은 인용 여부가 확정된 문헌 기준이며 품질점수는 평가 문헌의 평균입니다.</p>
    </section>
    <section className="pp-stat-panel">
      <header><h2>{usage.name}</h2></header>
      <Grid key={active} table={usage} openModels={openModels} />
      <p>활용률은 전부활용·일부활용·미활용으로 판정된 건의 합계를 기준으로 계산합니다. 착수에는 미판정이, 주인용발명에는 신규성 부정이 포함됩니다.</p>
    </section>
    {active === 'model' && <ModelAnalysis stats={stats} />}
  </>;
}

type FilterOptions = {
  months: string[]; divisions: string[]; examiners?: string[]; models: string[]; cpcs: string[];
};

type VersionPair = { modelVersion: string; promptVersion: string };
const initialFilters = (demo: boolean, allBureaus: boolean) => ({
  all: allBureaus ? '1' : '', month: demo ? '' : currentOperationMonth(), division: '', examiner: '', model: '', modelVersion: '', promptVersion: '', cpc: '',
});
type Filters = ReturnType<typeof initialFilters>;

function statsQuery(filters: Partial<Filters> & { drillBureau?: string; cpc4?: string }, combined: boolean) {
  const params = new URLSearchParams();
  if (combined) params.set('includeDemo', '1');
  for (const [name, value] of Object.entries(filters)) if (value) params.set(name, value);
  if (filters.cpc) params.set('cpcExact', '1');
  return params.toString();
}

function monthText(month: string) {
  return month.slice(0, 4) + '년 ' + Number(month.slice(5)) + '월';
}

export function Statistics({ actor, detailed }: { actor: Actor; detailed: boolean }) {
  const { bureau, bureaus, busy, revision, refresh, run, dataPrefix, scope: selection } = usePortal();
  const combined = selection === 'combined';
  const admin = actor.role === 'admin';
  const chooseBureau = bureaus.length > 1 && !dataPrefix;
  const defaults = () => initialFilters(!!dataPrefix, admin && chooseBureau);
  const [filters, setFilters] = useState(defaults);
  const [view, setView] = useState<Section | { group: ModelGroup; parent: Filters }>('model');
  const active = typeof view === 'string' ? view : 'model';
  const detail = detailed && typeof view !== 'string' ? view : undefined;
  const group = detail?.group;
  const returnButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (group) {
      returnButton.current?.focus({ preventScroll: true });
      returnButton.current?.scrollIntoView({ block: 'start' });
    }
  }, [group]);
  const management = useRef<HTMLElement>(null);
  const [chart, setChart] = useState<ChartView>({ group: 'model', graph: false });
  const [drill, setDrill] = useState<{ bureau: string; parent: Filters }>();
  const drillBureau = admin && group?.kind === 'division' ? group.bureau : drill?.bureau;
  const top = useRef<HTMLDivElement>(null);
  const { all, month, model, modelVersion, examiner, cpc } = filters;
  const division = group?.kind === 'division' ? group.division : filters.division;
  const cpc4 = group?.kind === 'cpc' ? group.cpc4 : undefined;
  const scopeFilters = { all, month, division, drillBureau, cpc4 };
  const filter = statsQuery({ ...filters, ...scopeFilters }, combined);
  const batch = useNoticeBatch(filter);
  const choices = statsQuery(scopeFilters, combined);
  const options = useData<FilterOptions>(bureau, dataPrefix + '/stats/monthly?detail=filters' + (choices && '&' + choices), revision);
  const lists = options.data;
  const versionQuery = statsQuery({ ...scopeFilters, model, examiner, cpc }, combined);
  const versions = useData<{ items: VersionPair[] }>(bureau, model
    ? dataPrefix + '/stats/monthly?detail=versions&' + versionQuery : '', revision);
  const pairs = versions.data?.items ?? [];
  const modelVersions = [...new Set(pairs.map(p => p.modelVersion).filter(Boolean))];
  const promptVersions = [...new Set(pairs.filter(p => !modelVersion || p.modelVersion === modelVersion)
    .map(p => p.promptVersion).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));
  const { data, error } = useData<Stats>(bureau, dataPrefix + '/stats/monthly' + (filter && '?' + filter), revision);
  const label = dataPrefix ? '데모' : combined ? '데모 포함' : '';
  const scope = [drillBureau ? bureauLabel(drillBureau) : !dataPrefix && (all ? '전체 심사국' : bureau), !drillBureau && label, month || '전체 기간', division, cpc4 && 'CPC ' + cpc4, examiner,
    modelText(model), modelVersion && '모델 ' + modelVersion, filters.promptVersion && '프롬프트 ' + filters.promptVersion, cpc].filter(Boolean).join(' · ');
  const months = Array.from(new Set([currentOperationMonth(), ...(lists?.months ?? [])])).sort().reverse();
  const index = months.indexOf(month);
  const earlier = index >= 0 ? months[index + 1] : undefined;
  const later = index > 0 ? months[index - 1] : undefined;
  const showBureau = chooseBureau && !drill && group?.kind !== 'division';
  const showAll = !!all && !drillBureau;
  function selectSection(next: Section) {
    if (detail) setFilters(detail.parent);
    setView(next);
  }
  function openBureau(name: string) {
    setDrill({ bureau: name, parent: filters });
    setView('division');
    setChart({ ...chart, group: 'division' });
    top.current?.scrollIntoView({ block: 'start' });
  }
  function backToBureaus() {
    if (!drill) return;
    if (typeof view !== 'string') setView(view.group.kind);
    setFilters(drill.parent);
    setDrill(undefined);
    setChart({ ...chart, group: 'bureau' });
  }
  function reset() {
    backToBureaus();
    if (typeof view !== 'string') setView(view.group.kind);
    setFilters(defaults());
  }

  function change(name: keyof Filters, value: string) {
    if (!detailed && typeof view !== 'string') setView(view.group.kind);
    if (name === 'all' || name === 'month' || name === 'division') {
      setFilters({ ...filters, division: '', examiner: '', model: '', modelVersion: '', promptVersion: '', cpc: '', [name]: value });
    } else if (name === 'model' || name === 'examiner' || name === 'cpc') {
      setFilters({ ...filters, modelVersion: '', promptVersion: '', [name]: value });
    } else if (name === 'modelVersion') {
      setFilters({ ...filters, modelVersion: value, promptVersion: '' });
    } else setFilters({ ...filters, [name]: value });
  }

  function picker(name: keyof Filters, label: string, values: string[] = [], format = (value: string) => value) {
    const selected = name === 'division' ? division : filters[name];
    const pinned = name === 'division' && group?.kind === 'division';
    const noVersions = (name === 'modelVersion' || name === 'promptVersion') && !values.length;
    return <label>{label}
      <span className="pp-stat-picker">
        <select name={name} value={selected} disabled={busy || pinned || noVersions || (!lists && name !== 'month')}
          onChange={e => change(name, e.target.value)}>
          <option value="">{name === 'month' ? '전체 기간' : noVersions ? versions.data ? '버전 없음' : '조회 중' : '전체'}</option>
          {selected && !values.includes(selected) && <option value={selected}>{format(selected)}</option>}
          {values.map(value => <option key={value} value={value}>{format(value)}</option>)}
        </select>
        <span aria-hidden="true" className="pp-chevron" />
      </span>
    </label>;
  }

  return <div className="pp-stat" ref={top}>
    <Heading title={detailed ? '상세 통계' : '운영 현황'}>
      <div className="pp-row pp-stat-actions">
        {!detailed && !dataPrefix && <button type="button" className="pp-small" onClick={() => {
          management.current?.focus();
          management.current?.scrollIntoView({ block: 'start' });
        }}>의뢰·공지 관리<span className="pp-chevron" aria-hidden="true" /></button>}
        <button type="button" className="pp-small" disabled={busy} onClick={refresh}>
          <AppIcon name="refresh" size={18} />새로고침
        </button>
        {admin && <span className="pp-stat-picker"><ScopePicker /><span aria-hidden="true" className="pp-chevron" /></span>}
        <button className="pp-small" aria-label="조회 결과 인쇄" disabled={!data?.jobs || busy} onClick={() => window.print()}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6zM16 11h2"/>
          </svg>인쇄
        </button>
        <button className="pp-primary pp-small" aria-label="조회 결과 엑셀 저장" disabled={!data?.jobs || busy}
          onClick={() => data && run(() => download(data, scope, showAll))}>
          <AppIcon name="document-download" size={18} />엑셀 저장
        </button>
      </div>
    </Heading>
    <strong className="pp-stat-print">{scope}</strong>
    {drill && <div className="pp-stat-drill">
      <button type="button" className="pp-small" disabled={busy} onClick={backToBureaus}>
        <AppIcon name="arrow-left" size={17} />심사국별 통계로 돌아가기
      </button>
      <strong>{bureauLabel(drill.bureau)} · {detailed ? '상세 통계' : chart.group === 'division' ? '심사과별 통계' : 'AI 종류별 통계'}</strong>
    </div>}
    <div className="pp-stat-filters" role="group" aria-label="통계 조회 조건" data-wide={showBureau && admin}>
      <div className="pp-stat-period">
        {picker('month', '의뢰월', months, monthText)}
        {months.length > 1 && <>
          <button type="button" aria-label="이전 의뢰월" title={earlier && monthText(earlier)} disabled={busy || !earlier}
            onClick={() => earlier && change('month', earlier)}><AppIcon name="arrow-left" size={17} /></button>
          <button type="button" aria-label="다음 의뢰월" title={later && monthText(later)} disabled={busy || !later}
            onClick={() => later && change('month', later)}><AppIcon name="arrow-right" size={17} /></button>
        </>}
      </div>
      {showBureau && <label>심사국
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
    {detailed && <div className="pp-stat-panel pp-stat-detail">
      <header>
        <div className="pp-stat-tabs" role="group" aria-label="상세 통계 기준">
          {(Object.keys(sections) as Section[]).map(key => <button key={key} type="button" disabled={batch.busy}
            aria-pressed={active === key} onClick={() => selectSection(key)}>{sections[key]}</button>)}
        </div>
      </header>
    </div>}
    {group && <div className="pp-stat-drill">
      <button ref={returnButton} type="button" className="pp-small" disabled={busy} onClick={() => selectSection(group.kind)}>
        <AppIcon name="arrow-left" size={17} />{sections[group.kind]} 통계로 돌아가기
      </button>
      <strong>{group.kind === 'division' ? bureauLabel(group.bureau) + ' · ' + group.division : 'CPC ' + group.cpc4} · AI 모델별 통계</strong>
    </div>}
    {(error || options.error || versions.error) ? <div role="alert" className="pp-hint pp-alert">{problem(error || options.error || versions.error)} <button onClick={refresh}>다시 시도</button></div>
      : !data ? <div role="status" className="pp-stat-loading"><span className="ui-sr-only">통계 집계 중</span></div>
      : !data.requests ? <>{!detailed && <Overview stats={data} />}<div className="pp-stat-panel"><Empty>조건에 맞는 의뢰가 없습니다.
        {month ? <button type="button" className="pp-small" onClick={() => change('month', '')}>전체 기간 보기</button>
          : (division || examiner || model || cpc) && <button type="button" className="pp-small" onClick={reset}>초기화</button>}
      </Empty></div></>
      : detailed ? <Details stats={data} all={showAll} active={active} filter={filter} batch={batch}
          openModels={group => setView({ group, parent: filters })} />
      : <>
        <Overview stats={data} />
        <Charts stats={data} all={showAll} busy={busy} controls={{ view: chart, changeView: setChart, openBureau }} />
      </>}
    {!detailed && !dataPrefix && <section className="pp-operation" ref={management} tabIndex={-1} aria-label="의뢰 접수와 공지 관리">
      <OperationControls key={bureau} actor={actor} />
    </section>}
  </div>;
}
