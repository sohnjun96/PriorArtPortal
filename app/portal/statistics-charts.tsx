import AppIcon from '@/app/components/app-icon';
import { modelText } from './common';
import { metricNames, modelComparison, percent, scoreTotals, type Metric, type Stats } from './statistics-report';

const count = (n: number) => n.toLocaleString('ko-KR');
type Totals = ReturnType<typeof scoreTotals>;

function Overview({ stats: s, totals }: { stats: Stats; totals: Totals }) {
  const metrics = [
    ['clipboard-list', '조사 의뢰', count(s.requests), '건', '심사관 ' + count(s.participants) + '명'],
    ['document-text', 'AI 납품', count(s.delivered), '건', '전체 ' + count(s.jobs) + '건'],
    ['chart-square', '평가 완료', count(s.complete), '건', percent(s.complete, s.requests)],
    ['book-open', '의뢰 활용률', percent(s.utilized, s.complete), '', s.complete ? count(s.utilized) + ' / ' + count(s.complete) + '건' : ''],
    ['receipt-search', '확정분 인용률', percent(totals.cited, totals.confirmed), '', totals.confirmed ? count(totals.cited) + ' / ' + count(totals.confirmed) + '건' : ''],
  ] as const;
  return <dl className="pp-stat-overview" aria-label="조사 요약">
    {metrics.map(([icon, label, value, unit, detail]) => <div key={label}>
      <dt><AppIcon name={icon} size={18} />{label}</dt>
      <dd><span>{value}{unit && <span>{unit}</span>}</span>{detail && <small>{detail}</small>}</dd>
    </div>)}
  </dl>;
}

const choices = Object.keys(metricNames) as Metric[];
const shortNames = { usage: '활용률', citation: '인용률', score: '평균 점수', delivery: '납품률' };

export type ChartView = { metric?: Metric; showRequests?: boolean };
type ChartProps = { view: ChartView; changeView: (next: ChartView) => void };

function Comparison({ models, view, changeView }: { models: Stats['models'] } & ChartProps) {
  const selection = view.metric;
  const available = choices.filter(key => models.some(m => key === 'usage' ? m.evaluated
    : key === 'citation' ? m.confirmed : key === 'score' ? m.ratings : m.jobs));
  const metric = selection && available.includes(selection) ? selection : available[0] ?? 'delivery';
  const rows = modelComparison(models, metric);
  const points = metric === 'score';
  const ticks = points ? [0,1,2,3,4,5] : [0,25,50,75,100];
  return <section className="pp-stat-panel pp-stat-comparison" aria-labelledby="pp-comparison-title">
    <header>
      <h2 id="pp-comparison-title">AI 모델 비교</h2>
      {available.length > 1 ? <div className="pp-stat-switch" role="group" aria-label="모델 비교 지표">
        {available.map(key => <button type="button" key={key} aria-pressed={metric === key}
          aria-label={metricNames[key]} onClick={() => changeView({ ...view, metric: key })}>{shortNames[key]}</button>)}
      </div> : <span>{metricNames[metric]}</span>}
    </header>
    <div className="pp-performance-chart" data-metric={metric} role="region" aria-label={metricNames[metric] + ' 순위'}
      tabIndex={rows.length > 4 ? 0 : undefined}>
      <div className="pp-compare-axis" aria-hidden="true">
        <div>{ticks.map(tick => <span key={tick}>{tick}{points ? '점' : '%'}</span>)}</div>
      </div>
      <ol>
        {rows.map(({model, value, label, sample}) => <li key={model}>
          <span className="pp-compare-name">{modelText(model)}</span>
          <span className="pp-compare-plot" aria-hidden="true">
            {value !== null && <span style={{ width: (value * (points ? 20 : 100)) + '%' }} />}
          </span>
          <strong>{label}</strong>
          <small>{sample}</small>
        </li>)}
      </ol>
    </div>
  </section>;
}

// One segment per mutually exclusive group. Text beside the chart carries every value.
function Distribution({ stats: s, totals, view, changeView }: { stats: Stats; totals: Totals } & ChartProps) {
  const scores = !view.showRequests && totals.ratings > 0;
  const total = scores ? totals.ratings : s.requests;
  const segments: [string, number][] = scores
    ? [['4~5점', totals.higher], ['3점', totals.equal], ['1~2점', totals.lower]]
    : [['평가 완료', s.complete], ['평가 대기', s.fullyDelivered - s.complete], ['조사 중', s.requests - s.fullyDelivered]];
  const label = scores ? '문헌 점수 분포' : '의뢰 처리 현황';
  return <section className="pp-stat-panel pp-stat-distribution" aria-label={label}>
    <header>
      {totals.ratings > 0 ? <span className="pp-stat-picker">
        <select aria-label="분포 기준" value={scores ? 'scores' : 'requests'} onChange={e => changeView({ ...view, showRequests: e.target.value === 'requests' })}>
          <option value="scores">문헌 점수 분포</option>
          <option value="requests">의뢰 처리 현황</option>
        </select>
        <span className="pp-chevron" aria-hidden="true" />
      </span> : <h2>{label}</h2>}
      {scores && <span>평가 문헌 {count(total)}건</span>}
    </header>
    <div className="pp-stat-breakdown">
      <div className="pp-stat-donut">
        <svg viewBox="0 0 120 120" aria-hidden="true">
          {segments.map(([name, n], i) => {
            const start = segments.slice(0,i).reduce((sum, [,v]) => sum + v, 0);
            return n > 0 && <circle key={name} cx="60" cy="60" r="50" pathLength="100" fill="none"
              data-slice={i} stroke="currentColor" strokeWidth="16" transform="rotate(-90 60 60)"
              strokeDasharray={100*n/total + ' 100'} strokeDashoffset={-100*start/total} />;
          })}
        </svg>
        <span>{scores ? '평균 점수' : '조사 의뢰'}</span>
        <strong>{scores ? (totals.points / total).toFixed(2) : count(total)}<small>{scores ? '점' : '건'}</small></strong>
      </div>
      <dl>
        {segments.map(([name, n], i) => <div key={name}>
          <dt><span aria-hidden="true" data-slice={i} />{name}</dt>
          <dd><strong>{count(n)}건</strong><span>{percent(n, total)}</span></dd>
        </div>)}
      </dl>
    </div>
  </section>;
}

export function Charts({ stats, ...controls }: { stats: Stats } & ChartProps) {
  const totals = scoreTotals(stats.models);
  return <>
    <Overview stats={stats} totals={totals} />
    <div className="pp-stat-visuals">
      <Comparison models={stats.models} {...controls} />
      <Distribution stats={stats} totals={totals} {...controls} />
    </div>
  </>;
}
