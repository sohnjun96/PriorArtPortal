import type { DeliveryDay, DeliveryMetrics } from '@/app/lib/portal/delivery-stats';
import type { ParticipationMonth } from '@/app/lib/portal/stats';
import { compareValues, sortFeatures } from './table-sorting';
import { modelText } from './common';
import type { NoticeCounts, NoticeReason } from '@/app/lib/portal/notice-stats';
import type { UsageBand } from '@/app/lib/portal/usage-analysis';

type ApplicationCounts = { applications: number; deliveredApplications: number; evaluatedApplications: number };
export type Progress = ApplicationCounts & {
  requests: number; jobs: number; delivered: number; evaluated: number; failed: number; complete: number;
  participants: number; inProgress: number; partial: number; fullyDelivered: number;
  evaluating: number; documents: number; utilized: number;
};
type Division = Progress & { bureau: string; division: string };
type Count = { ratings: number; cited: number; confirmed: number; avgScore: number | null };
export const scoreBands = [
  { key: 'higher', label: '우수', range: '4~5점', scores: [5, 4] },
  { key: 'equal', label: '보통', range: '3점', scores: [3] },
  { key: 'lower', label: '미흡', range: '1~2점', scores: [2, 1] },
] as const;
export type ScoreBand = typeof scoreBands[number];
type Scores = Record<ScoreBand['key'], number> & { points: number; ratings: number };
export type Stats = Progress & {
  asOf: string; month: string | null;
  participation?: ParticipationMonth[];
  delivery: DeliveryMetrics & { daily: DeliveryDay[] };
  noticeStats: { total: NoticeCounts; models: (NoticeCounts & { model: string })[]; targets:number; familyTargets:number; waiting:number; retryable:number; awaiting:number };
  divisions?: Division[];
  divisionPerformance?: (Performance & Pick<Division, 'bureau' | 'division'>)[];
  cpcPerformance?: (Performance & { cpc4: string })[];
  bureauPerformance?: (Performance & { bureau: string })[];
  accounts?: (Division & { examiner: string })[];
  versions: (Count & { model: string; modelVersion: string; methodVersion: string; requests: number; utilized: number })[];
  models: (ApplicationCounts & Count & Scores & { delivery?: DeliveryMetrics; model: string; jobs: number; documents: number; delivered: number; evaluated: number; utilized: number; avgHours: number | null })[];
  ranks: (Count & { rank: number })[];
  paired: (Count & { model: string; peer: string; matched: number; eligible: number; utilized: number })[];
};
export type SectionStats = Pick<Stats, keyof Progress | 'month' | 'asOf'> & Partial<Stats>;

// Shared table builders also construct inactive tables. Give them empty inputs
// for omitted sections. Full workbook exports always fetch a complete report.
export function screenStats(data: SectionStats): Stats {
  return {
    models: [], ranks: [], versions: [], paired: [],
    delivery: { participants: 0, timed: 0, expectedHours: null, averageHours: null, daily: [] },
    noticeStats: {
      targets: 0, familyTargets: 0, waiting: 0, retryable: 0, awaiting: 0, models: [],
      total: { delivered: 0, checked: 0, started: 0, full: 0, partial: 0, none: 0, unresolved: 0,
        directGrant: 0, noInventive: 0, fullMatch: 0, novelty: 0, primaryMatch: 0 },
    },
    ...data,
  };
}

export type Row = (string | number)[];
export type ModelGroup = { kind: 'division'; bureau: string; division: string } | { kind: 'cpc'; cpc4: string; primary?: boolean };
export type Table = {
  name: string; columns: string[]; rows: Row[]; total?: Row; modelGroups?: Map<Row, ModelGroup>;
  shareColumns?: string[];
  drillRows?: Map<Row, { bureau: string; division?: string }>;
  sortValues?: Map<Row, (number | undefined)[]>;
  usage?: { reasons: readonly (NoticeReason | undefined)[]; subjects: Map<Row, UsageRow> };
};

export const percent = (part: number, total: number) => total > 0 ? (part / total * 100).toFixed(1) + '%' : '—';
export const countText = (n: number) => n.toLocaleString('ko-KR') + '건';
export const rateText = (n: number, total: number) => percent(n, total) + ' (' + countText(n) + ')';
const share = (n: number, total: number) => total ? rateText(n, total) : '—';
export function rateParts(cell: string | number) {
  const match = typeof cell === 'string' && /^(\d+(?:\.\d+)?(?:%|점)) \(((?:[\d,]+ \/ )?[\d,]+건)\)(\*?)$/.exec(cell);
  return match ? { value: match[1], sample: match[2] + match[3] } : undefined;
}

const decimal = (n: number | null, unit: string) => n == null ? '—' : n.toFixed(2) + unit;
const done = (s: Progress) => percent(s.evaluatedApplications, s.applications);
const bandColumns = scoreBands.map(band => band.label + ' (' + band.range + ')');
const bandValues = (s: Scores, compact: boolean) => scoreBands.map(({ key }) =>
  !s.ratings ? '—' : compact ? rateText(s[key], s.ratings) : s[key] + ' (' + percent(s[key], s.ratings) + ')');
const levels = (s: Scores, compact: boolean) => [
  ...bandValues(s, compact),
  decimal(s.ratings ? s.points / s.ratings : null, '점'),
];
const subject = (r: Pick<Division, 'bureau' | 'division'>, all: boolean) => r.bureau.endsWith('납품 데모') ? '데모 · ' + r.division : all ? r.bureau + ' · ' + r.division : r.division;
const progress = (r: Progress) => [r.applications, r.deliveredApplications, r.deliveredApplications - r.evaluatedApplications, r.evaluatedApplications, done(r)];
const progressColumns = ['의뢰', '납품 완료', '평가 대기', '평가 완료', '완료율'];
const qualityColumns = ['인용 의뢰 비율', '확정분 인용률', '평균 점수'];
const quality = (row: Count & { utilized: number }, evaluated: number) =>
  [percent(row.utilized, evaluated), percent(row.cited, row.confirmed), decimal(row.avgScore, '점')];
const ratio = (count: number, total: number) => total ? count + ' / ' + total : '—';
const performance = (row: Count & { utilized: number }, evaluated: number) => [
  ...quality(row, evaluated), ratio(row.utilized, evaluated), ratio(row.cited, row.confirmed), row.ratings,
];

export const unknownBasis = (r:NoticeCounts) => r.full - r.directGrant - r.noInventive - r.fullMatch;
export const classified = (r?: NoticeCounts) => r ? r.full + r.partial + r.none : 0;
export const usageTitle = '통지서 활용률';
export const noticeLabels = {
  started: '착수', classified: '판정', used: usageTitle, full: '전부활용', partial: '일부활용', none: '미활용', unresolved: '미판정',
  directGrant: '착수등록', noInventive: '진보성 미통지', fullMatch: '진보성 통지', basis: '구분 미확인',
  novelty: '신규성 부정', primaryMatch: '주인용발명',
} satisfies Record<NoticeReason, string>;

export function noticeCount(r: NoticeCounts | undefined, reason: NoticeReason) {
  if (!r) return 0;
  if (reason === 'classified') return classified(r);
  if (reason === 'used') return r.full + r.partial;
  return reason === 'basis' ? unknownBasis(r) : r[reason];
}

const usageReasons = ['started', 'full', 'partial', 'none', 'unresolved', 'novelty', 'primaryMatch'] as const;
const cpcUsageReasons = ['used', 'full', 'partial', 'none', 'started', 'unresolved', 'novelty', 'primaryMatch'] as const;
export const inspectionReasons = ['started', 'full', 'directGrant', 'noInventive', 'fullMatch',
  'partial', 'none', 'novelty', 'primaryMatch', 'unresolved'] as const;

function noticeTable(stats: Stats['noticeStats'], compact: boolean): Table {
  const counts = (r: NoticeCounts) => {
    const grades = [r.full, r.partial, r.none];
    const details = [r.directGrant,r.noInventive,r.fullMatch];
    const citations = [r.novelty,r.primaryMatch];
    const decided = classified(r);
    const rate = (n:number) => percent(n,decided);
    const citationRate = (n:number) => percent(n,r.started);
    return compact
      ? inspectionReasons.map(key => key === 'started' || key === 'unresolved' ? r[key]
          : share(r[key], key === 'novelty' || key === 'primaryMatch' ? r.started : decided))
      : [r.delivered,r.checked,r.started,...grades,r.unresolved,...grades.map(rate),
        ...details,unknownBasis(r),...citations,...details.map(rate),...citations.map(citationRate)];
  };
  const details = ['착수등록','진보성 미통지',compact ? noticeLabels.fullMatch : '전부활용'];
  return {
    name: usageTitle,
    columns: compact ? ['AI 모델','착수 건수','합계',...details,'일부활용률','미활용률','신규성 부정','주인용발명','미판정']
      : ['AI 모델','납품 의뢰','심사이력 확인','착수 건수','전부활용 합계','일부활용','미활용','미판정',
        '전부활용률','일부활용률','미활용률',...details,'세부 구분 미확인','신규성 부정','주인용발명',
        '착수등록률','진보성 미통지율','전부활용률(진보성 통지)','신규성 부정률','주인용발명 활용률'],
    rows: stats.models.map(m => [modelText(m.model), ...counts(m)]),
    total: ['AI 전체', ...counts(stats.total)],
  };
}

export function scoreTotals(models: Stats['models']) {
  return models.reduce((total, m) => ({
    higher: total.higher + m.higher, equal: total.equal + m.equal, lower: total.lower + m.lower,
    points: total.points + m.points, ratings: total.ratings + m.ratings,
    cited: total.cited + m.cited, confirmed: total.confirmed + m.confirmed,
  }), { higher: 0, equal: 0, lower: 0, points: 0, ratings: 0, cited: 0, confirmed: 0 });
}

type Performance = ApplicationCounts & Count & Scores & { delivery?: DeliveryMetrics; notice?: NoticeCounts };
export type PerformanceRow = Performance & { name: string; model?: string; bureau?: string; modelGroup?: ModelGroup };
export type UsageRow = Pick<PerformanceRow, 'name' | 'notice' | 'model' | 'bureau' | 'modelGroup'> & { scoreBand?: UsageBand };
export type UsageSelection = { row: UsageRow; reason: NoticeReason };
export type QualitySelection = { row: PerformanceRow; metric: 'citation' | 'score'; band?: ScoreBand };
export type ReportSelection = UsageSelection | QualitySelection;
export type OpenReport = (selection: ReportSelection) => void;
export type OpenUsage = (selection: UsageSelection) => void;
export const bureauLabel = (bureau: string) => bureau.endsWith('납품 데모') ? '데모' : bureau;
export const breakdownLabels = { model: 'AI 종류', bureau: '심사국', division: '심사과', cpc: 'CPC 서브클래스' };
export type Breakdown = keyof typeof breakdownLabels;

export function qualityMetric({ row, metric }: QualitySelection) {
  const { avgScore, cited, confirmed, ratings } = row;
  if (metric === 'score') return {
    label: '품질점수', value: decimal(avgScore, '점'), sample: ratings.toLocaleString('ko-KR') + '개 문헌',
  };
  return {
    label: '인용률', value: percent(cited, confirmed),
    sample: confirmed ? cited.toLocaleString('ko-KR') + ' / ' + confirmed.toLocaleString('ko-KR') : '미확정 ' + countText(ratings),
  };
}

export function scoreSelectionLabel(selected: readonly number[]) {
  const grade = scoreBands.find(({ scores }) => scores.length === selected.length && scores.every(n => selected.includes(n)));
  return grade?.label ?? (selected.length === 1 ? selected[0] + '점 문헌' : '선택 문헌');
}

// Distinct model IDs can share a display name (e.g. chatgpt and ChatGPT).
export function performanceRowKey(group: Breakdown, row: PerformanceRow) {
  return JSON.stringify([group, row.model ?? row.modelGroup ?? row.bureau]);
}

// Drill down with the original identifiers, not the labels shown in the report.
export function performanceScope(row: UsageRow, filter: string) {
  const params = new URLSearchParams(filter);
  if (row.scoreBand) params.set('scoreBand', row.scoreBand);
  if (row.modelGroup?.kind === 'division') {
    params.set('division', row.modelGroup.division);
    // Only multi-bureau reports (including demo rows) need the additional admin-only scope.
    if (params.has('all') || params.has('includeDemo')) params.set('drillBureau', row.modelGroup.bureau);
  } else if (row.modelGroup?.kind === 'cpc') params.set('cpc4', row.modelGroup.cpc4);
  else if (row.bureau) params.set('drillBureau', row.bureau);
  const month = params.get('month');
  const bureau = params.get('drillBureau');
  const model = row.model || params.get('model');
  const cpc4 = params.get('cpc4');
  const context = [bureau && bureauLabel(bureau), params.get('division'), cpc4 && 'CPC ' + cpc4, model && modelText(model)].filter(Boolean);
  const subject = context.length ? context.join(' · ') : row.name;
  const period = month ? month.slice(0, 4) + '년 ' + Number(month.slice(5)) + '월' +
    (params.get('span') ? '까지 ' + params.get('span') + '개월' : '') : '전체 기간';
  const caption = [subject, row.scoreBand && context.length && row.name, period, params.get('subclass'),
    params.get('modelVersion') && '모델 ' + params.get('modelVersion'),
    params.get('promptVersion') && '프롬프트 ' + params.get('promptVersion'), params.get('examiner'),
    params.get('cpc') && 'CPC ' + params.get('cpc')].filter(Boolean).join(' · ');
  return { params, caption };
}

export function breakdowns(s: Stats, only?: 'division' | 'model'): Breakdown[] {
  if (only) return [only];
  if (s.bureauPerformance) return ['model', 'bureau'];
  if (s.divisionPerformance) return ['model', 'division'];
  return ['model'];
}

export function performanceRows(s: Stats, all: boolean, group: Breakdown) {
  const scores = scoreTotals(s.models);
  const total: PerformanceRow = {
    name: '전체', delivery: s.delivery, applications: s.applications, deliveredApplications: s.deliveredApplications, evaluatedApplications: s.evaluatedApplications,
    ...scores, avgScore: scores.ratings ? scores.points / scores.ratings : null, notice: s.noticeStats.total,
  };
  let rows: PerformanceRow[];
  if (group === 'bureau') {
    rows = (s.bureauPerformance ?? []).map(b => ({ ...b, name: bureauLabel(b.bureau) }));
  } else if (group === 'division') {
    rows = (s.divisionPerformance ?? []).map(d => ({
      ...d, name: subject(d, all), modelGroup: { kind: 'division', bureau: d.bureau, division: d.division },
    }));
  } else if (group === 'cpc') {
    rows = (s.cpcPerformance ?? []).map(c => ({ ...c, name: c.cpc4, modelGroup: { kind: 'cpc', cpc4: c.cpc4 } }));
  } else {
    const notices = new Map(s.noticeStats.models.map(m => [m.model, m]));
    rows = s.models.map(m => ({ ...m, name: modelText(m.model), notice: notices.get(m.model) }));
  }
  return { rows, total };
}

export function performanceTable(s: Stats, all: boolean, group: Breakdown): Table {
  const { rows, total } = performanceRows(s, all, group);
  const label = breakdownLabels[group];
  function values(row: PerformanceRow) {
    const n = row.notice;
    const grades = [n?.full ?? 0, n?.partial ?? 0, n?.none ?? 0];
    return [row.name, row.applications, row.deliveredApplications, row.evaluatedApplications, row.cited, row.confirmed, percent(row.cited, row.confirmed),
      row.ratings, decimal(row.avgScore, '점'), ...bandValues(row, false),
      n?.started ?? 0, ...grades, n?.unresolved ?? 0, ...grades.map(v => percent(v, classified(n))),
      n?.novelty ?? 0, n?.primaryMatch ?? 0];
  }
  return {
    name: label + '별 성과', columns: [label, '조사 의뢰', '납품 완료', '평가 완료', '인용 문헌', '확정 문헌', '인용률',
      '평가 문헌', '품질점수 평균', ...bandColumns, '착수', '전부활용', '일부활용', '미활용', '미판정', '전부활용률', '일부활용률', '미활용률',
      '신규성 부정', '주인용발명'],
    rows: rows.map(values), total: values(total),
  };
}

function groupedTable(label: string, title: string, columns: string[], entries: { row: PerformanceRow; cells: Row }[],
  total?: Row, notices?: { reasons: readonly NoticeReason[]; total: PerformanceRow }): Table {
  // Keep the original identifiers with each row through sorting, independent of its display label.
  const modelGroups = new Map<Row, ModelGroup>();
  const usage = notices && { reasons: notices.reasons, subjects: new Map<Row, UsageRow>() };
  if (total && notices) usage?.subjects.set(total, notices.total);
  const rows = entries.map(({ row, cells }) => {
    const result = [row.name, ...cells];
    if (row.modelGroup) modelGroups.set(result, row.modelGroup);
    usage?.subjects.set(result, row);
    return result;
  });
  return { name: label + '별 ' + title, columns: [label, ...columns], rows, total, modelGroups, usage };
}

export function durationText(hours: number | null) {
  if (hours == null) return '—';
  if (hours < 1/60) return '1분 미만';
  if (hours < 1) return Math.round(hours * 60) + '분';
  if (hours < 24) return Number(hours.toFixed(1)) + '시간';
  return Number((hours / 24).toFixed(1)) + '일';
}

export function perExaminer(row: ApplicationCounts & { delivery?: DeliveryMetrics }) {
  return row.delivery?.participants ? (row.applications / row.delivery.participants).toFixed(1) + '건' : '—';
}

export function deliveryTable(s: Stats, all: boolean, group: Breakdown, mode: 'overview' | 'detail' | 'export', nameLabel?: string): Table {
  const { rows, total } = performanceRows(s, all, group);
  const label = nameLabel ?? (group === 'model' && mode !== 'overview' ? 'AI 모델' : breakdownLabels[group]);
  const detail = mode !== 'overview';
  const headings = ['조사 의뢰', '납품 완료', '납품 대기', '납품률', '예상 기간', '평균 기간', '1인당 의뢰'];
  if (detail) headings.push('평가 완료', '평가율');
  if (mode === 'export') headings.push('참여 심사관', '기간 집계 건수');
  function cells(row: PerformanceRow): Row {
    const { applications: requests, deliveredApplications: delivered, evaluatedApplications: evaluated, delivery } = row;
    const result = [requests, delivered, requests - delivered, percent(delivered, requests),
      durationText(delivery?.expectedHours ?? null), durationText(delivery?.averageHours ?? null), perExaminer(row)];
    if (detail) result.push(evaluated, percent(evaluated, delivered));
    if (mode === 'export') result.push(delivery?.participants ?? '—', delivery?.timed ?? '—');
    return result;
  }
  const table = groupedTable(label, '납품 현황', headings, rows.map(row => ({ row, cells: cells(row) })),
    [total.name, ...cells(total)]);
  // Retain the underlying durations through unit changes, rounding and sorting.
  table.sortValues = new Map();
  table.drillRows = new Map();
  table.rows.forEach((cells, index) => {
    const r = rows[index];
    const d = r.delivery;
    table.sortValues!.set(cells, [undefined, r.applications, r.deliveredApplications,
      r.applications - r.deliveredApplications, r.deliveredApplications / r.applications,
      d?.expectedHours ?? undefined, d?.averageHours ?? undefined,
      d?.participants ? r.applications / d.participants : undefined]);
    if (mode === 'overview' && r.bureau && (group === 'bureau' || r.modelGroup?.kind === 'division')) {
      table.drillRows!.set(cells, { bureau: r.bureau, division: r.modelGroup?.kind === 'division' ? r.modelGroup.division : undefined });
    }
  });
  return table;
}

export function detailTables(s: Stats, all: boolean, group: 'model' | 'division') {
  const { rows, total } = performanceRows(s, all, group);
  const label = group === 'model' ? 'AI 모델' : breakdownLabels[group];
  const table = (title: string, columns: string[], cells: (row: PerformanceRow) => Row, reasons?: readonly NoticeReason[]) =>
    groupedTable(label, title, columns, rows.map(row => ({ row, cells: cells(row) })), [total.name, ...cells(total)],
      reasons && { reasons, total });
  const evaluation = deliveryTable(s, all, group, 'detail');
  const distribution = table('문헌 점수 분포',
    ['평가 문헌', '인용률', '인용 / 확정 문헌', ...bandColumns, '품질점수 평균'],
    r => [r.ratings, percent(r.cited, r.confirmed), ratio(r.cited, r.confirmed),
      ...bandValues(r, true), decimal(r.avgScore, '점')]);
  const usage = table(usageTitle, usageReasons.map(key => noticeLabels[key]), r =>
    usageReasons.map(key => {
      const n = noticeCount(r.notice, key);
      return key === 'full' || key === 'partial' || key === 'none' ? share(n, classified(r.notice)) : n;
    }), usageReasons);
  return { evaluation, distribution, usage };
}

type CpcMetric = 'score' | 'citation' | 'usage';

export function cpcMetrics(s: Stats) {
  const { rows, total } = performanceRows(s, false, 'cpc');
  function metric(key: CpcMetric, title: string, basis: string, columns: string[],
    measure: (row: PerformanceRow) => { fraction: number; value: string; cells: Row } | null) {
    // Filter each metric independently. A measured zero is a valid result.
    const readings = rows.flatMap(row => {
      const result = measure(row);
      return result ? [{ row, ...result }] : [];
    });
    const entries = readings.filter(r => r.row.name !== '미분류').sort((a, b) => b.fraction - a.fraction);
    const points = entries.map(({ row, fraction, value }) => ({ cpc4: row.name, fraction, value }));
    const overall = measure(total);
    const caption = entries.length === readings.length ? '전체' : '전체 (미분류 포함)';
    const table = groupedTable(breakdownLabels.cpc, title, [title, ...columns], entries,
      overall ? [caption, ...overall.cells] : undefined, key === 'usage' ? { reasons: cpcUsageReasons, total } : undefined);
    return { key, title, basis, points, table };
  }
  return [
    metric('score', '품질점수 평균', '5점 만점', ['평가 문헌', ...bandColumns], r => {
      if (!r.ratings || r.avgScore == null) return null;
      const value = decimal(r.avgScore, '점');
      return { fraction: r.avgScore / 5, value, cells: [value, r.ratings, ...bandValues(r, true)] };
    }),
    metric('citation', '인용률', '인용 / 확정 문헌', ['인용 / 확정 문헌', '평가 문헌'], r => {
      if (!r.confirmed) return null;
      const value = percent(r.cited, r.confirmed);
      return { fraction: r.cited / r.confirmed, value, cells: [value, ratio(r.cited, r.confirmed), r.ratings] };
    }),
    metric('usage', usageTitle, '전부활용률 + 일부활용률',
      cpcUsageReasons.slice(1).map(key => noticeLabels[key]), r => {
        const n = r.notice;
        const count = classified(n);
        if (!n || !count) return null;
        const used = noticeCount(n, 'used');
        return { fraction: used / count, value: percent(used, count),
          cells: [...[used, n.full, n.partial, n.none].map(v => rateText(v, count)),
            n.started, n.unresolved, n.novelty, n.primaryMatch] };
      }),
  ];
}

export function cpcChartGroups(metrics: ReturnType<typeof cpcMetrics>) {
  // The tables rank different sets of subclasses. Join the series by code, never by rank.
  const groups = new Map<string, { key: CpcMetric; title: string; fraction: number; value: string }[]>();
  for (const { key, title, points } of metrics) {
    for (const { cpc4, fraction, value } of points) {
      const group = groups.get(cpc4) ?? [];
      group.push({ key, title, fraction, value });
      groups.set(cpc4, group);
    }
  }
  return Array.from(groups, ([cpc4, points]) => ({ cpc4, points })).sort((a, b) => a.cpc4.localeCompare(b.cpc4));
}

// A missing result leaves a gap in the line. Keep measured zeroes on the axis.
export function cpcSeries(groups: ReturnType<typeof cpcChartGroups>, key: CpcMetric) {
  return groups.map(({ points }) => {
    const point = points.find(p => p.key === key);
    return point ? point.fraction * (key === 'score' ? 5 : 100) : null;
  });
}

export const outcomes = ['full', 'partial', 'none'] as const;
export type PerformanceSection = 'evaluation' | 'usage';

export function performanceGridOptions(rows: PerformanceRow[], group: Breakdown, section: PerformanceSection, nameLabel = breakdownLabels[group]) {
  const column = (id: string, header: string, accessorFn: (row: PerformanceRow) => string | number | undefined) => ({
    id, header, accessorFn, sortFn: compareValues, sortUndefined: 'last' as const, sortDescFirst: id !== 'name',
  });
  // Compare the actual rates, including measured zeroes, before formatting and rounding.
  const rate = (n: number, total: number) => total ? n / total : undefined;
  const metrics = section === 'evaluation' ? [
    column('citation', '인용률', row => rate(row.cited, row.confirmed)),
    ...scoreBands.map(band => column(band.key, band.label + ' (' + band.range + ')', row => rate(row[band.key], row.ratings))),
    column('score', '평균', row => row.avgScore ?? undefined),
  ] : [
    column('started', noticeLabels.started, row => noticeCount(row.notice, 'started')),
    ...outcomes.map(key => column(key, noticeLabels[key], row => rate(noticeCount(row.notice, key), classified(row.notice)))),
    column('novelty', noticeLabels.novelty, row => noticeCount(row.notice, 'novelty')),
    column('primaryMatch', noticeLabels.primaryMatch, row => noticeCount(row.notice, 'primaryMatch')),
  ];
  return {
    features: sortFeatures, data: rows, enableSortingRemoval: false, enableMultiSort: false,
    getRowId: (row: PerformanceRow) => performanceRowKey(group, row),
    columns: [column('name', nameLabel, row => row.name), ...metrics],
  };
}

export function gridOptions({ rows, columns, sortValues }: Pick<Table, 'rows' | 'columns' | 'sortValues'>) {
  return {
    features: sortFeatures, data: rows, enableSortingRemoval: false, enableMultiSort: false,
    columns: columns.map((header, index) => ({
      id: String(index), header,
      accessorFn: (row: Row) => {
        const numeric = sortValues?.get(row)?.[index];
        if (numeric != null) return numeric;
        const value = row[index];
        if (value === '—') return undefined;
        // Sort the percentage independently of the parenthesized sample size.
        return typeof value === 'string' && (/^\d+(?:\.\d+)?(?:%|점|시간|위)$/.test(value) || rateParts(value))
          ? parseFloat(value) : value;
      },
      sortFn: compareValues, sortUndefined: 'last' as const,
      sortDescFirst: index !== 0 && !['비교 모델', '모델 버전', '프롬프트 버전', '상태'].includes(header),
    })),
  };
}

export function reportTables(s: Stats, all: boolean, display: 'screen' | 'export' = 'export') {
  const compact = display === 'screen';
  const groupCounts = (r: Progress) => compact ? progress(r) : [r.participants, ...progress(r)];
  const accountCounts = (r: Progress) => compact ? progress(r) : [...progress(r), r.jobs, r.delivered, r.evaluated];
  const totals = scoreTotals(s.models);
  return {
    groups: {
      name: '심사과별 진행',
      columns: compact ? ['심사과', ...progressColumns] : ['심사과', '참여 심사관', ...progressColumns],
      rows: (s.divisions ?? []).map(r => [subject(r, all), ...groupCounts(r)]),
      total: ['전체', ...groupCounts(s)],
    },
    performance: compact ? {
      name: 'AI 모델별 성과',
      columns: ['AI 모델', ...qualityColumns, '인용 / 평가 의뢰', '인용 / 확정 문헌', '평가 문헌'],
      rows: s.models.map(m => [modelText(m.model), ...performance(m, m.evaluated)]),
      // A request can have several models. Only count it once in the overall utilization rate.
      total: ['전체', ...performance({ ...totals, utilized: s.utilized, avgScore: totals.ratings ? totals.points / totals.ratings : null }, s.complete)],
    } : {
      name: '조사 방식별 평가',
      columns: ['AI 모델', '문헌 수', '인용 수', '확정분 인용률', '인용 의뢰 비율'],
      rows: s.models.map(m => [modelText(m.model), m.documents, m.cited, percent(m.cited, m.confirmed), percent(m.utilized, m.evaluated)]),
      total: ['전체', s.documents, totals.cited, percent(totals.cited, totals.confirmed), percent(s.utilized, s.complete)],
    },
    notices: noticeTable(s.noticeStats, compact),
    distribution: {
      name: compact ? '문헌 점수 분포' : '문헌 품질 점수 분포',
      columns: ['AI 모델', ...bandColumns, compact ? '평균' : '평균 점수'],
      rows: s.models.map(m => [modelText(m.model), ...levels(m, compact)]),
      total: ['전체', ...levels(totals, compact)],
    },
    accounts: {
      name: compact ? '심사관별 진행' : '계정별 진행',
      columns: compact ? ['심사과', '심사관 ID', ...progressColumns] : ['심사과', '심사관 ID', ...progressColumns, 'AI 작업', '납품한 보고서', '평가한 보고서'],
      rows: (s.accounts ?? []).map(r => [subject(r, all), r.examiner, ...accountCounts(r)]),
      total: ['전체', s.participants + '명', ...accountCounts(s)],
    },
    models: compact ? {
      name: 'AI 작업 현황',
      columns: ['AI 모델', '작업', '미납품', '납품 완료', '평가 대기', '평가 완료', '평균 처리시간'],
      rows: s.models.map(m => [modelText(m.model), m.jobs, m.jobs - m.delivered, m.delivered, m.delivered - m.evaluated,
        m.evaluated, decimal(m.avgHours, '시간')]),
    } : {
      name: '모델별 검색 성과',
      columns: ['모델', '작업', '납품', '평가', '인용 의뢰 비율', '평가 문헌', '인용 문헌', '전체 인용률', '확정분 인용률', '평균 점수', '평균 처리시간'],
      rows: s.models.map(m => [modelText(m.model), m.jobs, m.delivered, m.evaluated, percent(m.utilized, m.evaluated),
        m.ratings, m.cited, percent(m.cited, m.ratings), percent(m.cited, m.confirmed), decimal(m.avgScore, '점'), decimal(m.avgHours, '시간')]),
    },
    paired: compact ? {
      name: '동일 의뢰 비교',
      columns: ['AI 모델', '비교 모델', ...qualityColumns, '공동 평가 의뢰', '평가 문헌'],
      rows: s.paired.filter(p => p.matched).map(p => [modelText(p.model), modelText(p.peer), ...quality(p, p.matched), p.matched, p.ratings]),
    } : {
      name: '같은 의뢰에서 모델 비교',
      columns: ['모델', '비교 상대', '공동 배정', '양쪽 평가', '제외', '평가 문헌', '확정분 인용률', '평균 점수', '인용 의뢰 비율'],
      rows: s.paired.map(p => [modelText(p.model), modelText(p.peer), p.eligible, p.matched, p.eligible - p.matched,
        p.ratings, percent(p.cited, p.confirmed), decimal(p.avgScore, '점'), percent(p.utilized, p.matched)]),
    },
    versions: compact ? {
      name: '프롬프트 버전별 성과',
      columns: ['AI 모델', '프롬프트 버전', '모델 버전', ...qualityColumns, '평가 의뢰', '평가 문헌'],
      rows: s.versions.map(v => [modelText(v.model), v.methodVersion || '—', v.modelVersion || '—', ...quality(v, v.requests), v.requests, v.ratings]),
    } : {
      name: '모델 및 프롬프트 버전별 성과',
      columns: ['모델', '모델 버전', '프롬프트 버전', '의뢰', '평가 문헌', '인용 문헌', '전체 인용률', '평균 점수', '인용 의뢰 비율', '확정분 인용률'],
      rows: s.versions.map(v => [modelText(v.model), v.modelVersion || '—', v.methodVersion || '—', v.requests, v.ratings, v.cited,
        percent(v.cited, v.ratings), decimal(v.avgScore, '점'), percent(v.utilized, v.requests), percent(v.cited, v.confirmed)]),
    },
    ranks: compact ? {
      name: '문헌 순위별 성과',
      columns: ['문헌 순위', '확정분 인용률', '평균 점수', '인용 / 확정 문헌', '평가 문헌'],
      rows: s.ranks.map(r => [r.rank + '위', percent(r.cited, r.confirmed), decimal(r.avgScore, '점'), ratio(r.cited, r.confirmed), r.ratings]),
    } : {
      name: '문헌 순위별 인용률', columns: ['문헌 순위', '평가 문헌', '인용 여부 확정', '인용 문헌', '전체 인용률', '확정분 인용률', '평균 점수'],
      rows: s.ranks.map(r => [r.rank, r.ratings, r.confirmed, r.cited, percent(r.cited, r.ratings), percent(r.cited, r.confirmed), decimal(r.avgScore, '점')]),
    },
  } satisfies Record<string, Table>;
}

export function exportTables(s: Stats, all: boolean): Table[] {
  const groups: Breakdown[] = ['model'];
  if (s.bureauPerformance) groups.push('bureau');
  if (s.divisionPerformance) groups.push('division');
  if (s.cpcPerformance) groups.push('cpc');
  const days: Table = {
    name: '일별 의뢰·납품', columns: ['날짜 (한국 시간)', '조사 의뢰', '납품 완료'],
    rows: s.delivery.daily.map(day => [day.date, day.requested, day.delivered]),
  };
  return [...groups.map(group => performanceTable(s, all, group)),
    ...groups.map(group => deliveryTable(s, all, group, 'export')), days, ...Object.values(reportTables(s, all))];
}

export const tableRows = (table: Table) => [table.columns, ...table.rows, ...(table.total ? [table.total] : [])];
