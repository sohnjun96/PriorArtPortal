import { useEffect, useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { createWorkbookBlob, type ExportSheet } from '@/app/lib/export-workbook';
import { chooseSaveFile, writeChosenFile } from '@/app/lib/save-file';
import { Empty, Heading, modelText, problem, timeText, useData, usePortal } from './common';
import { initialFilters, StatisticsFilters, statsQuery, type Filters } from './statistics-filters';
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
  return <details className="pp-stat-panel pp-stat-analysis">
    <summary>모델 추가 분석<span className="pp-chevron" aria-hidden="true" /></summary>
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
  </details>;
}

function CountingRules({ section }: { section?: Section }) {
  return <details className="pp-stat-guide">
    <summary><AppIcon name="info-circle" size={17} />집계 기준<span className="pp-chevron" aria-hidden="true" /></summary>
    <dl>
      {section !== 'notices' && <>
        <dt>의뢰·납품·평가</dt><dd>출원번호별로 한 번씩 셉니다. 배정된 모든 AI의 납품 또는 평가가 끝나야 각각 완료로 집계합니다.</dd>
        {section && <><dt>납품률·평가율</dt><dd>납품률은 의뢰 중 납품 완료 비율, 평가율은 납품 완료 중 평가 완료 비율입니다.</dd></>}
        <dt>인용률·품질점수</dt><dd>인용 여부가 확정된 문헌 중 인용한 비율과 평가 문헌의 평균 점수(5점 만점)입니다.</dd>
        {section === 'cpc' && <><dt>CPC</dt><dd>앞 네 자리가 같은 코드는 한 번만 셉니다. 여러 분류에 속하는 출원도 전체에서는 한 건입니다.</dd></>}
      </>}
      <dt>활용률</dt><dd>의뢰 후 첫 통지 기준으로 전부활용·일부활용·미활용 건수를 합쳐 각 비율을 계산합니다.</dd>
      <dt>착수·주인용발명</dt><dd>착수에는 미판정 건이, 주인용발명에는 신규성 부정 건이 포함됩니다.</dd>
    </dl>
  </details>;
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
  const { evaluation, usage } = detailTables(stats, all, active);
  return <>
    <section className="pp-stat-panel">
      <header><h2>납품과 평가</h2></header>
      <Grid key={active} table={evaluation} openModels={openModels} />
    </section>
    <section className="pp-stat-panel">
      <header><h2>통지서 활용</h2></header>
      <Grid key={active} table={usage} openModels={openModels} />
    </section>
    {active === 'model' && <ModelAnalysis stats={stats} />}
  </>;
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
  const [manage, setManage] = useState(false);
  const canManage = !detailed && !dataPrefix;
  const [chart, setChart] = useState<ChartView>({ group: 'model', graph: false });
  const [drill, setDrill] = useState<{ bureau: string; parent: Filters }>();
  const drillBureau = admin && group?.kind === 'division' ? group.bureau : drill?.bureau;
  const top = useRef<HTMLDivElement>(null);
  const { all, month, model, modelVersion, examiner, cpc } = filters;
  const pinnedDivision = group?.kind === 'division' ? group.division : undefined;
  const division = pinnedDivision ?? filters.division;
  const cpc4 = group?.kind === 'cpc' ? group.cpc4 : undefined;
  const filter = statsQuery({ ...filters, division, drillBureau, cpc4 }, combined);
  const batch = useNoticeBatch(filter);
  const { data, error } = useData<Stats>(bureau, dataPrefix + '/stats/monthly' + (filter && '?' + filter), revision);
  const label = dataPrefix ? '데모' : combined ? '데모 포함' : '';
  const scope = [drillBureau ? bureauLabel(drillBureau) : !dataPrefix && (all ? '전체 심사국' : bureau), !drillBureau && label, month || '전체 기간', division, cpc4 && 'CPC ' + cpc4, examiner,
    modelText(model), modelVersion && '모델 ' + modelVersion, filters.promptVersion && '프롬프트 ' + filters.promptVersion, cpc].filter(Boolean).join(' · ');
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

  function change(next: Filters) {
    if (!detailed && typeof view !== 'string') setView(view.group.kind);
    setFilters(next);
  }

  return <div className="pp-stat" ref={top}>
    <Heading title={detailed ? '상세 통계' : '운영 현황'}>
      <div className="pp-row pp-stat-actions">
        {canManage && <button type="button" className="pp-small" disabled={busy}
          aria-expanded={manage} aria-controls="stat-management" onClick={() => setManage(!manage)}>
          의뢰·공지 관리<span className="pp-chevron" aria-hidden="true" />
        </button>}
        <button type="button" className="pp-small" aria-label="새로고침" title="새로고침" disabled={busy} onClick={refresh}>
          <AppIcon name="refresh" size={18} />
        </button>
        <button className="pp-small" aria-label="조회 결과 인쇄" title="인쇄" disabled={!data?.jobs || busy} onClick={() => window.print()}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6zM16 11h2"/>
          </svg>
        </button>
        <button className="pp-primary pp-small" aria-label="조회 결과 엑셀 저장" disabled={!data?.jobs || busy}
          onClick={() => data && run(() => download(data, scope, showAll))}>
          <AppIcon name="document-download" size={18} />엑셀 저장
        </button>
      </div>
    </Heading>
    {canManage && <section id="stat-management" className="pp-operation" hidden={!manage} aria-label="의뢰 접수와 공지 관리">
      {manage && <OperationControls key={bureau} actor={actor} />}
    </section>}
    <strong className="pp-stat-print">{scope}{detailed && ' · ' + sections[active]}</strong>
    {drill && <div className="pp-stat-drill">
      <button type="button" className="pp-small" disabled={busy} onClick={backToBureaus} aria-label="심사국별 통계로 돌아가기">
        <AppIcon name="arrow-left" size={17} />심사국별 통계
      </button>
      <strong>{bureauLabel(drill.bureau)}</strong>
    </div>}
    <StatisticsFilters admin={admin} filters={filters} setFilters={change} reset={reset}
      drillBureau={drillBureau} pinnedDivision={pinnedDivision} cpc4={cpc4} />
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
      : !data.requests ? <>{!detailed && <Overview stats={data} />}<div className="pp-stat-panel"><Empty>조건에 맞는 의뢰가 없습니다.
        {month ? <button type="button" className="pp-small" onClick={() => change({ ...defaults(), all, month: '' })}>전체 기간 보기</button>
          : (division || examiner || model || cpc) && <button type="button" className="pp-small" onClick={reset}>초기화</button>}
      </Empty></div></>
      : detailed ? <Details stats={data} all={showAll} active={active} filter={filter} batch={batch}
          openModels={group => setView({ group, parent: filters })} />
      : <>
        <Overview stats={data} />
        <Charts stats={data} all={showAll} busy={busy} controls={{ view: chart, changeView: setChart, openBureau }} />
      </>}
    {!!data?.requests && <CountingRules section={detailed ? active : undefined} />}
  </div>;
}
