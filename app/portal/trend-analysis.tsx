import { lazy, Suspense, useMemo, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import type { TrendData } from '@/app/lib/portal/trend-analysis';
import { Empty, problem, useData, usePortal } from './common';
import { Grid, type OpenModels } from './statistics-grid';
import { comparison, format, groupTable, keys, measure, metrics, sampleText, type Axis, type Metric } from './trend-report';

export { trendTables } from './trend-report';
const TrendChart = lazy(() => import('./trend-chart'));

function Change({ now, before, metric }: { now: number | null; before: number | null; metric: Metric }) {
  if (before == null || now == null) return null;
  const delta = now - before;
  return <b className={delta > 0 ? 'pp-gain' : delta < 0 ? 'pp-loss' : ''}>{format(delta, metric, true)}</b>;
}

export function useTrendView() {
  const [chosen, setChosen] = useState<Metric>();
  const [axis, setAxis] = useState<Axis>('divisions');
  const [fixed, setFixed] = useState(false);
  const [weekly, setWeekly] = useState<boolean>();
  return { chosen, setChosen, axis, setAxis, fixed, setFixed, weekly, setWeekly };
}
type TrendView = ReturnType<typeof useTrendView>;

function Summary({ data, all, openModels, compare, setCompare, span, view }: {
  data: TrendData; all: boolean; openModels: OpenModels; compare: string; setCompare?: (key:string) => void; span: number;
  view: TrendView;
}) {
  const { chosen, setChosen, axis, setAxis, fixed, setFixed, setWeekly } = view;
  const hasValues = (key:Metric) => measure(data.current,key) != null || measure(data.previous,key) != null;
  const metric = chosen && hasValues(chosen) ? chosen : keys.find(k => measure(data.current,k) != null) ?? keys.find(hasValues) ?? 'usage';
  const { name, den, basis } = metrics[metric];
  const { adjusted, available, previous, result, rows } = useMemo(() =>
    comparison(data,axis,metric,fixed),[data,axis,metric,fixed]);
  const table = useMemo(() => groupTable(data,axis,metric,fixed,all),[data,axis,metric,fixed,all]);
  const small = rows.some(({group}) => [group.current[den],group.previous[den]].some(n => n > 0 && n < 10));
  const weekly = data.weeks.length > 1 && (data.months.length < 2 || !!view.weekly);
  const points = weekly ? data.weeks : data.months;
  const chart = points.length > 1 && points.slice(-12).some(p => p[den]);
  const prior = span === 1 ? '전월' : '직전 ' + span + '개월';
  return <>
    <div className="pp-trend-metrics" role="group" aria-label="종합 분석 지표">
      {keys.map(key => {
        const current = measure(data.current,key);
        const before = measure(data.previous,key);
        return <button type="button" key={key} aria-pressed={metric===key} title={metrics[key].basis}
          disabled={!hasValues(key)} onClick={() => setChosen(key)}>
          <span>{metrics[key].name}</span>
          <div><strong>{format(current,key)}</strong>
            {current != null && <small>({sampleText(data.current,key)})</small>}
          </div>
          {data.baseline && <small>{compare === 'year' ? '전년 동기' : prior} {format(before,key)}
            <Change now={current} before={before} metric={key} /></small>}
        </button>;
      })}
    </div>
    <section className="pp-stat-panel pp-trend">
      <header>
        <h2>{name} <small>{data.label}</small></h2>
        <div className="pp-row">
          {data.baseline && span !== 12 && setCompare && <span className="pp-stat-picker">
            <select value={compare} aria-label="비교 기간" onChange={e => setCompare(e.target.value)}>
              <option value="previous">{prior} 대비</option>
              <option value="year">전년 동기 대비</option>
            </select>
            <AppIcon name="arrow-down2" size={16} />
          </span>}
          {data.months.length > 1 && data.weeks.length > 1 && <div className="pp-stat-switch" role="group" aria-label="추이 단위">
            <button type="button" onClick={() => setWeekly(false)} aria-pressed={!weekly}>월별</button>
            <button type="button" onClick={() => setWeekly(true)} aria-pressed={weekly}>주별</button>
          </div>}
        </div>
      </header>
      {chart && <Suspense fallback={<div className="pp-trend-chart" role="status">추이 집계 중</div>}>
        <TrendChart points={points} metric={metric} weekly={weekly} />
      </Suspense>}
      <div className="pp-trend-tools">
        <div className="pp-stat-switch" role="group" aria-label="변화 분석 기준">
          <button type="button" onClick={() => setAxis('divisions')} aria-pressed={axis==='divisions'}>심사과</button>
          <button type="button" title="의뢰별 첫 유효 CPC 서브클래스" onClick={() => setAxis('cpcs')} aria-pressed={axis==='cpcs'}>대표 CPC</button>
        </div>
        <small>{basis}{small && '　* 표본 10건 미만'}</small>
        {previous != null && rows.length > 1 && <div className="pp-stat-switch" role="group" aria-label="표본 비중">
          <button type="button" onClick={() => setFixed(false)} aria-pressed={!adjusted}>실제 비중</button>
          <button type="button" onClick={() => setFixed(true)} disabled={!available}
            title={!available ? '이전 기간의 모든 그룹에 현재 표본이 필요합니다.' : '이전 기간과 같은 표본 비중으로 계산'}
            aria-pressed={adjusted}>이전 비중 고정</button>
        </div>}
      </div>
      {rows.length ? <Grid key={axis+metric+table.columns.length} table={table} openModels={openModels} />
        : <Empty>평가 또는 활용 판정이 완료된 자료가 없습니다.</Empty>}
      {adjusted && <div className="pp-adjusted" aria-live="polite">
        <span>비중 보정 {name}</span><strong>{format(previous,metric)} → {format(result,metric)}</strong>
        <Change now={result} before={previous} metric={metric} />
      </div>}
    </section>
  </>;
}

export function TrendAnalysis({ filter, all, compare, setCompare, openModels, view }: {
  filter:string; all:boolean; compare:string; setCompare?:(value:string)=>void; openModels:OpenModels; view:TrendView;
}) {
  const { bureau, revision, refresh } = usePortal();
  const { data, error } = useData<TrendData>(bureau, '/stats/monthly?detail=trend-analysis&compare=' + compare + '&' + filter, revision);
  if (error) return <div role="alert" className="pp-hint pp-alert">{problem(error)} <button onClick={refresh}>다시 시도</button></div>;
  if (!data) return <div className="pp-stat-loading" role="status"><span className="ui-sr-only">기간별 추이 집계 중</span></div>;
  return <Summary data={data} all={all} openModels={openModels} compare={compare} setCompare={setCompare} view={view}
    span={Number(new URLSearchParams(filter).get('span') || 1)} />;
}
