import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTable } from '@tanstack/react-table';
import AppIcon from '@/app/components/app-icon';
import { createWorkbookBlob, type ExportSheet } from '@/app/lib/export-workbook';
import { chooseSaveFile, writeChosenFile } from '@/app/lib/save-file';
import { Empty, Heading, modelText, problem, timeText, useData, usePortal } from './common';
import { initialFilters, StatisticsFilters, statsQuery, type Filters } from './statistics-filters';
import { breakdownLabels, breakdowns, bureauLabel, countText, deliveryTable, durationText, perExaminer, cpcChartGroups, cpcMetrics, detailTables, exportTables, gridOptions, noticeCount, noticeLabels,
  percent, performanceScope, rateParts, reportTables, tableRows, usageTitle, type ModelGroup, type OpenReport, type OpenUsage,
  type ReportSelection, type Row, type Stats, type Table } from './statistics-report';
import { OperationControls } from './intake';
import type { Actor, Go, ReportView, View } from './types';
import { NoticeBatch, NoticeBatchButton, useNoticeBatch } from './notice-batch';
import { NoticeTable } from './notice-table';
import { UsagePage } from './usage-page';
import { QualityPage } from './quality-page';
import { chartSections, Charts, Overview, StatValue, type ChartView } from './statistics-charts';

type OpenModels = (group: ModelGroup) => void;
type OpenGroup = (bureau: string, division?: string) => void;

function Grid({ table, openModels, openUsage, openGroup }: {
  table: Table; openModels?: OpenModels; openUsage?: OpenUsage; openGroup?: OpenGroup;
}) {
  const options = useMemo(() => gridOptions(table), [table]);
  const grid = useTable(options);
  const { busy } = usePortal();
  const { rows } = grid.getRowModel();
  if (!rows.length) return <Empty>집계 자료가 없습니다.</Empty>;
  const styles = table.columns.map(name =>
    [breakdownLabels.cpc, '심사과', '심사관 ID', 'AI 모델', '비교 모델', '모델 버전', '프롬프트 버전', '상태'].includes(name) ? 'pp-stat-label'
      : ['평가율', '납품률', '인용률', '인용 의뢰 비율', '확정분 인용률', '완료율'].includes(name) ? 'pp-stat-rate' : undefined);
  function renderRow(row: Row, id: string) {
    const group = table.modelGroups?.get(row);
    const drill = table.drillRows?.get(row);
    const open = drill && openGroup ? () => openGroup(drill.bureau, drill.division)
      : group && openModels ? () => openModels(group) : undefined;
    const subject = table.usage?.subjects.get(row);
    return <tr key={id} className={open ? 'pp-stat-group' : undefined} data-drill-row={open && !subject}
      onClick={busy || subject ? undefined : open}>
      <th scope="row">{open ? <button type="button" disabled={busy} data-bureau={drill?.bureau} data-division={drill?.division}
        aria-label={row[0] + (drill && !drill.division ? ' 심사과별 통계 보기' : ' AI 모델별 통계 보기')}
        onClick={subject ? open : undefined}>
        {row[0]}<AppIcon name="arrow-right" size={16} />
      </button> : row[0]}</th>
      {row.slice(1).map((value,i) => {
        const parts = rateParts(value);
        const content = parts ? <StatValue {...parts} /> : value;
        const reason = table.usage?.reasons[i];
        const count = subject && reason && noticeCount(subject.notice, reason);
        return <td key={i} className={value === '—' ? 'pp-stat-none' : styles[i+1]}>
          {subject && reason && count && openUsage
            ? <button type="button" className="pp-usage-link" disabled={busy}
                aria-label={[row[0], noticeLabels[reason], parts ? value : count + '건', '상세 보기'].join(' ')}
                onClick={() => openUsage({ row: subject, reason })}>{content}</button>
            : content}
        </td>;
      })}
    </tr>;
  }
  return <div className="pp-table pp-stat-grid" role="region" aria-label={table.name} tabIndex={0}>
    <table>
      <thead>{grid.getHeaderGroups().map(group => <tr key={group.id}>
        {group.headers.map(({ column, id, index }) => {
          const sorted = column.getIsSorted();
          const title = table.columns[index];
          return <th key={id} className={styles[index]} scope="col"
            aria-sort={sorted ? sorted === 'asc' ? 'ascending' : 'descending' : undefined}>
            {rows.length > 1 ? <button type="button" onClick={column.getToggleSortingHandler()}>
              {title}<AppIcon name={!sorted ? 'sort-v' : sorted === 'asc' ? 'arrow-up' : 'arrow-down'} size={16} />
            </button> : title}
          </th>;
        })}
      </tr>)}</thead>
      <tbody>{rows.map(row => renderRow(row.original, row.id))}</tbody>
      {table.total && rows.length > 1 && <tfoot>{renderRow(table.total, 'total')}</tfoot>}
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
    ['납품 대기', s.applications - s.deliveredApplications], ['납품률', percent(s.deliveredApplications, s.applications)],
    ['예상 납품 기간', durationText(s.delivery.expectedHours)], ['평균 납품 기간', durationText(s.delivery.averageHours)],
    ['기간 집계 건수', s.delivery.timed], ['심사관 1인당 의뢰', perExaminer(s)],
    ['기간 기준', '최초 의뢰부터 모든 AI의 첫 납품까지 · 예상은 최근 완납 최대 30건의 중앙값'],
    ['일별 집계', '선택한 의뢰의 최초 의뢰일과 납품 완료일 기준 · 한국 시간 · 실적이 있는 날만 수록'],
    ['CPC 집계 기준', '출원별로 서로 다른 CPC 서브클래스에 한 번씩 포함하고 전체 건수에서 중복 제외'],
    ['활용률 기준', '전부활용·일부활용·미활용으로 판정된 건의 합계'],
  ] }];
  for (const table of exportTables(s, all)) if (table.rows.length) sheets.push({ name: table.name, rows: tableRows(table) });
  await writeChosenFile(destination, await createWorkbookBlob(sheets));
}

const sections = { model: 'AI 모델별', division: '심사과별', cpc: breakdownLabels.cpc, notices: usageTitle };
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

const DeliveryWeek = lazy(() => import('./delivery-week'));

function Weekly({ stats }: { stats: Stats }) {
  return <Suspense fallback={<div className="pp-stat-loading" role="status">주간 그래프 불러오는 중</div>}>
    <DeliveryWeek daily={stats.delivery.daily} month={stats.month} asOf={stats.asOf} />
  </Suspense>;
}

function DeliveryOverview({ stats, all, only, openGroup }: {
  stats: Stats; all: boolean; only?: 'division' | 'model'; openGroup: OpenGroup;
}) {
  const { delivery, applications, deliveredApplications } = stats;
  const panels = useMemo(() => breakdowns(stats, only).map(group => ({
    group, table: deliveryTable(stats, all, group, 'overview', only === 'model' ? 'AI 모델' : undefined),
  })), [stats, all, only]);
  const durationSample = delivery.timed ? countText(delivery.timed) + ' 기준' : '집계 자료 없음';
  return <>
    <dl className="pp-stat-panel pp-delivery-kpis" aria-label="납품 현황 요약">
      <div><dt>납품 대기</dt><dd>{countText(applications - deliveredApplications)}</dd>
        <dd>부분 납품·조사 중·실패 포함</dd></div>
      <div><dt>예상 납품 기간</dt><dd>{durationText(delivery.expectedHours)}</dd>
        <dd>{delivery.timed ? '최근 완납 ' + countText(Math.min(30, delivery.timed)) + ' 중앙값' : durationSample}</dd></div>
      <div><dt>평균 납품 기간</dt><dd>{durationText(delivery.averageHours)}</dd>
        <dd>{delivery.timed ? '의뢰부터 완납까지 · ' + countText(delivery.timed) : durationSample}</dd></div>
      <div><dt>심사관 1인당 의뢰</dt><dd>{perExaminer(stats)}</dd>
        <dd>의뢰한 심사관 {delivery.participants.toLocaleString('ko-KR')}명 기준</dd></div>
    </dl>
    {!!stats.requests && <>
      <Weekly stats={stats} />
      {panels.map(({ group, table }) => <section key={group} className="pp-stat-panel pp-delivery-panel">
        <header><h2>{table.columns[0]}별</h2></header>
        <Grid table={table} openGroup={openGroup} />
      </section>)}
    </>}
  </>;
}

function DeliveryDetails({ stats, table, openModels }: { stats: Stats; table: Table; openModels: OpenModels }) {
  const [weekly, setWeekly] = useState(false);
  return <>
    <section className="pp-stat-panel pp-delivery-panel">
      <header>
        <h2>납품 현황</h2>
        <button type="button" className="pp-small" aria-expanded={weekly} onClick={() => setWeekly(!weekly)}>
          주간 의뢰·납품 그래프<AppIcon name="arrow-down2" size={16} />
        </button>
      </header>
      <Grid table={table} openModels={openModels} />
      <p className="pp-delivery-basis">모든 AI의 첫 납품 완료 기준 · 예상은 최근 완납 최대 30건의 중앙값 · 1인당 의뢰는 의뢰한 심사관 기준</p>
    </section>
    {weekly && <Weekly stats={stats} />}
  </>;
}

const CpcChart = lazy(() => import('./cpc-chart'));

function CpcDetails({ stats, openModels, openUsage }: { stats: Stats; openModels: OpenModels; openUsage: OpenUsage }) {
  const metrics = useMemo(() => cpcMetrics(stats).filter(metric => metric.points.length), [stats]);
  const groups = useMemo(() => cpcChartGroups(metrics), [metrics]);
  return <>
    {!!metrics.length && <section className="pp-stat-panel pp-cpc-chart" aria-label="CPC 서브클래스별 비교 그래프">
      <header>
        <h2>CPC 서브클래스별 비교</h2>
        <div className="pp-dist-legend">
          {metrics.map(({ key, title, basis }) =>
            <span key={key} data-metric={key} title={basis}>
              {title}{key === 'score' ? ' (5점 만점)' : key === 'usage' ? ' (전부 + 일부)' : ''}
            </span>)}
        </div>
      </header>
      <Suspense fallback={<div role="status" className="pp-stat-loading">그래프 불러오는 중</div>}>
        <CpcChart groups={groups} openModels={openModels} />
      </Suspense>
    </section>}
    <DeliveryDetails stats={stats} table={deliveryTable(stats, false, 'cpc', 'detail')} openModels={openModels} />
    {metrics.map(({ key, title, table }) =>
      <section key={key} className="pp-stat-panel pp-cpc-table">
        <header><h2>{title}</h2></header>
        <Grid table={table} openModels={openModels} openUsage={openUsage} />
      </section>)}
  </>;
}

function Details({ stats, all, active, batch, openUsage, openModels }: {
  stats: Stats; all: boolean; active: Section; batch: ReturnType<typeof useNoticeBatch>; openUsage: OpenUsage; openModels: OpenModels;
}) {
  const notices = stats.noticeStats;
  const tables = active === 'model' || active === 'division' ? detailTables(stats, all, active) : undefined;
  return <>
    {active === 'notices' && <section className="pp-stat-panel pp-stat-notices">
      <header>
        <h2>심사이력 확인 <small>{notices.total.checked.toLocaleString('ko-KR')} / {notices.total.delivered.toLocaleString('ko-KR')}건</small></h2>
        {notices.total.delivered > 0 && <NoticeBatchButton stats={notices} batch={batch} />}
      </header>
      {notices.total.delivered > 0 && <div className="pp-stat-history"><NoticeBatch stats={notices} batch={batch} /></div>}
      <NoticeTable stats={notices} table={reportTables(stats, all, 'screen').notices} openUsage={openUsage} />
    </section>}
    {active === 'cpc' && <CpcDetails stats={stats} openModels={openModels} openUsage={openUsage} />}
    {tables && <DeliveryDetails key={active} stats={stats} table={tables.evaluation} openModels={openModels} />}
    {tables && <section className="pp-stat-panel">
      <header><h2>문헌 점수 분포</h2></header>
      <Grid key={active} table={tables.distribution} openModels={openModels} />
    </section>}
    {tables && <section className="pp-stat-panel">
      <header><h2>{usageTitle}</h2></header>
      <Grid key={active} table={tables.usage} openModels={openModels} openUsage={openUsage} />
    </section>}
    {active === 'model' && <ModelAnalysis stats={stats} />}
  </>;
}

function ReportPage({ selection, filter, stats, inspect, source, back }: {
  selection: ReportSelection; filter: string; stats?: Stats; inspect: boolean; source: string; back: () => void;
}) {
  const { busy } = usePortal();
  const backButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { backButton.current?.focus({ preventScroll: true }); }, []);
  const { params, caption } = performanceScope(selection.row, filter);
  const quality = 'metric' in selection;
  return <div className={'pp-stat pp-report-page ' + (quality ? 'pp-quality-page' : 'pp-usage-page')}>
    <div className="pp-stat-drill">
      <button type="button" className="pp-small" ref={backButton} disabled={busy} onClick={back}
        aria-label={source + (source === '운영 현황' ? '으로' : '로') + ' 돌아가기'}>
        <AppIcon name="arrow-left" size={17} />{source}
      </button>
    </div>
    <Heading title={quality ? chartSections.evaluation : usageTitle} info={caption} />
    {quality ? <QualityPage {...selection} filter={params.toString()} />
      : <UsagePage {...selection} filter={params.toString()} stats={stats} inspect={inspect} />}
  </div>;
}

export function Statistics({ actor, go, detailed, drill, reportView }: {
  actor: Actor; go: Go; detailed: boolean; drill?: Extract<View, { page: 'divisions' }>; reportView?: ReportView;
}) {
  const { bureau, bureaus, busy, revision, refresh, run } = usePortal();
  const admin = actor.role === 'admin';
  const defaults = () => initialFilters(admin && bureaus.length > 1);
  const [overview, setOverview] = useState<{ filters: Filters; chart: ChartView }>(() => ({
    filters: defaults(), chart: { section: 'delivery', graph: false },
  }));
  const [divisions, setDivisions] = useState(overview);
  const [models, setModels] = useState(overview);
  const { filters, chart } = drill?.division ? models : drill ? divisions : overview;
  const setDisplay = drill?.division ? setModels : drill ? setDivisions : setOverview;
  const setFilters = (filters: Filters) => setDisplay(current => ({ ...current, filters }));
  const setChart = (chart: ChartView) => setDisplay(current => ({ ...current, chart }));
  const [view, setView] = useState<Section | { group: ModelGroup; parent: Filters }>('model');
  const active = typeof view === 'string' ? view : 'model';
  const detail = detailed && typeof view !== 'string' ? view : undefined;
  const group = detail?.group;
  const returnButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (group || drill) returnButton.current?.focus({ preventScroll: true });
    if (group) returnButton.current?.scrollIntoView({ block: 'start' });
  }, [group, drill]);
  const organization = group?.kind === 'division' ? group : drill;
  const drillBureau = admin ? organization?.bureau : undefined;
  const top = useRef<HTMLDivElement>(null);
  const origin = useRef<{ button: Element | null; y: number; from: ReportView['from'] } | null>(null);
  const openReport: OpenReport = selection => {
    const from: ReportView['from'] = drill ?? { page: detailed ? 'stats' : 'admin' };
    origin.current = { button: document.activeElement, y: window.scrollY, from };
    go({ page: 'report', from, selection });
  };
  useLayoutEffect(() => {
    const saved = origin.current;
    if (reportView || !saved) return;
    origin.current = null;
    if (saved.from.page !== (drill?.page ?? (detailed ? 'stats' : 'admin'))) return;
    if (saved.button instanceof HTMLElement && top.current?.contains(saved.button)) {
      saved.button.focus({ preventScroll: true });
    }
    window.scrollTo({ top: saved.y, behavior: 'instant' });
  }, [reportView, drill, detailed]);
  const restoreRow = useRef<typeof drill>(undefined);
  const { all, month, model, modelVersion, examiner, cpc } = filters;
  const pinnedDivision = organization?.division;
  const division = pinnedDivision ?? filters.division;
  const cpc4 = group?.kind === 'cpc' ? group.cpc4 : undefined;
  const filter = statsQuery({ ...filters, division, drillBureau, cpc4 });
  const batch = useNoticeBatch(filter);
  const { data, error } = useData<Stats>(bureau, '/stats/monthly' + (filter && '?' + filter), revision);
  useEffect(() => {
    const row = restoreRow.current;
    if (!row || (!data && !error)) return;
    const selector = '[data-bureau="' + CSS.escape(row.bureau) + '"]' +
      (row.division ? '[data-division="' + CSS.escape(row.division) + '"]' : '');
    const button = top.current?.querySelector<HTMLButtonElement>(selector);
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: 'nearest' });
    restoreRow.current = undefined;
  }, [drill, data, error]);
  const scope = [drillBureau ? bureauLabel(drillBureau) : all ? '전체 심사국' : bureau, month || '전체 기간', division, cpc4 && 'CPC ' + cpc4, examiner,
    modelText(model), modelVersion && '모델 ' + modelVersion, filters.promptVersion && '프롬프트 ' + filters.promptVersion, cpc].filter(Boolean).join(' · ');
  const showAll = !!all && !drillBureau;
  const title = drill?.division ? drill.division + ' AI 모델별 통계'
    : drill ? bureauLabel(drill.bureau) + ' 심사과별 통계' : detailed ? '상세 통계' : '운영 현황';
  const parentTitle = drill?.division ? (admin ? '심사과별 통계' : '운영 현황') : '심사국별 통계';
  function selectSection(next: Section) {
    if (detail) setFilters(detail.parent);
    setView(next);
  }
  function openGroup(bureau: string, division?: string) {
    if (division) setModels({ filters, chart });
    else setDivisions(overview);
    go({ page: 'divisions', bureau, division });
  }
  function backToParent() {
    restoreRow.current = drill;
    go(admin && drill?.division ? { page: 'divisions', bureau: drill.bureau } : { page: 'admin' });
  }
  function reset() {
    if (drill) {
      setFilters({ ...defaults(), all });
      return;
    }
    if (typeof view !== 'string') setView(view.group.kind);
    setFilters(defaults());
  }

  function change(next: Filters) {
    if (!detailed && !drill && typeof view !== 'string') setView(view.group.kind);
    setFilters(next);
  }

  const only = drill?.division ? 'model' : drill && 'division';
  const empty = data && !data.requests ? <div className="pp-stat-panel"><Empty>조건에 맞는 의뢰가 없습니다.
    {month ? <button type="button" className="pp-small" onClick={() => change({ ...defaults(), all, month: '' })}>전체 기간 보기</button>
      : ((!drill?.division && division) || examiner || model || cpc) && <button type="button" className="pp-small" onClick={reset}>초기화</button>}
  </Empty></div> : null;
  // Keep the source mounted to preserve column sorting, graph settings and scroll positions.
  return <><div className={drill ? 'pp-stat pp-stat-divisions' : 'pp-stat'} ref={top} hidden={!!reportView}>
    {drill && <div className="pp-stat-drill">
      <button ref={returnButton} type="button" className="pp-small" disabled={busy} onClick={backToParent}
        aria-label={parentTitle + (parentTitle === '운영 현황' ? '으로' : '로') + ' 돌아가기'}>
        <AppIcon name="arrow-left" size={17} />{drill.division && admin && bureauLabel(drill.bureau) + ' '}{parentTitle}
      </button>
    </div>}
    <Heading title={title}>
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
    <strong className="pp-stat-print">{scope} · {detailed ? sections[active] : chartSections[chart.section]}</strong>
    <StatisticsFilters admin={admin} filters={filters} setFilters={change} reset={reset}
      drillBureau={drillBureau} pinnedDivision={pinnedDivision} cpc4={cpc4} resetGroup={!!group} />
    {!detailed && !drill && <section className="pp-stat-panel pp-stat-overview" aria-label="운영 요약">
      <Overview stats={data} />
      {bureaus.includes(bureau) && <OperationControls key={showAll ? 'all' : bureau} bureau={bureau} all={showAll} />}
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
      <strong>{group.kind === 'division' ? bureauLabel(group.bureau) + ' · ' + group.division : 'CPC ' + group.cpc4}</strong>
    </div>}
    {error ? <div role="alert" className="pp-hint pp-alert">{problem(error)} <button onClick={refresh}>다시 시도</button></div>
      : !data ? <div role="status" className="pp-stat-loading"><span className="ui-sr-only">통계 집계 중</span></div>
      : detailed ? empty ?? <Details stats={data} all={showAll} active={active} openUsage={openReport} batch={batch}
          openModels={group => setView({ group, parent: filters })} />
      : <Charts stats={data} all={showAll} busy={busy} only={only} empty={empty}
          delivery={<DeliveryOverview stats={data} all={showAll} only={only} openGroup={openGroup} />}
          controls={{ view: chart, changeView: setChart, openGroup, openReport }} />}
  </div>
    {reportView && <ReportPage selection={reportView.selection} filter={filter} stats={data} inspect={detailed}
      source={title} back={() => go(reportView.from)} />}
  </>;
}
