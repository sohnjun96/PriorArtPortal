import { useEffect, useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { createWorkbookBlob, type ExportSheet } from '@/app/lib/export-workbook';
import { chooseSaveFile, writeChosenFile } from '@/app/lib/save-file';
import { Empty, Heading, modelText, problem, timeText, useData, usePortal } from './common';
import { initialFilters, StatisticsFilters, statsQuery, type Filters } from './statistics-filters';
import { breakdownLabels, bureauLabel, cpcChartGroups, cpcLinePath, cpcMetrics, detailTables, exportTables, percent, rateParts, reportTables, sortRows, tableRows, type ModelGroup, type Row, type Sort, type Stats, type Table } from './statistics-report';
import { OperationControls } from './intake';
import type { Actor } from './types';
import { NoticeBatch, NoticeBatchButton, useNoticeBatch } from './notice-batch';
import { NoticeTable } from './notice-table';
import { Charts, Overview, StatValue, type ChartView } from './statistics-charts';

type OpenModels = (group: ModelGroup) => void;

function Grid({ table, openModels }: { table: Table; openModels?: OpenModels }) {
  const [sort, setSort] = useState<Sort>();
  const { busy } = usePortal();
  if (!table.rows.length) return <Empty>집계 자료가 없습니다.</Empty>;
  const styles = table.columns.map(name =>
    [breakdownLabels.cpc, '심사과', '심사관 ID', 'AI 모델', '비교 모델', '모델 버전', '프롬프트 버전', '상태'].includes(name) ? 'pp-stat-label'
      : ['평가율', '납품률', '인용률', '인용 의뢰 비율', '확정분 인용률', '완료율'].includes(name) ? 'pp-stat-rate' : undefined);
  function renderRow(row: Row, index: number) {
    const group = table.modelGroups?.get(row);
    const open = group && openModels ? () => openModels(group) : undefined;
    return <tr key={index} className={open ? 'pp-stat-group' : undefined} onClick={busy ? undefined : open}>
      <th scope="row">{open ? <button type="button" disabled={busy} aria-label={row[0] + ' AI 모델별 통계 보기'}>
        {row[0]}<AppIcon name="arrow-right" size={16} />
      </button> : row[0]}</th>
      {row.slice(1).map((value,i) => {
        const parts = rateParts(value);
        return <td key={i} className={value === '—' ? 'pp-stat-none' : styles[i+1]}>
          {parts ? <StatValue {...parts} /> : value}
        </td>;
      })}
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
          <AppIcon name={sort?.index !== i ? 'sort-v' : sort.direction === 'ascending' ? 'arrow-up' : 'arrow-down'} size={16} />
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
    ['CPC 집계 기준', '출원별로 서로 다른 CPC 서브클래스에 한 번씩 포함하고 전체 건수에서 중복 제외'],
    ['활용률 기준', '전부활용·일부활용·미활용으로 판정된 건의 합계'],
  ] }];
  for (const table of exportTables(s, all)) if (table.rows.length) sheets.push({ name: table.name, rows: tableRows(table) });
  await writeChosenFile(destination, await createWorkbookBlob(sheets));
}

const sections = { model: 'AI 모델별', division: '심사과별', cpc: breakdownLabels.cpc, notices: '통지서 점검' };
type Section = keyof typeof sections;
const modelViews = {
  performance: '인용 성과', versions: '프롬프트 버전별', paired: '동일 의뢰 비교',
  ranks: '문헌 순위별', models: 'AI 작업 현황',
};
type ModelView = keyof typeof modelViews;

function ModelAnalysis({ stats }: { stats: Stats }) {
  const tables = reportTables(stats, false, 'screen');
  const [selected, select] = useState<ModelView>('performance');
  const views = (Object.keys(modelViews) as ModelView[]).filter(key => {
    if (key === 'versions') return stats.versions.some(v => v.modelVersion || v.methodVersion);
    return tables[key].rows.length > 0;
  });
  const view = views.includes(selected) ? selected : views[0];
  if (!view) return null;
  return <details className="pp-stat-panel pp-stat-analysis">
    <summary>모델 추가 분석<AppIcon name="arrow-down2" size={17} /></summary>
    <header>
      <h2>{tables[view].name}</h2>
      <span className="pp-stat-picker">
        <select aria-label="모델 분석 기준" value={view} onChange={e => select(e.target.value as ModelView)}>
          {views.map(key => <option key={key} value={key}>{modelViews[key]}</option>)}
        </select>
        <AppIcon name="arrow-down2" size={17} />
      </span>
    </header>
    <Grid key={view} table={tables[view]} />
  </details>;
}

type CpcGroups = ReturnType<typeof cpcChartGroups>;
const cpcTicks = [0, 1, 2, 3, 4, 5];

function CpcPlot({ groups, openModels }: { groups: CpcGroups; openModels: OpenModels }) {
  const { busy } = usePortal();
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const scroll = viewport.current;
    if (!scroll || !scroll.clientWidth) return;
    // Fit whole subclasses between the two axes, with space for a 100.0% label.
    const observer = new ResizeObserver(([entry]) => {
      const visible = Math.max(1, Math.floor(entry.contentRect.width / 78));
      scroll.style.setProperty('--cpc-slot', 100 / visible + '%');
    });
    observer.observe(scroll);
    return () => observer.disconnect();
  }, []);

  function axis(percent: boolean) {
    return <div className="pp-cpc-axis" aria-hidden="true">
      {cpcTicks.map(tick => <span key={tick} style={{ bottom: tick * 20 + '%' }}>
        {percent ? tick * 20 + '%' : tick + '점'}
      </span>)}
    </div>;
  }
  return <div className="pp-cpc-plot">
    {axis(false)}
    <div ref={viewport} className="pp-cpc-scroll">
      <div className="pp-cpc-series" style={{ minWidth: 'calc(' + groups.length + ' * var(--cpc-slot, 78px))' }}>
        {cpcTicks.map(tick => <span key={tick} className="pp-cpc-guide" style={{ bottom: tick * 20 + '%' }} />)}
        <svg viewBox={'0 0 ' + groups.length + ' 1'} preserveAspectRatio="none" aria-hidden="true">
          {(['citation', 'usage'] as const).map(key =>
            <path key={key} data-metric={key} d={cpcLinePath(groups, key)} vectorEffect="non-scaling-stroke" />)}
        </svg>
        {groups.map(({ cpc4, points }) => {
          const score = points.find(p => p.key === 'score');
          const rates = points.filter(p => p.key !== 'score').sort((a, b) => b.fraction - a.fraction);
          return <button key={cpc4} type="button" disabled={busy} onClick={() => openModels({ kind: 'cpc', cpc4 })}
            aria-label={[cpc4, ...points.map(p => p.title + ' ' + p.value), 'AI 모델별 통계 보기'].join(', ')}>
            {score && <span className="pp-cpc-column" style={{ height: score.fraction * 100 + '%' }} />}
            {rates.map(({ key, fraction, value }, i) =>
              <span key={key} data-metric={key} className="pp-cpc-point" style={{ bottom: fraction * 100 + '%' }}>
                <strong data-below={i === 1 && rates[0].fraction - fraction < 0.16} data-low={fraction < 0.12}>{value}</strong>
              </span>)}
            <span className="pp-cpc-code">{cpc4}</span>
            {score && <strong className="pp-cpc-score">{score.value}</strong>}
          </button>;
        })}
      </div>
    </div>
    {axis(true)}
  </div>;
}

function CpcDetails({ stats, openModels }: { stats: Stats; openModels: OpenModels }) {
  const metrics = cpcMetrics(stats).filter(metric => metric.points.length);
  if (!metrics.length) return <Empty>표시할 CPC 서브클래스 통계가 없습니다.</Empty>;
  const groups = cpcChartGroups(metrics);
  return <>
    <section className="pp-stat-panel pp-cpc-chart" aria-label="CPC 서브클래스별 비교 그래프">
      <header>
        <h2>CPC 서브클래스별 비교</h2>
        <div className="pp-dist-legend">
          {metrics.map(({ key, title, basis }) =>
            <span key={key} data-metric={key} title={basis}>
              {title}{key === 'score' ? ' (5점 만점)' : key === 'usage' ? ' (전부 + 일부)' : ''}
            </span>)}
        </div>
      </header>
      <CpcPlot groups={groups} openModels={openModels} />
      {groups.length > 10 && <div className="pp-cpc-print">
        {Array.from({ length: Math.ceil(groups.length / 10) }, (_, i) =>
          <CpcPlot key={i} groups={groups.slice(i * 10, i * 10 + 10)} openModels={openModels} />)}
      </div>}
    </section>
    {metrics.map(({ key, title, table }) =>
      <section key={key} className="pp-stat-panel pp-cpc-table">
        <header><h2>{title}</h2></header>
        <Grid table={table} openModels={openModels} />
      </section>)}
  </>;
}

function Details({ stats, all, active, batch, filter, openModels }: {
  stats: Stats; all: boolean; active: Section; batch: ReturnType<typeof useNoticeBatch>; filter: string; openModels: OpenModels;
}) {
  if (active === 'notices') {
    const notices = stats.noticeStats;
    return <section className="pp-stat-panel pp-stat-notices">
      <header>
        <h2>심사이력 확인 <small>{notices.total.checked.toLocaleString('ko-KR')} / {notices.total.delivered.toLocaleString('ko-KR')}건</small></h2>
        {notices.total.delivered > 0 && <NoticeBatchButton stats={notices} batch={batch} />}
      </header>
      {notices.total.delivered > 0 && <div className="pp-stat-history"><NoticeBatch stats={notices} batch={batch} /></div>}
      <NoticeTable key={filter} stats={notices} table={reportTables(stats, all, 'screen').notices} filter={filter} />
    </section>;
  }
  if (active === 'cpc') return <CpcDetails stats={stats} openModels={openModels} />;
  const { evaluation, distribution, usage } = detailTables(stats, all, active);
  return <>
    <section className="pp-stat-panel">
      <header><h2>의뢰 현황</h2></header>
      <Grid key={active} table={evaluation} openModels={openModels} />
    </section>
    <section className="pp-stat-panel">
      <header><h2>문헌 점수 분포</h2></header>
      <Grid key={active} table={distribution} openModels={openModels} />
    </section>
    <section className="pp-stat-panel">
      <header><h2>통지서 활용</h2></header>
      <Grid key={active} table={usage} openModels={openModels} />
    </section>
    {active === 'model' && <ModelAnalysis stats={stats} />}
  </>;
}

export function Statistics({ actor, detailed }: { actor: Actor; detailed: boolean }) {
  const { bureau, bureaus, busy, revision, refresh, run } = usePortal();
  const admin = actor.role === 'admin';
  const defaults = () => initialFilters(admin && bureaus.length > 1);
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
  const [chart, setChart] = useState<ChartView>({ group: 'model', graph: false });
  const [drill, setDrill] = useState<{ bureau: string; parent: Filters }>();
  const drillBureau = admin && group?.kind === 'division' ? group.bureau : drill?.bureau;
  const top = useRef<HTMLDivElement>(null);
  const { all, month, model, modelVersion, examiner, cpc } = filters;
  const pinnedDivision = group?.kind === 'division' ? group.division : undefined;
  const division = pinnedDivision ?? filters.division;
  const cpc4 = group?.kind === 'cpc' ? group.cpc4 : undefined;
  const filter = statsQuery({ ...filters, division, drillBureau, cpc4 }, admin);
  const batch = useNoticeBatch(filter);
  const { data, error } = useData<Stats>(bureau, '/stats/monthly' + (filter && '?' + filter), revision);
  const scope = [drillBureau ? bureauLabel(drillBureau) : all ? '전체 심사국' : bureau, !drillBureau && admin && '데모 포함', month || '전체 기간', division, cpc4 && 'CPC ' + cpc4, examiner,
    modelText(model), modelVersion && '모델 ' + modelVersion, filters.promptVersion && '프롬프트 ' + filters.promptVersion, cpc].filter(Boolean).join(' · ');
  const showAll = !!all && !drillBureau;
  const target = drillBureau ?? bureau;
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

  function change(next: Filters) {
    if (!detailed && typeof view !== 'string') setView(view.group.kind);
    setFilters(next);
  }

  return <div className="pp-stat" ref={top}>
    <Heading title={detailed ? '상세 통계' : '운영 현황'}>
      <div className="pp-row pp-stat-actions">
        <button type="button" className="pp-small" aria-label="새로고침" title="새로고침" disabled={busy} onClick={refresh}>
          <AppIcon name="refresh" />
        </button>
        <button className="pp-small" aria-label="조회 결과 인쇄" title="인쇄" disabled={!data?.jobs || busy} onClick={() => window.print()}>
          <AppIcon name="printer" />
        </button>
        <button className="pp-primary pp-small" aria-label="조회 결과 엑셀 저장" disabled={!data?.jobs || busy}
          onClick={() => data && run(() => download(data, scope, showAll))}>
          <AppIcon name="download3" size={19} />엑셀 저장
        </button>
      </div>
    </Heading>
    <strong className="pp-stat-print">{scope}{detailed && ' · ' + sections[active]}</strong>
    {drill && <div className="pp-stat-drill">
      <button type="button" className="pp-small" disabled={busy} onClick={backToBureaus} aria-label="심사국별 통계로 돌아가기">
        <AppIcon name="arrow-left" size={17} />심사국별 통계
      </button>
      <strong>{bureauLabel(drill.bureau)}</strong>
    </div>}
    <StatisticsFilters admin={admin} filters={filters} setFilters={change} reset={reset}
      drillBureau={drillBureau} pinnedDivision={pinnedDivision} cpc4={cpc4} />
    {!detailed && <section className="pp-stat-panel pp-stat-overview" aria-label="운영 요약">
      <Overview stats={data} />
      {bureaus.includes(target) && <OperationControls key={showAll ? 'all' : target} bureau={target} all={showAll} />}
    </section>}
    {detailed && <div className="pp-stat-panel pp-stat-detail">
      <header>
        <div className="pp-stat-tabs" role="group" aria-label="상세 통계 기준">
          {(Object.keys(sections) as Section[]).map(key => <button key={key} type="button" disabled={batch.busy}
            aria-pressed={active === key} onClick={() => selectSection(key)}>{sections[key]}</button>)}
        </div>
      </header>
    </div>}
    {group && <div className="pp-stat-drill">
      <button ref={returnButton} type="button" className="pp-small" disabled={busy} onClick={() => selectSection(group.kind)}
        aria-label={sections[group.kind] + ' 통계로 돌아가기'}>
        <AppIcon name="arrow-left" size={17} />{sections[group.kind]}
      </button>
      <strong>{group.kind === 'division' ? (drill ? group.division : bureauLabel(group.bureau) + ' · ' + group.division) : 'CPC ' + group.cpc4}</strong>
    </div>}
    {error ? <div role="alert" className="pp-hint pp-alert">{problem(error)} <button onClick={refresh}>다시 시도</button></div>
      : !data ? <div role="status" className="pp-stat-loading"><span className="ui-sr-only">통계 집계 중</span></div>
      : !data.requests ? <div className="pp-stat-panel"><Empty>조건에 맞는 의뢰가 없습니다.
        {month ? <button type="button" className="pp-small" onClick={() => change({ ...defaults(), all, month: '' })}>전체 기간 보기</button>
          : (division || examiner || model || cpc) && <button type="button" className="pp-small" onClick={reset}>초기화</button>}
      </Empty></div>
      : detailed ? <Details stats={data} all={showAll} active={active} filter={filter} batch={batch}
          openModels={group => setView({ group, parent: filters })} />
      : <Charts stats={data} all={showAll} filter={filter} busy={busy} controls={{ view: chart, changeView: setChart, openBureau }} />}
  </div>;
}
