import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { createWorkbookBlob, type ExportSheet } from '@/app/lib/export-workbook';
import { chooseSaveFile, writeChosenFile } from '@/app/lib/save-file';
import { call, Empty, Heading, modelText, problem, timeText, useData, usePortal } from './common';
import { inProject, periodLabel } from '@/app/lib/portal/analysis-period';
import type { TrendData } from '@/app/lib/portal/trend-analysis';
import type { UsageAnalysisData } from '@/app/lib/portal/usage-analysis';
import { initialFilters, StatisticsFilters, statsQuery, type Filters } from './statistics-filters';
import { breakdowns, bureauLabel, countText, deliveryTable, durationText, perExaminer, exportTables,
  percent, performanceScope, performanceTable, reportTables, tableRows, usageTitle, type ModelGroup, type OpenReport,
  screenStats, type ReportSelection, type SectionStats, type Stats, type Table } from './statistics-report';
import { OperationControls } from './intake';
import type { Actor, Go, ReportView, View } from './types';
import { useNoticeBatch } from './notice-batch';
import { UsagePage } from './usage-page';
import { QualityPage } from './quality-page';
import { chartSections, Charts, Overview, type ChartView } from './statistics-charts';
import { Grid, type OpenGroup } from './statistics-grid';
import { DeliveryAnalysis, deliveryAnalysisTables, type DeliveryAnalysisData } from './delivery-analysis';
import { FieldAnalysis, fieldAnalysisTables, type FieldAnalysisData, type FieldView } from './field-analysis';
import { ModelAnalysis, modelAnalysisTables, type ModelAnalysisData } from './model-analysis';
import { Participation } from './participation';
import { participationReport } from './participation-report';
import { TrendAnalysis, trendTables, useTrendView } from './trend-analysis';
import { UsageAnalysis, usageAnalysisTable } from './usage-analysis';
import './analysis.css';

const sections = { summary: '종합 분석', model: 'AI 모델 비교', fields: '심사과·CPC', delivery: '납품·평가', notices: usageTitle };
type Section = keyof typeof sections;

type AnalysisScope = { active: Section; bureau: string; filter: string; compare: string };
async function analysisTables(s: Stats, all: boolean, { active, bureau, filter, compare }: AnalysisScope): Promise<Table[]> {
  const path = (name: string) => '/stats/monthly?detail=' + name + '-analysis&' + filter;
  switch (active) {
    case 'summary': {
      const { summary, monthly } = participationReport(s, filter, bureau);
      const trends = s.requests ? trendTables(await call<TrendData>(bureau, path('trend') + '&compare=' + compare), all) : [];
      return [summary, monthly, ...trends];
    }
    case 'model':
      return [...modelAnalysisTables(await call<ModelAnalysisData>(bureau, path('model'))), reportTables(s,all).distribution];
    case 'fields':
      return [...fieldAnalysisTables(await call<FieldAnalysisData>(bureau, path('field')), all),
        performanceTable(s,all,'division'),performanceTable(s,all,'cpc')];
    case 'delivery':
      return [...deliveryAnalysisTables(await call<DeliveryAnalysisData>(bureau, path('delivery')), s),
        deliveryTable(s,all,'model','export'),deliveryTable(s,all,'division','export'),deliveryTable(s,all,'cpc','export'),
        reportTables(s,all,'screen').models,reportTables(s,all).accounts];
    case 'notices':
      return [reportTables(s,all).notices, usageAnalysisTable(await call<UsageAnalysisData>(bureau,path('usage')))];
  }
}

async function download(shown: Stats, scope: string, all: boolean, source: AnalysisScope & { detailed: boolean }) {
  const detail = source.detailed ? source : undefined;
  const title = detail ? sections[detail.active] : '조사통계';
  const destination = await chooseSaveFile(title + '_' + scope + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx');
  if (!destination) return;
  // Resolve the destination during the click. Only a requested workbook needs
  // the full dashboard or the administrator's per-examiner delivery sheet.
  const { bureau, filter } = source;
  const s = !detail ? await call<Stats>(bureau, '/stats/monthly' + (filter && '?' + filter))
    : detail.active === 'delivery'
      ? screenStats(await call<SectionStats>(bureau, '/stats/monthly?section=progress&export=1&' + filter))
      : shown;
  const sheets: ExportSheet[] = detail ? [{ name: '조회 조건', rows: [
    ['항목', '값'], ['분석',title], ['조회 범위',scope], ['조회 시각',timeText(s.asOf)],
  ] }] : [{ name: '운영 현황', rows: [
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
  const tables = detail ? await analysisTables(s,all,detail) : exportTables(s,all);
  for (const table of tables) if (table.rows.length) sheets.push({ name: table.name, rows: tableRows(table) });
  await writeChosenFile(destination, await createWorkbookBlob(sheets));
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
      {!quality && <span className="pp-usage-scope">{caption}</span>}
    </div>
    {quality ? <><Heading title={chartSections.evaluation} info={caption} />
      <QualityPage {...selection} filter={params.toString()} /></>
      : <UsagePage {...selection} filter={params.toString()} stats={stats} inspect={inspect} />}
  </div>;
}

export function Statistics({ actor, go, detailed, drill, reportView }: {
  actor: Actor; go: Go; detailed: boolean; drill?: Extract<View, { page: 'divisions' }>; reportView?: ReportView;
}) {
  const { bureau, bureaus, busy, revision, refresh, run } = usePortal();
  const admin = actor.role === 'admin';
  const defaults = (analysis = false) => initialFilters(admin && bureaus.length > 1, analysis);
  const [overview, setOverview] = useState<{ filters: Filters; chart: ChartView }>(() => ({
    filters: defaults(), chart: { section: 'delivery', graph: false },
  }));
  const [divisions, setDivisions] = useState(overview);
  const [models, setModels] = useState(overview);
  const [analysis, setAnalysis] = useState(() => ({ ...overview, filters: defaults(true) }));
  const { filters, chart } = detailed ? analysis : drill?.division ? models : drill ? divisions : overview;
  const setDisplay = detailed ? setAnalysis : drill?.division ? setModels : drill ? setDivisions : setOverview;
  const setFilters = (filters: Filters) => setDisplay(current => ({ ...current, filters }));
  const setChart = (chart: ChartView) => setDisplay(current => ({ ...current, chart }));
  const [active, setActive] = useState<Section>('summary');
  const trendView = useTrendView();
  const [fieldView, setFieldView] = useState<FieldView>({ metric: 'score', view: 'map' });
  const [comparison, setCompare] = useState('previous');
  const [drilled, setDrilled] = useState<{ group: ModelGroup; parent: Filters; from: Section }>();
  const detail = detailed ? drilled : undefined;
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
  const projectRange = inProject(month, Number(filters.span || 1));
  const compare = projectRange ? 'previous' : comparison;
  const pinnedDivision = organization?.division;
  const division = pinnedDivision ?? filters.division;
  const cpc4 = group?.kind === 'cpc' ? group.cpc4 : undefined;
  const primary = group?.kind === 'cpc' && group.primary ? '1' : undefined;
  const filter = statsQuery({ ...filters, division, drillBureau, cpc4, primary });
  const batch = useNoticeBatch(filter);
  const section = detailed ? (active === 'delivery' ? 'progress' : active) : chart.section;
  const path = '/stats/monthly?section=' + section + (filter && '&' + filter);
  const { data: response, error } = useData<SectionStats>(bureau, path, revision);
  const data = useMemo(() => response && screenStats(response), [response]);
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
  const scope = [drillBureau ? bureauLabel(drillBureau) : all ? '전체 심사국' : bureau, periodLabel(month, Number(filters.span || 1)), division,
    filters.subclass, cpc4 && (primary ? '대표 CPC ' : 'CPC ') + cpc4, examiner,
    modelText(model), modelVersion && '모델 ' + modelVersion, filters.promptVersion && '프롬프트 ' + filters.promptVersion, cpc].filter(Boolean).join(' · ');
  const showAll = !!all && !drillBureau;
  const title = drill?.division ? drill.division + ' AI 모델별 통계'
    : drill ? bureauLabel(drill.bureau) + ' 심사과별 통계' : detailed ? '상세 통계' : '운영 현황';
  const parentTitle = drill?.division ? (admin ? '심사과별 통계' : '운영 현황') : '심사국별 통계';
  function openModels(group: ModelGroup) {
    setDrilled({ group, parent: filters, from: active });
    setActive('model');
  }
  function leaveGroup() {
    if (!detail) return;
    setFilters(detail.parent);
    setActive(detail.from);
    setDrilled(undefined);
  }
  function selectSection(key:Section) {
    if (key === active) return;
    if (detail) leaveGroup();
    setActive(key);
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
    if (detail) {
      setActive(detail.from);
      setDrilled(undefined);
    }
    if (detailed) setCompare('previous');
    setFilters(defaults(detailed));
  }

  const only = drill?.division ? 'model' : drill && 'division';
  const participation = detailed && active === 'summary' && !!data?.participation && !!(data.requests || month);
  const canExport = !busy && !!(data?.jobs || participation);
  const status = error ? <div role="alert" className="pp-hint pp-alert">{problem(error)} <button onClick={refresh}>다시 시도</button></div>
    : !data ? <div role="status" className="pp-stat-loading"><span className="ui-sr-only">통계 집계 중</span></div> : null;
  const empty = data && !data.requests ? <div className="pp-stat-panel"><Empty>조건에 맞는 의뢰가 없습니다.
    {month ? <button type="button" className="pp-small" onClick={() => setFilters({ ...filters, month: '', span: '' })}>전체 기간 보기</button>
      : ((!drill?.division && division) || examiner || model || cpc || filters.subclass || group) && <button type="button" className="pp-small" onClick={reset}>초기화</button>}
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
        <button className="pp-small" aria-label="조회 결과 인쇄" title="인쇄" disabled={!canExport} onClick={() => window.print()}>
          <AppIcon name="printer" />
        </button>
        <button className="pp-primary pp-small" aria-label="조회 결과 엑셀 저장" title={detailed ? sections[active] + ' 엑셀 저장' : undefined} disabled={!canExport}
          onClick={() => data && run(() => download(data, scope, showAll, { detailed, active, bureau, filter, compare }))}>
          <AppIcon name="download3" size={19} />엑셀 저장
        </button>
      </div>
    </Heading>
    <strong className="pp-stat-print">{scope} · {detailed ? sections[active] : chartSections[chart.section]}</strong>
    <StatisticsFilters admin={admin} detailed={detailed} filters={filters} setFilters={setFilters} reset={reset}
      drillBureau={drillBureau} pinnedDivision={pinnedDivision} cpc4={cpc4} primary={primary} resetGroup={!!group} />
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
    {detail && group && <div className="pp-stat-drill">
      <button ref={returnButton} type="button" className="pp-small" disabled={busy} onClick={leaveGroup}
        aria-label={sections[detail.from] + ' 돌아가기'}>
        <AppIcon name="arrow-left" size={17} />{sections[detail.from]}
      </button>
      <strong>{group.kind === 'division' ? bureauLabel(group.bureau) + ' · ' + group.division : (primary ? '대표 CPC ' : 'CPC ') + group.cpc4}</strong>
    </div>}
    {participation && <Participation stats={data} filter={filter} selectMonth={month => setFilters({ ...filters, month, span: '' })} />}
    {!detailed ? <Charts stats={data} all={showAll} busy={busy} only={only} empty={status ?? empty}
          delivery={data && <DeliveryOverview stats={data} all={showAll} only={only} openGroup={openGroup} />}
          controls={{ view: chart, changeView: setChart, openGroup, openReport }} />
      : !data ? status : !data.requests ? !participation && empty : <>
          {active === 'summary' && <TrendAnalysis filter={filter} all={showAll} compare={compare} setCompare={projectRange ? undefined : setCompare}
            view={trendView} openModels={openModels} />}
          {active === 'model' && <ModelAnalysis stats={data} all={showAll} filter={filter} />}
          {active === 'fields' && <FieldAnalysis stats={data} all={showAll} filter={filter} openModels={openModels} openUsage={openReport}
            options={fieldView} change={setFieldView} />}
          {active === 'delivery' && <DeliveryAnalysis stats={data} all={showAll} filter={filter} openModels={openModels} />}
          {active === 'notices' && <UsageAnalysis stats={data} all={showAll} filter={filter} openUsage={openReport} batch={batch} />}
        </>}
  </div>
    {reportView && <ReportPage selection={reportView.selection} filter={filter} stats={data} inspect={detailed}
      source={title} back={() => go(reportView.from)} />}
  </>;
}
