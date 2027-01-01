import { useMemo, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { currentOperationMonth } from '@/app/lib/evaluation';
import type { DeliveryAnalysisData } from '@/app/lib/portal/delivery-analysis';
import { problem, useData, usePortal } from './common';
import { Grid, type OpenModels } from './statistics-grid';
import { distributionTable } from './participation-report';
import { countText, deliveryTable, durationText, percent, rateText, reportTables, type Row, type Stats, type Table } from './statistics-report';
import './delivery-analysis.css';

export type { DeliveryAnalysisData };

const stages = { delivery: '의뢰 → 완납', evaluation: '완납 → 평가', overall: '의뢰 → 평가' };
const groups = { model: 'AI 모델별', division: '심사과별', cpc: 'CPC 서브클래스별', jobs: 'AI 작업 현황' };
type Group = keyof typeof groups;

function analysisTables(data: DeliveryAnalysisData, screen: boolean) {
  const hours = (value: number | null) => screen ? durationText(value) : value ?? '—';
  const rate = (count: number, total: number) => total ? rateText(count, total) : '—';
  const deadlines: Table = {
    name: '기한 내 완료율',
    columns: screen ? ['의뢰 후', '대상', '납품 완료', '평가 완료']
      : ['의뢰 후', '대상 출원', '납품 완료', '납품률', '평가 완료', '전체 평가 완료율'],
    rows: data.deadlines.map(({ days, eligible, delivered, evaluated }) => [
      days + '일 이내', eligible,
      ...(screen ? [rate(delivered, eligible), rate(evaluated, eligible)]
        : [delivered, percent(delivered, eligible), evaluated, percent(evaluated, eligible)]),
    ]),
  };
  const sorts = new Map<Row, (number | undefined)[]>();
  const durations: Table = {
    name: '단계별 소요 기간', sortValues: sorts,
    columns: ['단계', '집계 건수', screen ? '중앙값' : '중앙값(시간)', screen ? 'P90' : 'P90(시간)'],
    rows: data.durations.map(({ stage, timed, medianHours, p90Hours }) => {
      const row = [stages[stage], timed, hours(medianHours), hours(p90Hours)];
      sorts.set(row, [undefined,timed,medianHours ?? undefined,p90Hours ?? undefined]);
      return row;
    }),
  };
  const waiting: Table = {
    name: '현재 대기 현황', sortValues: sorts,
    columns: ['구분', '대기', '7일 이상', '14일 이상', '30일 이상', screen ? '최장 대기' : '최장 대기(시간)', ...(screen ? [] : ['기간 미상'])],
    rows: data.waiting.map(({ stage, count, days7, days14, days30, oldestHours, unknown }) => {
      const row = [stage === 'delivery' ? '납품 대기' : '평가 대기', count, days7, days14, days30, hours(oldestHours), ...(screen ? [] : [unknown])];
      sorts.set(row, [undefined,count,days7,days14,days30,oldestHours ?? undefined]);
      return row;
    }),
  };
  return { deadlines, durations, waiting };
}

export function deliveryAnalysisTables(data: DeliveryAnalysisData, stats: Stats): Table[] {
  const { deadlines, durations, waiting } = analysisTables(data, false);
  const distribution = distributionTable(stats);
  const byMonth: Table = {
    name: '월별 의뢰 건수별 인원', columns: ['의뢰월', ...distribution.rows.map(row => String(row[0])), '참여 인원'],
    rows: (stats.participation ?? []).map(row => [row.month, ...distribution.counts.map(n => row.distribution[n] ?? 0), row.participants]),
  };
  return [deadlines,durations,waiting,distribution,byMonth];
}

function Distribution({ stats }: { stats: Stats }) {
  const [selected, setMonth] = useState('');
  const months = stats.participation ?? [];
  const current = currentOperationMonth();
  const available = months.filter(row => row.month <= current);
  const month = available.some(row => row.month === selected) ? selected : '';
  const distribution = distributionTable(stats, month);
  const combined = !month && months.length > 1;
  return <section className="pp-stat-panel pp-loads">
    <header>
      <h2>{distribution.name}</h2>
      {months.length > 1 && available.length > 0 && <span className="pp-stat-picker">
        <select aria-label="심사관 분포 의뢰월" value={month} onChange={event => setMonth(event.target.value)}>
          <option value="">월별 인원 합계</option>
          {available.map(row => <option key={row.month}>{row.month}</option>)}
        </select>
        <AppIcon name="arrow-down2" size={16} />
      </span>}
    </header>
    <p>{month && month + ' · '}{combined ? '참여한 달마다 한 번씩 집계 · 연인원 ' : '참여 심사관 '}
      {distribution.total?.[1].toLocaleString('ko-KR')}명</p>
    <ul className="pp-examiner-distribution">
      {distribution.rows.map(([label,count,share]) => <li key={label}>
        <span>{label}</span>
        <span aria-hidden="true"><i style={{ width: count ? String(share) : '0%' }} /></span>
        <strong>{count.toLocaleString('ko-KR')}명</strong><span>{share}</span>
      </li>)}
    </ul>
  </section>;
}

function Analysis({ data, stats }: { data: DeliveryAnalysisData; stats: Stats }) {
  const { deadlines, durations, waiting } = useMemo(() => analysisTables(data, true), [data]);
  const unknown = data.waiting.reduce((sum,row) => sum + row.unknown, 0);
  return <div className="pp-delivery-analysis">
    <section className="pp-stat-panel pp-delivery-panel">
      <header><h2>{deadlines.name}</h2>
        <span title="의뢰 후 각 기간이 지난 출원 중 모든 모델의 납품 또는 평가가 기한 안에 끝난 비율">
          기한이 지난 출원 기준{data.excluded > 0 && ' · 시각 미상 ' + countText(data.excluded) + ' 제외'}
        </span>
      </header>
      <Grid table={deadlines} />
    </section>
    <section className="pp-stat-panel pp-delivery-panel">
      <header><h2>{durations.name}</h2><span title="모든 모델의 첫 납품과 평가 제출 시각 기준">P90 · 90% 완료 시간</span></header>
      <Grid table={durations} />
    </section>
    <section className="pp-stat-panel pp-delivery-panel">
      <header><h2>{waiting.name}</h2>
        <span title="납품 대기는 최초 의뢰부터, 평가 대기는 완납부터 계산">
          경과일별 누적{unknown > 0 && ' · 기간 미상 ' + countText(unknown)}
        </span>
      </header>
      <Grid table={waiting} />
    </section>
    <Distribution stats={stats} />
  </div>;
}

export function DeliveryAnalysis({ stats, filter, all, openModels }: {
  stats: Stats; filter: string; all: boolean; openModels: OpenModels;
}) {
  const { bureau, revision, refresh } = usePortal();
  const { data, error } = useData<DeliveryAnalysisData>(bureau, '/stats/monthly?detail=delivery-analysis&' + filter, revision);
  const [selected, select] = useState<Group>('model');
  const options = (Object.keys(groups) as Group[]).filter(group =>
    group === 'model' || group === 'jobs' || (group === 'division' ? stats.divisionPerformance : stats.cpcPerformance));
  const group = options.includes(selected) ? selected : 'model';
  const table = useMemo(() => group === 'jobs' ? reportTables(stats, all, 'screen').models
    : deliveryTable(stats, all, group, 'detail'), [stats, all, group]);
  return <>
    {error ? <div role="alert" className="pp-hint pp-alert">{problem(error)} <button type="button" onClick={refresh}>다시 시도</button></div>
      : data ? <Analysis data={data} stats={stats} /> : <div role="status" className="pp-stat-loading"><span className="ui-sr-only">납품·평가 기간 집계 중</span></div>}
    <section className="pp-stat-panel pp-delivery-panel pp-delivery-breakdown">
      <header>
        <h2 className="pp-stat-print">{table.name}</h2>
        <div className="pp-stat-switch" role="group" aria-label="납품·평가 구분">
          {options.map(key => <button type="button" key={key} aria-pressed={key === group} onClick={() => select(key)}>{groups[key]}</button>)}
        </div>
        {group === 'jobs' ? <span>배정 작업 기준</span> :
          <span title="최근 중앙값은 최근 완납한 최대 30건의 납품 기간 기준">납품률은 의뢰 기준 · 평가율은 완납 기준</span>}
      </header>
      <Grid key={group} table={table} openModels={openModels} />
    </section>
  </>;
}
