import { lazy, Suspense, useMemo, useState } from 'react';
import type { TrendData } from '@/app/lib/portal/trend-analysis';
import { Empty, problem, useData, usePortal } from './common';
import { Grid, type OpenModels } from './statistics-grid';
import { format, groupTable, keys, measure, metrics, sampleText, type Axis, type Metric } from './trend-report';

export { trendTables } from './trend-report';
const TrendChart = lazy(() => import('./trend-chart'));

export function useTrendView() {
  const [chosen, setChosen] = useState<Metric>();
  const [axis, setAxis] = useState<Axis>('divisions');
  const [weekly, setWeekly] = useState<boolean>();
  return { chosen, setChosen, axis, setAxis, weekly, setWeekly };
}
type TrendView = ReturnType<typeof useTrendView>;

function Summary({ data, all, openModels, span, view }: {
  data: TrendData; all: boolean; openModels: OpenModels; span: number;
  view: TrendView;
}) {
  const { chosen, setChosen, axis, setAxis, setWeekly } = view;
  const hasValues = (key:Metric) => data.current[metrics[key].den] > 0;
  const metric = chosen && hasValues(chosen) ? chosen : keys.find(hasValues) ?? 'usage';
  const { name, den, basis } = metrics[metric];
  const table = useMemo(() => groupTable(data,axis,metric,all),[data,axis,metric,all]);
  if (!hasValues(metric)) return <section className="pp-stat-panel">
    <Empty>평가 또는 활용 판정이 완료된 자료가 없습니다.</Empty>
  </section>;
  const small = data[axis].some(g => g.current[den] && (g.current[den] < 10 ||
    (data.baseline && g.previous[den] > 0 && g.previous[den] < 10)));
  const weekly = data.weeks.length > 1 && (data.months.length < 2 || !!view.weekly);
  const points = weekly ? data.weeks : data.months;
  const chart = points.length > 1 && points.slice(-12).some(p => p[den]);
  const prior = span === 1 ? '전월' : '직전 ' + span + '개월';
  return <>
    <div className="pp-trend-metrics" role="group" aria-label="종합 분석 지표">
      {keys.map(key => {
        const current = measure(data.current,key);
        const before = measure(data.previous,key);
        const delta = data.baseline && current != null && before != null ? current - before : null;
        return <button type="button" key={key} aria-pressed={metric===key} title={metrics[key].basis}
          disabled={!hasValues(key)} onClick={() => setChosen(key)}>
          <span>{metrics[key].name}</span>
          <div><strong>{format(current,key)}</strong>
            {current != null && <small>({sampleText(data.current,key)})</small>}
          </div>
          {delta != null && <small>{prior} {format(before,key)}
            <b className={delta > 0 ? 'pp-gain' : delta < 0 ? 'pp-loss' : ''}>{format(delta,key,true)}</b></small>}
        </button>;
      })}
    </div>
    <section className="pp-stat-panel pp-trend">
      <header>
        <h2>{name} <small>{data.label}</small></h2>
        {data.months.length > 1 && data.weeks.length > 1 && <div className="pp-stat-switch" role="group" aria-label="추이 단위">
          <button type="button" onClick={() => setWeekly(false)} aria-pressed={!weekly}>월별</button>
          <button type="button" onClick={() => setWeekly(true)} aria-pressed={weekly}>주별</button>
        </div>}
      </header>
      {chart && <Suspense fallback={<div className="pp-trend-chart" role="status">추이 집계 중</div>}>
        <TrendChart points={points} metric={metric} weekly={weekly} />
      </Suspense>}
      <div className="pp-trend-tools">
        <div className="pp-stat-switch" role="group" aria-label="집계 기준">
          <button type="button" onClick={() => setAxis('divisions')} aria-pressed={axis==='divisions'}>심사과</button>
          <button type="button" title="의뢰별 첫 유효 CPC 서브클래스" onClick={() => setAxis('cpcs')} aria-pressed={axis==='cpcs'}>대표 CPC</button>
        </div>
        <small>{basis}{small && '　* 표본 10건 미만'}</small>
      </div>
      <Grid key={axis+metric+table.columns.length} table={table} openModels={openModels} />
    </section>
  </>;
}

export function TrendAnalysis({ filter, all, span, openModels, view }: {
  filter:string; all:boolean; span:number; openModels:OpenModels; view:TrendView;
}) {
  const { bureau, revision, refresh } = usePortal();
  const { data, error } = useData<TrendData>(bureau, '/stats/monthly?detail=trend-analysis&' + filter, revision);
  if (error) return <div role="alert" className="pp-hint pp-alert">{problem(error)} <button onClick={refresh}>다시 시도</button></div>;
  if (!data) return <div className="pp-stat-loading" role="status"><span className="ui-sr-only">기간별 추이 집계 중</span></div>;
  return <Summary data={data} all={all} openModels={openModels} span={span} view={view} />;
}
