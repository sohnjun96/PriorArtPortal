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

export function comparison(data: TrendData, axis: Axis, key: Metric, fixed: boolean) {
  const { den } = metrics[key];
  const current = measure(data.current, key), previous = measure(data.previous, key);
  const groups = data[axis].filter(g => g.current[den] || g.previous[den]);
  const comparable = previous != null && current != null;
  // The baseline population must be fully represented. Never fill missing rates with zero.
  const available = comparable && groups.length > 1 && groups.every(g => !g.previous[den] || g.current[den] > 0);
  const adjusted = available && fixed;
  const rows = groups.map(group => {
    const now = measure(group.current, key), before = measure(group.previous, key);
    const share = group.current[den] / (data.current[den] || 1);
    const oldShare = group.previous[den] / (data.previous[den] || 1);
    const weight = adjusted ? oldShare : share;
    // Center on the previous overall mean. The contributions add up to the total change,
    // including groups that entered or left the sample.
    const contribution = comparable
      ? weight * ((now ?? previous) - previous) - oldShare * ((before ?? previous) - previous) : null;
    return { group, now, before, weight, oldShare, contribution };
  }).sort((a,b) => Math.abs(b.contribution ?? 0) - Math.abs(a.contribution ?? 0) || b.weight - a.weight);
  const result = adjusted ? rows.reduce((sum,r) => sum + (r.now ?? 0) * r.weight, 0) : current;
  return { rows, result, previous, adjusted, available, comparable };
}

function groupName(row: TrendGroup, all: boolean) {
  return row.cpc || (all ? bureauLabel(row.bureau) + ' · ' : '') + row.division;
}

export function groupTable(data: TrendData, axis: Axis, key: Metric, fixed: boolean, all: boolean): Table {
  const { rows, previous, adjusted } = comparison(data, axis, key, fixed);
  const comparable = previous != null;
  const modelGroups = new Map<Row, ModelGroup>();
  const sortValues = new Map<Row, (number | undefined)[]>();
  const den = metrics[key].den;
  const label = axis === 'divisions' ? '심사과' : '대표 CPC';
  const cell = (n: number | null, s: Sample) => n == null ? '—' :
    format(n,key) + ' (' + sampleText(s,key) + ')' + (s[den] < 10 ? '*' : '');
  const entries = rows.map(({group, before, now, oldShare, weight, contribution}) => {
    const delta = now != null && before != null ? now - before : null;
    const row: Row = [groupName(group,all)];
    if (comparable) row.push(cell(before,group.previous));
    row.push(cell(now,group.current));
    if (comparable) row.push(format(delta,key,true));
    if (comparable && !adjusted) row.push(percent(oldShare,1));
    row.push(data.current[den] ? percent(weight,1) : '—');
    if (comparable) row.push(format(contribution,key,true));
    sortValues.set(row,comparable
      ? [undefined,before ?? undefined,now ?? undefined,delta ?? undefined,...(adjusted ? [] : [oldShare]),weight,contribution ?? undefined]
      : [undefined,now ?? undefined,weight]);
    if (now != null) modelGroups.set(row,group.cpc ? { kind:'cpc', cpc4:group.cpc, primary:true }
      : { kind:'division', division:group.division, bureau:group.bureau });
    return row;
  });
  return { name:label + '별 ' + metrics[key].name + (adjusted ? ' 보정' : ''), rows:entries, modelGroups, sortValues,
    shareColumns: ['이전 비중','현재 비중','고정 비중','표본 비중'],
    columns: comparable ? [label, data.baseline, data.label, '증감', ...(adjusted ? ['고정 비중'] : ['이전 비중','현재 비중']), '변화 기여도']
      : [label, data.label, '표본 비중'] };
}

export function trendTables(data: TrendData, all: boolean): Table[] {
  const series = (name: string, rows: TrendPoint[]):Table => ({
    name, columns: ['의뢰일 기준', '활용률', '활용', '판정', '문헌 인용률', '인용', '확정 문헌', '평균 품질점수', '평가 문헌'],
    rows: rows.map(p => [p.date, percent(p.used,p.decided), p.used,p.decided,percent(p.cited,p.confirmed),p.cited,p.confirmed,
      format(measure(p,'score'),'score'),p.ratings]),
  });
  const result = [series('월별 추이',data.months), series('주별 추이',data.weeks)];
  for (const axis of ['divisions','cpcs'] as const) for (const key of keys) {
    const { result: adjusted, available, previous } = comparison(data,axis,key,true);
    const table = groupTable(data,axis,key,false,all);
    const change = previous != null && adjusted != null ? format(adjusted-previous,key,true) : '—';
    if (available) table.total = ['이전 비중 고정',format(previous,key),format(adjusted,key),change,'','',''];
    result.push({ ...table, name:table.name + ' 추이' });
  }
  return result;
}
