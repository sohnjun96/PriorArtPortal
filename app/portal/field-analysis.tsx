import { lazy, Suspense, useMemo, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import type { FieldAnalysisData, FieldCell } from '@/app/lib/portal/field-analysis';
import { Empty, modelText, problem, useData, usePortal } from './common';
import { Grid, type OpenModels } from './statistics-grid';
import {
  breakdownLabels, bureauLabel, cpcChartGroups, cpcMetrics, detailTables, percent, usageTitle,
  type ModelGroup, type OpenUsage, type Stats, type Table,
} from './statistics-report';
import './field-analysis.css';

export type { FieldAnalysisData };
type Axis = ModelGroup['kind'];
const axes = ['division', 'cpc'] as const;
const metrics = { score: '품질점수 평균', citation: '인용률', usage: usageTitle };
type Metric = keyof typeof metrics;
const basis = {
  score: '5점 만점 (평가 문헌 수)',
  citation: '인용률 (인용 / 확정 문헌)',
  usage: '활용률 (전부·일부활용 / 판정 건수)',
};
const CpcChart = lazy(() => import('./cpc-chart'));

function modelNames(cells: FieldCell[]) {
  const models = [...new Set(cells.map(cell => cell.model))].sort((a, b) => a.localeCompare(b, 'ko'));
  // Two distinct model ids can have the same formatted label.
  const labels = models.map(modelText);
  return new Map(models.map((id, index) => [id, labels.indexOf(labels[index]) === labels.lastIndexOf(labels[index]) ? labels[index] : id]));
}

function fields(data: FieldAnalysisData, all: boolean, axis: Axis) {
  const rows = new Map<string, { name: string; group: ModelGroup; cells: Map<string, FieldCell> }>();
  for (const cell of data.cells) {
    const { cpc4, bureau, division } = cell;
    if (axis === 'cpc' ? !cpc4 : !bureau || division === null) continue;
    const group: ModelGroup = axis === 'cpc'
      ? { kind: 'cpc', cpc4: cpc4! }
      : { kind: 'division', bureau: bureau!, division: division! };
    const key = JSON.stringify(group);
    if (!rows.has(key)) {
      const name = group.kind === 'cpc' ? group.cpc4
        : all || group.bureau.endsWith('납품 데모') ? bureauLabel(group.bureau) + ' · ' + group.division : group.division;
      rows.set(key, { name, group, cells: new Map() });
    }
    rows.get(key)!.cells.set(cell.model, cell);
  }
  return rows;
}

function measure(cell: FieldCell, metric: Metric) {
  const { points, ratings, cited, confirmed, full, partial, none } = cell;
  const used = full + partial;
  const [part, count] = metric === 'score' ? [points, ratings] : metric === 'citation' ? [cited, confirmed] : [used, used + none];
  if (!count) return null;
  const score = metric === 'score';
  const value = score ? (part / count).toFixed(2) + '점' : percent(part, count);
  const sample = score ? count.toLocaleString('ko-KR') + '개 문헌' : part.toLocaleString('ko-KR') + ' / ' + count.toLocaleString('ko-KR');
  // Equal displayed values share a rank.
  const fraction = score ? (Number.parseFloat(value) - 1) / 4 : Number.parseFloat(value) / 100;
  return { value, sample, fraction, small: count < 10 };
}

// Keep raw counts in separate spreadsheet columns, including measured zeros.
export function fieldAnalysisTables(data: FieldAnalysisData, all: boolean): Table[] {
  const names = modelNames(data.cells);
  return axes.map(axis => {
    const label = breakdownLabels[axis];
    const rows = Array.from(fields(data, all, axis).values()).flatMap(row => Array.from(row.cells.values(), cell => [
      row.name, names.get(cell.model)!, measure(cell, 'score')?.value ?? '—', cell.ratings,
      measure(cell, 'citation')?.value ?? '—', cell.cited, cell.confirmed,
      measure(cell, 'usage')?.value ?? '—', cell.full + cell.partial + cell.none, cell.full, cell.partial, cell.none,
    ]));
    return { name: label + '별 AI 모델 비교', rows, columns: [
      label, 'AI 모델', metrics.score, '평가 문헌', metrics.citation, '인용 문헌', '확정 문헌',
      metrics.usage, '판정 완료', '전부활용', '일부활용', '미활용',
    ] };
  }).filter(table => table.rows.length);
}

function Heatmap({ data, axis, all, metric, openModels }: {
  data: FieldAnalysisData; axis: Axis; all: boolean; metric: Metric; openModels: OpenModels;
}) {
  const { busy } = usePortal();
  const { rows, models, small } = useMemo(() => {
    const models = modelNames(data.cells);
    const rows = Array.from(fields(data, all, axis), ([key, row]) => {
      const readings = new Map(Array.from(row.cells, ([model, cell]) => [model, measure(cell, metric)]));
      const values = Array.from(readings.values()).flatMap(item => item ? [item.fraction] : []);
      return { key, name: row.name, group: row.group, readings, high: Math.max(...values), low: Math.min(...values) };
    }).filter(row => Number.isFinite(row.high));
    const small = rows.some(row => Array.from(row.readings.values()).some(reading => reading?.small));
    return { rows, models: [...models].filter(([model]) => rows.some(row => row.readings.get(model))), small };
  }, [data, axis, all, metric]);
  if (!rows.length) return <Empty>{metrics[metric]}을 산출할 자료가 없습니다.</Empty>;
  const title = breakdownLabels[axis] + '별 AI 모델 ' + metrics[metric];
  return <>
    <div className="pp-field-guide">
      <span>{basis[metric]}{small && ' · * 표본 10 미만'}</span>
      <span className="pp-field-scale">낮음<i aria-hidden="true" />높음</span>
    </div>
    <div className="pp-table pp-field-map" role="region" aria-label={title + ' 목록'} tabIndex={0}>
      <table aria-label={title}>
        <thead><tr>
          <th scope="col">{breakdownLabels[axis]}</th>
          {models.map(([id, label]) => <th scope="col" key={id}>{label}</th>)}
        </tr></thead>
        <tbody>{rows.map(({ key, name, group, readings, high, low }) => <tr key={key}>
          <th scope="row"><button type="button" disabled={busy} aria-label={name + ' AI 모델별 통계 보기'}
            onClick={() => openModels(group)}>{name}<AppIcon name="arrow-right" size={16} /></button></th>
          {models.map(([id]) => {
            const entry = readings.get(id);
            if (!entry) return <td key={id} className="pp-stat-none">—</td>;
            const rank = high === low ? '' : entry.fraction === high ? '최고' : entry.fraction === low ? '최저' : '';
            return <td key={id} data-level={Math.round(entry.fraction * 5)}>
              <strong>{entry.value}</strong>{rank && <span>{rank}</span>}
              <small>({entry.sample}){entry.small && <sup title="표본 10 미만">*</sup>}</small>
            </td>;
          })}
        </tr>)}</tbody>
      </table>
    </div>
  </>;
}

function Comparison({ axis, filter, all, metric, openModels }: {
  axis: Axis; filter: string; all: boolean; metric: Metric; openModels: OpenModels;
}) {
  const { bureau, revision } = usePortal();
  const [retry, setRetry] = useState(0);
  const { data, error } = useData<FieldAnalysisData>(bureau, '/stats/monthly?detail=field-analysis&' + filter, revision + retry);
  if (error) return <div className="pp-hint pp-alert" role="alert">{problem(error)}
    <button type="button" onClick={() => setRetry(retry + 1)}>다시 시도</button></div>;
  if (!data) return <div role="status" className="pp-stat-loading">모델별 통계 집계 중</div>;
  return <Heatmap data={data} axis={axis} all={all} metric={metric} openModels={openModels} />;
}

function SubclassChart({ stats, openModels }: { stats: Stats; openModels: OpenModels }) {
  const series = useMemo(() => cpcMetrics(stats).filter(item => item.points.length), [stats]);
  const groups = useMemo(() => cpcChartGroups(series), [series]);
  if (!groups.length) return <Empty>표시할 CPC 서브클래스 통계가 없습니다.</Empty>;
  return <section className="pp-cpc-chart" aria-label="CPC 서브클래스별 비교 그래프">
    <div className="pp-dist-legend">
      {series.map(({ key, title, basis }) => <span key={key} data-metric={key} title={basis}>
        {title}{key === 'score' ? ' (5점 만점)' : key === 'usage' ? ' (전부 + 일부)' : ''}
      </span>)}
    </div>
    <Suspense fallback={<div role="status" className="pp-stat-loading">그래프 불러오는 중</div>}>
      <CpcChart groups={groups} openModels={openModels} />
    </Suspense>
  </section>;
}

export type FieldView = { axis?: Axis; view: 'map' | 'table' | 'chart'; metric: Metric };

export function FieldAnalysis({ stats, filter, all, openModels, openUsage, options, change }: {
  stats: Stats; filter: string; all: boolean; openModels: OpenModels; openUsage: OpenUsage;
  options: FieldView; change: (options:FieldView)=>void;
}) {
  const division = new URLSearchParams(filter).get('division');
  const { axis = division ? 'cpc' : 'division', view, metric } = options;
  const setView = (view: FieldView['view']) => change({ axis, metric, view });
  const distribution = axis === 'division' && view === 'table';
  const table = useMemo(() => {
    if (view !== 'table') return;
    if (axis === 'cpc') return cpcMetrics(stats).find(item => item.key === metric)?.table;
    const tables = detailTables(stats, all, 'division');
    return metric === 'usage' ? tables.usage : tables.distribution;
  }, [stats, all, axis, metric, view]);
  return <section className="pp-stat-panel pp-field">
    <h2 className="pp-stat-print">{table?.name ?? (view === 'chart' ? 'CPC 서브클래스별 비교' : breakdownLabels[axis] + '별 AI 모델 비교 · ' + metrics[metric])}</h2>
    <header>
      <div className="pp-stat-switch" role="group" aria-label="분야별 분석 기준">
        {axes.map(key => <button type="button" key={key} aria-pressed={axis === key} onClick={() => {
          change({ axis: key, metric, view: view === 'chart' && key !== 'cpc' ? 'map' : view });
        }} title={key === 'cpc' ? '상세 필터에서 심사과를 지정해 해당 과의 CPC만 비교할 수 있습니다.' : undefined}>{breakdownLabels[key]}</button>)}
      </div>
      <div className="pp-stat-switch" role="group" aria-label="분야별 보기 방식">
        <button type="button" aria-pressed={view === 'map'} onClick={() => setView('map')}>AI 모델별 비교</button>
        <button type="button" aria-pressed={view === 'table'} onClick={() => setView('table')}>지표별 표</button>
        {axis === 'cpc' && <button type="button" aria-pressed={view === 'chart'} onClick={() => setView('chart')}>비교 그래프</button>}
      </div>
      {view !== 'chart' && <span className="pp-stat-picker">
        <select aria-label="분야별 조회 지표" value={distribution && metric === 'citation' ? 'score' : metric}
          onChange={e => change({ axis, view, metric: e.target.value as Metric })}>
          <option value="score">{distribution ? '문헌 점수 분포' : metrics.score}</option>
          {!distribution && <option value="citation">{metrics.citation}</option>}
          <option value="usage">{metrics.usage}</option>
        </select>
        <AppIcon name="arrow-down2" size={17} />
      </span>}
    </header>
    {view === 'map' && <Comparison axis={axis} all={all} filter={filter} metric={metric} openModels={openModels} />}
    {view === 'chart' && <SubclassChart stats={stats} openModels={openModels} />}
    {table && <Grid key={table.name} table={table} openModels={openModels} openUsage={openUsage} />}
  </section>;
}
