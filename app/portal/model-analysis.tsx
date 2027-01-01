import { useMemo, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import type { modelAnalysis } from '@/app/lib/portal/model-analysis';
import { Empty, modelText, problem, useData, usePortal } from './common';
import { Grid } from './statistics-grid';
import { countText, detailTables, durationText, percent, rateText, type Stats, type Table } from './statistics-report';
import './model-analysis.css';

export type ModelAnalysisData = Awaited<ReturnType<typeof modelAnalysis>>;
type Model = ModelAnalysisData['models'][number];
type Pair = ModelAnalysisData['pairs'][number];
type Version = ModelAnalysisData['versions'][number];
const labels = {
  pairs: '동일 의뢰 비교', models: '모델별 성과', scores: '점수 분포', versions: '프롬프트 버전', ranks: '문헌 순위',
};
type View = keyof typeof labels;
const pairId = (p: Pair) => JSON.stringify([p.a.model, p.b.model]);
const ratio = (n: number, total: number) => total ? n.toLocaleString('ko-KR') + ' / ' + total.toLocaleString('ko-KR') : '—';
const share = (n: number, total: number) => total ? rateText(n, total) : '—';
const score = (m: Pick<Model, 'points' | 'ratings'>) => m.ratings ? (m.points / m.ratings).toFixed(2) + '점' : '—';
const speed = (m: Model) => m.timed ? m.hours / m.timed : undefined;
const columns = ['인용 의뢰 비율', '인용률', '인용 / 확정 문헌', '품질점수 평균', '평균 첫 납품 시간'];
const performance = (m: Model) => [
  share(m.used, m.decided), percent(m.cited, m.confirmed), ratio(m.cited, m.confirmed), score(m), durationText(speed(m) ?? null),
];

function modelLabels(models: Model[]) {
  const names = models.map(m => modelText(m.model));
  return (m: Pick<Model, 'model'>) => {
    const name = modelText(m.model);
    return names.indexOf(name) === names.lastIndexOf(name) ? name : m.model;
  };
}

function combined(p: Pair) {
  const decided = p.matched - p.unresolved;
  const used = p.onlyA + p.onlyB + p.both;
  const extra = Math.min(p.onlyA, p.onlyB);
  const gain = decided ? (extra ? '+' : '') + (100 * extra / decided).toFixed(1) + '%p' : '—';
  return { decided, used, extra, gain };
}

function performanceTable(name: string, items: (Model | Version)[], label: ReturnType<typeof modelLabels>,
  mode: 'pair' | 'models' | 'versions'): Table {
  const head = mode === 'pair' ? [] : mode === 'models' ? ['작업', '납품', '평가'] : ['프롬프트 버전', '모델 버전', '평가'];
  const rows = items.map(m => {
    const cells = mode === 'pair' ? [] : 'promptVersion' in m
      ? [m.promptVersion || '—', m.modelVersion || '—', m.evaluated] : [m.jobs, m.delivered, m.evaluated];
    return [label(m), ...cells, ...performance(m)];
  });
  return {
    name, columns: ['AI 모델', ...head, ...columns], rows,
    sortValues: new Map(rows.map((row, i) => [row, [...Array(row.length - 1).fill(undefined), speed(items[i])]])),
  };
}

function tables(data: ModelAnalysisData) {
  const label = modelLabels(data.models);
  const models = performanceTable('모델별 인용·납품 성과', data.models, label, 'models');
  const versions = performanceTable('프롬프트별 인용·납품 성과', data.versions, label, 'versions');
  const ranks: Table = {
    name: 'AI 모델별 문헌 순위', columns: ['AI 모델', '문헌 순위', '평가 문헌', '인용률', '인용 / 확정 문헌', '품질점수 평균'],
    rows: data.ranks.map(r => [label(r), r.rank + '위', r.ratings, percent(r.cited, r.confirmed), ratio(r.cited, r.confirmed), score(r)]),
  };
  return { models, versions, ranks };
}

export function modelAnalysisTables(data: ModelAnalysisData): Table[] {
  const label = modelLabels(data.models);
  const comparison: Table = {
    name: '동일 의뢰 결합 효과',
    columns: ['모델 A', '모델 B', '공동 배정', '양쪽 평가', '인용 미확정', '인용 확정', 'A만 인용', '양쪽 인용', 'B만 인용',
      '모두 미인용', '결합 인용 의뢰 비율', '우수 단일 모델 대비', '추가 인용 의뢰', '공통 문헌', '전체 고유 문헌', '문헌 중복률', '공통 인용 문헌'],
    rows: data.pairs.map(p => {
      const { decided, used, extra, gain } = combined(p);
      return [label(p.a), label(p.b), p.eligible, p.matched, p.unresolved, decided,
        p.onlyA, p.both, p.onlyB, p.neither, percent(used, decided), gain, decided ? extra : '—',
        p.shared, p.distinct, percent(p.shared, p.distinct), p.sharedCited];
    }),
  };
  const matched: Table = {
    name: '동일 의뢰 인용·납품 성과',
    columns: ['AI 모델', '비교 모델', '양쪽 평가', '인용 의뢰 확정', '평가 문헌', '시간 집계', ...columns],
    rows: data.pairs.filter(p => p.matched).flatMap(p => [p.a, p.b].map(m => [
      label(m), label(m === p.a ? p.b : p.a), p.matched, m.decided, m.ratings, m.timed, ...performance(m),
    ])),
  };
  const { models, versions, ranks } = tables(data);
  return [comparison, matched, models, versions, ranks].filter(t => t.rows.length);
}

function PairComparison({ pair: p, label }: { pair: Pair; label: ReturnType<typeof modelLabels> }) {
  const { decided, used, extra, gain } = combined(p);
  const baseline = p.onlyA === p.onlyB ? '각 모델' : label(p.onlyA > p.onlyB ? p.a : p.b);
  const groups = [
    [label(p.a) + '만 인용', p.onlyA], ['양쪽 모두 인용', p.both], [label(p.b) + '만 인용', p.onlyB], ['모두 미인용', p.neither],
  ] as const;
  const table = useMemo(() => performanceTable('동일 의뢰 모델별 성과', [p.a, p.b], label, 'pair'), [p, label]);
  if (!p.matched) return <Empty>두 모델에 배정된 {countText(p.eligible)} 중 양쪽 평가가 완료된 의뢰가 없습니다.</Empty>;
  return <>
    <dl className="pp-delivery-kpis" aria-label="동일 의뢰 비교 요약">
      <div><dt>양쪽 평가 완료 {p.matched < 10 && <small className="pp-model-sample">표본 10건 미만</small>}</dt><dd>{countText(p.matched)}</dd>
        <dd>공동 배정 {countText(p.eligible)} 중</dd></div>
      <div title="인용 여부가 확정된 의뢰 중 한 모델 이상에서 인용한 의뢰의 비율"><dt>결합 인용 의뢰 비율</dt><dd>{percent(used, decided)}</dd>
        <dd>{decided ? ratio(used, decided) + '건' : '인용 여부 미확정'}</dd></div>
      <div title="두 모델의 결합 비율과 더 높은 단일 모델의 인용 의뢰 비율 차이"><dt>단일 모델 대비 증가</dt><dd>{gain}</dd>
        <dd>{decided ? baseline + ' 대비 ' + countText(extra) + ' 추가' : '인용 여부 미확정'}</dd></div>
      <div><dt>문헌 중복률</dt><dd>{percent(p.shared, p.distinct)}</dd>
        <dd>공통 / 전체 고유 문헌 {ratio(p.shared, p.distinct)}</dd></div>
    </dl>
    <div className="pp-model-comparison">
      <div className="pp-model-basis">
        <strong>의뢰별 인용 결과</strong>
        <span>확정 {countText(decided)}{p.unresolved > 0 && ' · 미확정 ' + countText(p.unresolved)}</span>
        <span title="동일 의뢰에서 두 모델이 모두 인용한 같은 문헌">공통 인용문헌 {p.sharedCited.toLocaleString('ko-KR')}개</span>
      </div>
      {decided > 0 && <>
        <div className="pp-model-stack" aria-hidden="true">
          {groups.map(([name, value]) => <span key={name} style={{ width: value / decided * 100 + '%' }} />)}
        </div>
        <dl className="pp-model-breakdown">
          {groups.map(([name, value]) => <div key={name}>
            <dt>{name}</dt><dd>{percent(value, decided)} <small>({countText(value)})</small></dd>
          </div>)}
        </dl>
      </>}
    </div>
    <Grid table={table} />
  </>;
}

function Analysis({ stats, all, data }: { stats: Stats; all: boolean; data: ModelAnalysisData }) {
  const [selected, select] = useState<View>(data.pairs.some(p => p.matched) ? 'pairs' : 'models');
  const [choice, choose] = useState('');
  const pair = data.pairs.find(p => pairId(p) === choice) ?? data.pairs[0];
  const label = useMemo(() => modelLabels(data.models), [data.models]);
  const views = (Object.keys(labels) as View[]).filter(view => {
    if (view === 'pairs') return !!pair;
    if (view === 'versions') return data.versions.some(v => v.promptVersion || v.modelVersion);
    if (view === 'ranks' || view === 'scores') return !!data.ranks.length;
    return true;
  });
  const view = views.includes(selected) ? selected : 'models';
  const grids = useMemo(() => ({ ...tables(data), scores: detailTables(stats, all, 'model').distribution }), [data, stats, all]);
  return <section className="pp-stat-panel pp-model-analysis" aria-label="AI 모델 비교">
    <header>
      <div className="pp-stat-switch" role="group" aria-label="모델 분석 기준">
        {views.map(key => <button type="button" key={key} aria-pressed={key === view}
          onClick={() => select(key)}>{labels[key]}</button>)}
      </div>
      {view === 'pairs' && (data.pairs.length > 1 ? <span className="pp-stat-picker">
        <select aria-label="모델 조합" value={pairId(pair)} onChange={event => choose(event.target.value)}>
          {data.pairs.map(p => <option key={pairId(p)} value={pairId(p)}>{label(p.a)} · {label(p.b)} ({countText(p.matched)})</option>)}
        </select>
        <AppIcon name="arrow-down2" size={17} />
      </span> : <span>{label(pair.a)} · {label(pair.b)}</span>)}
      <h2 className="pp-stat-print">{labels[view]}{view === 'pairs' && ' · ' + label(pair.a) + ' · ' + label(pair.b)}</h2>
    </header>
    {view === 'pairs' ? <PairComparison pair={pair} label={label} />
      : <Grid key={view} table={grids[view]} />}
  </section>;
}

export function ModelAnalysis({ stats, filter, all }: { stats: Stats; filter: string; all: boolean }) {
  const { bureau, revision, refresh } = usePortal();
  const { data, error } = useData<ModelAnalysisData>(bureau, '/stats/monthly?detail=model-analysis&' + filter, revision);
  if (error) return <div role="alert" className="pp-hint pp-alert">{problem(error)} <button type="button" onClick={refresh}>다시 시도</button></div>;
  if (!data) return <div role="status" className="pp-stat-loading">모델별 성과 집계 중</div>;
  return <Analysis stats={stats} all={all} data={data} />;
}
