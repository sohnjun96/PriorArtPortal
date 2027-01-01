import { currentOperationMonth } from '@/app/lib/evaluation';
import { shiftMonth } from '@/app/lib/portal/analysis-period';
import { percent, type Stats, type Table } from './statistics-report';

const average = (requests: number, people: number) => people ? Number((requests / people).toFixed(2)) : null;

export function participationReport(stats: Stats, span: number) {
  const months = stats.participation ?? [];
  const end = stats.month;
  const today = currentOperationMonth(new Date(stats.asOf));
  const byMonth = new Map(months.map(row => [row.month, row]));
  const calendar = end ? Array.from({ length: span }, (_, i) => shiftMonth(end, i + 1 - span))
    .filter(month => month <= today || byMonth.has(month)) : [...byMonth.keys()];
  let active = 0, cumulative = 0, people = 0;
  const series = calendar.map(month => {
    const { requests = 0, participants = 0, newcomers = 0 } = byMonth.get(month) ?? {};
    active += participants;
    cumulative += requests;
    people += newcomers;
    return { month, requests, participants, newcomers, cumulative, people, average: average(requests, participants) };
  });
  const perPerson = average(stats.requests, active);
  const summary: Table = {
    name: '심사관 참여와 의뢰', columns: ['항목', '값'],
    rows: [
      ['참여 심사관(명)', stats.participants], ['접수 의뢰(건)', stats.requests],
      ['참여자 1인당 월평균(건)', perPerson ?? '—'],
      ['집계 기준', '취소한 의뢰는 제외하고, 같은 심사관은 조회 기간에 한 번만 집계'],
      ['월평균 기준', '접수 건수 ÷ 월별 참여 인원 합계'],
    ],
  };
  const monthly: Table = {
    name: '월별 참여와 의뢰',
    columns: ['의뢰월','참여(명)','첫 참여(명)','누적 참여(명)','접수(건)','누적 접수(건)','1인당(건)'],
    rows: series.map(row => [row.month, row.participants, row.newcomers, row.people, row.requests, row.cumulative, row.average ?? '—']),
  };
  return { series, perPerson, summary, monthly };
}

export function distributionTable(stats: Stats, month = ''): Table & { counts: number[] } {
  const months = (stats.participation ?? []).filter(row => !month || row.month === month);
  const people = months.reduce((total, row) => total + row.participants, 0);
  const counts = [...new Set(months.flatMap(row => Object.keys(row.distribution).map(Number)))].sort((a,b) => a-b);
  const rows = counts.map(n => {
    const count = months.reduce((sum, row) => sum + (row.distribution[n] ?? 0), 0);
    return [n + '건', count, percent(count, people)];
  });
  return {
    name: '심사관별 월 의뢰 분포', columns: ['1인당 월 의뢰', months.length > 1 ? '월별 인원 합계' : '참여 인원', '비율'],
    counts, rows, total: ['전체', people, percent(people,people)],
  };
}
