import { SAMPLE_BUREAU } from '@/app/lib/bureaus';
import { currentOperationMonth } from '@/app/lib/evaluation';
import { inProject, project, shiftMonth } from '@/app/lib/portal/analysis-period';
import { percent, type Stats, type Table } from './statistics-report';

export const monthlyCapacity = project.examiners * project.monthlyLimit;
export const threshold = '월 ' + project.monthlyLimit + '건 이상';
const average = (requests: number, people: number) => people ? Number((requests / people).toFixed(2)) : null;

export function participationReport(stats: Stats, filter: string, bureau: string) {
  const params = new URLSearchParams(filter);
  const span = Number(params.get('span') || 1);
  const end = stats.month;
  const months = stats.participation ?? [];
  const today = currentOperationMonth(new Date(stats.asOf));
  // A single bureau or a filtered subset has no assigned share of the project plan.
  const planned = end && inProject(end, span) && (params.get('all') === '1' || bureau === SAMPLE_BUREAU)
    && [...params.keys()].every(key => ['month','span','all'].includes(key));
  const plan = planned ? monthlyCapacity * span : null;
  const byMonth = new Map(months.map(row => [row.month, row]));
  const calendar = end ? Array.from({ length: span }, (_, i) => shiftMonth(end, i + 1 - span)) : [...byMonth.keys()];
  let active = 0, reached = 0, cumulative = 0, people = 0;
  const series = calendar.map(month => {
    const row = byMonth.get(month);
    const { requests = 0, participants = 0, newcomers = 0 } = row ?? {};
    active += participants;
    reached += row?.firstReached ?? 0;
    cumulative += requests;
    people += newcomers;
    return { month, pending: month > today && !row, requests, participants, newcomers, reached: row?.reached ?? 0,
      cumulative, people, average: average(requests, participants) };
  });
  const perPerson = average(stats.requests, active);
  const summary: Table = {
    name: '심사관 참여와 의뢰', columns: ['항목', '값'],
    rows: [
      ['참여 심사관(명)', stats.participants], ['접수 의뢰(건)', stats.requests],
      ['참여자 1인당 월평균(건)', perPerson ?? '—'], [threshold + ' 이용한 심사관(명)', reached],
      ['참여자 중 ' + threshold + ' 이용한 비율', percent(reached, stats.participants)],
      ['집계 기준', '취소를 제외한 접수 건수 기준. 기간 내 참여자와 월 기준 도달자는 각각 한 번만 집계'],
      ['월평균 기준', '접수 건수 ÷ 월별 참여 인원 합계'],
    ],
  };
  if (plan) summary.rows.push(
    ['예상 심사관(명)', project.examiners], ['예상 인원 대비 참여율', percent(stats.participants, project.examiners)],
    ['1인당 월 기준(건)', project.monthlyLimit], ['월 예상 한도(건)', monthlyCapacity],
    ['조회 기간 예상 한도(건)', plan], ['예상 한도 대비 접수율', percent(stats.requests, plan)],
  );
  const monthly: Table = {
    name: '월별 참여와 의뢰',
    columns: ['의뢰월','참여(명)','첫 참여(명)','누적 참여(명)','접수(건)','누적 접수(건)','1인당(건)',threshold + '(명)'],
    rows: series.map(row => row.pending ? [row.month, '예정', '—', '—', '—', '—', '—', '—']
      : [row.month, row.participants, row.newcomers, row.people, row.requests, row.cumulative, row.average ?? '—', row.reached]),
  };
  return { plan, series, reached, perPerson, summary, monthly };
}

export function distributionTable(stats: Stats, month = ''): Table {
  const months = (stats.participation ?? []).filter(row => !month || row.month === month);
  const people = months.reduce((total, row) => total + row.participants, 0);
  const rows = Array.from({ length: project.monthlyLimit + 1 }, (_, i) => {
    const n = i + 1;
    const count = months.reduce((sum, row) => sum + (row.distribution[n] ?? 0), 0);
    return [n + '건' + (n > project.monthlyLimit ? ' 이상' : ''), count, percent(count, people)];
  });
  return {
    name: '심사관별 월 의뢰 분포', columns: ['1인당 월 의뢰', months.length > 1 ? '월별 인원 합계' : '참여 인원', '비율'],
    rows, total: ['전체', people, percent(people,people)],
  };
}
