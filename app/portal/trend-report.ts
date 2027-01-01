import type { Sample, TrendData, TrendGroup, TrendPoint } from '@/app/lib/portal/trend-analysis';
import { bureauLabel, percent, type ModelGroup, type Row, type Table } from './statistics-report';

export const metrics = {
  usage: { name: '통지서 활용률', num: 'used', den: 'decided', basis: '활용 / 판정 의뢰' },
  citation: { name: '문헌 인용률', num: 'cited', den: 'confirmed', basis: '인용 / 확정 문헌' },
  score: { name: '평균 품질점수', num: 'points', den: 'ratings', basis: '평가 문헌' },
} as const;
export type Metric = keyof typeof metrics;
export const keys = Object.keys(metrics) as Metric[];
export type Axis = 'divisions' | 'cpcs';
export function measure(s: Sample, key: Metric) {
  const { num, den } = metrics[key];
  return s[den] ? s[num] / s[den] * (key === 'score' ? 1 : 100) : null;
}
export function format(n: number | null, key: Metric, signed = false) {
  if (n == null) return '—';
  const value = n.toFixed(key === 'score' ? 2 : 1);
  return (signed && Number(value) > 0 ? '+' : '') + (Number(value) === 0 ? value.replace('-', '') : value) +
    (key === 'score' ? '점' : signed ? '%p' : '%');
}
export function sampleText(s: Sample, key: Metric) {
  const { num, den } = metrics[key];
  if (!s[den]) return '';
  return (key === 'score' ? '' : s[num].toLocaleString('ko-KR') + ' / ') + s[den].toLocaleString('ko-KR') + '건';
}

function groupName(row: TrendGroup, all: boolean) {
  return row.cpc || (all ? bureauLabel(row.bureau) + ' · ' : '') + row.division;
}

export function groupTable(data: TrendData, axis: Axis, key: Metric, all: boolean): Table {
  const modelGroups = new Map<Row, ModelGroup>();
  const sortValues = new Map<Row, (number | undefined)[]>();
  const den = metrics[key].den;
  const label = axis === 'divisions' ? '심사과' : '대표 CPC';
  const groups = data[axis].filter(g => g.current[den] > 0).sort((a,b) => b.current[den] - a.current[den]);
  const comparable = !!data.baseline && groups.some(g => g.previous[den] > 0);
  const cell = (n: number | null, s: Sample) => n == null ? '—' :
    format(n,key) + ' (' + sampleText(s,key) + ')' + (s[den] < 10 ? '*' : '');
  const rows = groups.map(group => {
    const now = measure(group.current,key), before = measure(group.previous,key);
    const delta = now != null && before != null ? now - before : null;
    const row: Row = [groupName(group,all)];
    if (comparable) row.push(cell(before,group.previous));
    row.push(cell(now,group.current));
    if (comparable) row.push(format(delta,key,true));
    sortValues.set(row,comparable
      ? [undefined,before ?? undefined,now ?? undefined,delta ?? undefined]
      : [undefined,now ?? undefined]);
    modelGroups.set(row,group.cpc ? { kind:'cpc', cpc4:group.cpc, primary:true }
      : { kind:'division', division:group.division, bureau:group.bureau });
    return row;
  });
  return { name:label + '별 ' + metrics[key].name, rows, modelGroups, sortValues,
    columns: comparable ? [label, data.baseline, data.label, '증감'] : [label, data.label] };
}

export function trendTables(data: TrendData, all: boolean): Table[] {
  const series = (name: string, rows: TrendPoint[]):Table => ({
    name, columns: ['의뢰일 기준', '활용률', '활용', '판정', '문헌 인용률', '인용', '확정 문헌', '평균 품질점수', '평가 문헌'],
    rows: rows.map(p => [p.date, percent(p.used,p.decided), p.used,p.decided,percent(p.cited,p.confirmed),p.cited,p.confirmed,
      format(measure(p,'score'),'score'),p.ratings]),
  });
  const result = [series('월별 추이',data.months), series('주별 추이',data.weeks)];
  for (const axis of ['divisions','cpcs'] as const) for (const key of keys) {
    result.push(groupTable(data,axis,key,all));
  }
  return result;
}
