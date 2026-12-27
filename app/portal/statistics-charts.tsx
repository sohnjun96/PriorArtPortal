import { useEffect, useRef, useState, type ButtonHTMLAttributes } from 'react';
import AppIcon from '@/app/components/app-icon';
import type { NoticeReason } from '@/app/lib/portal/notice-stats';
import { breakdownLabels, breakdowns, classified, noticeCount, noticeLabels, percent, performanceRows, scoreBands, type ScoreBand, type Breakdown, type PerformanceRow, type Stats } from './statistics-report';
import { UsageDialog, type UsageSelection } from './usage-dialog';
import { QualityDialog, qualityMetric, type QualitySelection } from './quality-dialog';

const count = (n: number) => n.toLocaleString('ko-KR') + '건';
const rateText = (n: number, total: number) => percent(n, total) + ' (' + count(n) + ')';

function StatValue({ value, sample }: { value: string; sample: string }) {
  return <span className="pp-stat-value"><strong>{value}</strong> <small>({sample})</small></span>;
}

export function Overview({ stats }: { stats?: Stats }) {
  const cards = [
    ['file-send', '조사 의뢰', stats?.applications],
    ['inbox-in', '납품 완료', stats?.deliveredApplications],
    ['clipboard-check', '평가 완료', stats?.evaluatedApplications],
  ] as const;
  return <dl className="pp-stat-counts" aria-label="의뢰 및 AI 검색 결과 현황">
    {cards.map(([icon, label, value]) => <div key={label}>
      <dt><AppIcon name={icon} filled />{label}</dt>
      <dd>{value === undefined ? '—' : <>{value.toLocaleString('ko-KR')}<span>건</span></>}</dd>
    </div>)}
  </dl>;
}

const outcomes = ['full', 'partial', 'none'] as const;

type Segment = {
  key: string; label: string; value: number; action: ButtonHTMLAttributes<HTMLButtonElement>;
};

function Distribution({ segments, empty }: { segments: Segment[]; empty: string }) {
  const stack = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState<string[]>([]);
  const total = segments.reduce((sum, s) => sum + s.value, 0);
  const visible = segments.filter(s => s.value > 0);
  const sliceKeys = visible.map(s => s.key).join();
  const below = visible.filter(s => narrow.includes(s.key));

  // Measure the labels at their actual font size. Keep narrow segments proportional.
  useEffect(() => {
    if (!stack.current) return;
    const slices = Array.from(stack.current.children);
    const observer = new ResizeObserver(() => {
      const keys = slices.flatMap(slice => {
        const label = slice.firstElementChild;
        return label && label.scrollWidth > slice.clientWidth ? [slice.getAttribute('data-segment')!] : [];
      });
      setNarrow(previous => previous.join() === keys.join() ? previous : keys);
    });
    for (const slice of slices) {
      observer.observe(slice);
      if (slice.firstElementChild) observer.observe(slice.firstElementChild);
    }
    return () => observer.disconnect();
  }, [sliceKeys]);

  if (!total) return empty;
  const description = segments.map(s => s.label + ' ' + rateText(s.value, total)).join(', ');
  return <div role="group" aria-label={description}>
    <div className="pp-dist-stack" ref={stack}>
      {visible.map(({ key, label, value, action }) =>
        <button key={key} {...action} data-segment={key} style={{ flexGrow: value }}
          tabIndex={narrow.includes(key) ? -1 : undefined} title={label + ' ' + rateText(value, total)}>
          <span className="pp-dist-value" data-narrow={narrow.includes(key)}>
            <span>{label}</span><StatValue value={percent(value, total)} sample={count(value)} />
          </span>
        </button>)}
    </div>
    {below.length > 0 && <div className="pp-dist-overflow">
      {below.map(({ key, label, value, action }) =>
        <button key={key} {...action} data-segment={key}>{label} <StatValue value={percent(value, total)} sample={count(value)} /></button>)}
    </div>}
  </div>;
}

function Rating({ row, metric, busy, open }: QualitySelection & {
  busy: boolean; open: (selection: QualitySelection) => void;
}) {
  const { label, value, sample } = qualityMetric({ row, metric });
  return <td className="pp-stat-rating" data-score={metric === 'score'} data-label={metric === 'score' ? '평균 품질점수' : label}>
    {!row.ratings ? '—' : <button type="button" className="pp-rating-link" disabled={busy}
      aria-haspopup="dialog" aria-label={row.name + ' ' + label + ' ' + value + ' ' + sample + ' 상세 보기'}
      onClick={event => { event.stopPropagation(); open({ row, metric }); }}>
      <StatValue value={value} sample={sample} />
    </button>}
  </td>;
}

export type ChartView = { group: Breakdown; graph: boolean };
export type ChartControls = {
  view: ChartView; changeView: (next: ChartView) => void; openBureau: (bureau: string) => void;
};

export function Charts({ stats: s, all, controls, busy, filter }: {
  stats: Stats; all: boolean; controls: ChartControls; busy: boolean; filter: string;
}) {
  const [selection, setSelection] = useState<UsageSelection | QualitySelection>();
  const { view, changeView, openBureau } = controls;
  const groups = breakdowns(s);
  const group = groups.includes(view.group) ? view.group : 'model';
  const label = breakdownLabels[group];
  const { rows, total } = performanceRows(s, all, group);

  function action(row: PerformanceRow, reason: NoticeReason, denominator?: number): ButtonHTMLAttributes<HTMLButtonElement> {
    const n = noticeCount(row.notice, reason);
    return {
      type: 'button', disabled: busy, 'aria-haspopup': 'dialog',
      'aria-label': [row.name, noticeLabels[reason], denominator === undefined ? count(n) : rateText(n, denominator), '상세 보기'].join(' '),
      onClick: () => setSelection({ row, reason }),
    };
  }

  function metric(row: PerformanceRow, reason: NoticeReason, denominator?: number) {
    const value = noticeCount(row.notice, reason);
    const content = denominator === undefined ? count(value) : <StatValue value={percent(value, denominator)} sample={count(value)} />;
    return value ? <button className="pp-usage-link" {...action(row, reason, denominator)}>{content}</button> : content;
  }

  function bandAction(row: PerformanceRow, band: ScoreBand): ButtonHTMLAttributes<HTMLButtonElement> {
    const n = row[band.key];
    return {
      type: 'button', disabled: busy, 'aria-haspopup': 'dialog',
      'aria-label': [row.name, band.label, band.range, rateText(n, row.ratings), '상세 보기'].join(' '),
      onClick: event => { event.stopPropagation(); setSelection({ row, metric: 'score', band }); },
    };
  }

  function qualityCells(r: PerformanceRow) {
    return <>
      <Rating row={r} metric="citation" busy={busy} open={setSelection} />
      {view.graph ? <td className="pp-stat-stack">
        <Distribution empty="평가 문헌 없음" segments={scoreBands.map(band => ({
          key: band.key, label: band.label, value: r[band.key], action: bandAction(r, band),
        }))} />
      </td> : scoreBands.map(band => {
        const n = r[band.key];
        const content = <StatValue value={percent(n, r.ratings)} sample={count(n)} />;
        return <td key={band.key} className="pp-score-band" data-label={band.label + ' (' + band.range + ')'}>
          {!r.ratings ? '—' : n ? <button className="pp-usage-link" {...bandAction(r, band)}>{content}</button> : content}
        </td>;
      })}
      <Rating row={r} metric="score" busy={busy} open={setSelection} />
    </>;
  }

  function usageCells(r: PerformanceRow) {
    const decided = classified(r.notice);
    if (view.graph) return <td className="pp-stat-stack">
      <Distribution empty="판정 완료 건 없음" segments={outcomes.map(key => ({
        key, label: noticeLabels[key], value: noticeCount(r.notice, key), action: action(r, key, decided),
      }))} />
    </td>;
    return <>
      <td data-label="착수">{metric(r, 'started')}</td>
      {outcomes.map(key => <td key={key} data-label={noticeLabels[key]}>{metric(r, key, decided)}</td>)}
      <td data-label="신규성 부정">{metric(r, 'novelty')}</td>
      <td data-label="주인용발명">{metric(r, 'primaryMatch')}</td>
    </>;
  }

  function row(r: PerformanceRow, section: 'evaluation' | 'usage') {
    const { bureau, name } = r;
    const drill = group === 'bureau' && bureau ? () => openBureau(bureau) : undefined;
    return <tr key={name} className={drill ? 'pp-stat-bureau' : undefined}
      onClick={section === 'evaluation' && !busy ? drill : undefined}>
      <th scope="row">{drill ? <button type="button" disabled={busy} aria-label={name + ' 심사과별 통계 보기'}
        onClick={section === 'usage' ? drill : undefined}>
        {name}<AppIcon name="arrow-right" size={16} />
      </button> : name}</th>
      {section === 'evaluation' ? qualityCells(r) : usageCells(r)}
    </tr>;
  }

  return <>
    <div className="pp-stat-panel pp-chart-controls" role="group" aria-label="품질 평가와 활용률 보기 설정">
      <div className="pp-chart-group">
        <strong>비교 기준</strong>
        <div className="pp-stat-switch" role="group" aria-label="평가와 활용률 비교 기준">
          {groups.map(key =>
            <button type="button" key={key} aria-pressed={group === key} onClick={() => changeView({ ...view, group: key })}>
              {breakdownLabels[key]}별
            </button>)}
        </div>
      </div>
      <button type="button" role="switch" aria-checked={view.graph} className="pp-stat-graph-toggle"
        aria-label="품질 평가와 활용률 그래프 보기" onClick={() => changeView({ ...view, graph: !view.graph })}>
        그래프 보기<span aria-hidden="true" />
      </button>
    </div>
    <section className="pp-stat-panel pp-performance-chart pp-quality-overview">
      <header>
        <h2>품질 평가 <small>평가 문헌 {count(total.ratings)}</small></h2>
        {view.graph && <div className="pp-dist-legend">
          {scoreBands.map(({ key, label, range }) => <span key={key} data-segment={key}>{label} ({range})</span>)}
        </div>}
      </header>
      <table aria-label={label + (view.graph ? '별 품질 평가 그래프' : '별 품질 평가')}>
        <colgroup><col /><col className="pp-rating-column" /></colgroup>
        <colgroup><col span={view.graph ? 1 : 3} /><col className="pp-rating-column" /></colgroup>
        <thead>
          <tr>
            <th scope="col" rowSpan={view.graph ? 1 : 2}>{label}</th>
            <th scope="col" rowSpan={view.graph ? 1 : 2}>인용률</th>
            {view.graph ? <><th scope="col">품질점수 분포</th><th scope="col">평균</th></>
              : <th scope="colgroup" colSpan={4}>품질점수</th>}
          </tr>
          {!view.graph && <tr>
            {scoreBands.map(({ key, label, range }) => <th scope="col" key={key}>{label} <span>({range})</span></th>)}
            <th scope="col">평균</th>
          </tr>}
        </thead>
        <tbody>{rows.map(r => row(r, 'evaluation'))}</tbody>
        {rows.length > 1 && <tfoot>{row(total, 'evaluation')}</tfoot>}
      </table>
    </section>
    <section className="pp-stat-panel pp-performance-chart pp-notice-overview">
      <header>
        <h2>활용률 <small>판정 {metric(total, 'classified')}</small></h2>
        {view.graph && <div className="pp-dist-legend">
          {outcomes.map(key => <span key={key} data-segment={key}>{noticeLabels[key]}</span>)}
        </div>}
      </header>
      <table aria-label={label + (view.graph ? '별 활용률 그래프' : '별 통지서 활용 현황')}>
        <thead><tr><th>{label}</th>{view.graph ? <th>활용률</th> : <>
          <th>착수</th>{outcomes.map(key => <th key={key}>{noticeLabels[key]}</th>)}<th>신규성 부정</th><th>주인용발명</th>
        </>}</tr></thead>
        <tbody>{rows.map(r => row(r, 'usage'))}</tbody>
        {rows.length > 1 && <tfoot>{row(total, 'usage')}</tfoot>}
      </table>
    </section>
    {selection && ('metric' in selection
      ? <QualityDialog {...selection} filter={filter} close={() => setSelection(undefined)} />
      : <UsageDialog {...selection} filter={filter} close={() => setSelection(undefined)} />)}
  </>;
}
