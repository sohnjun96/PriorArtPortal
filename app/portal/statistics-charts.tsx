import { useEffect, useRef, useState, type ButtonHTMLAttributes } from 'react';
import AppIcon from '@/app/components/app-icon';
import type { NoticeCounts, NoticeReason } from '@/app/lib/portal/notice-stats';
import { breakdownLabels, breakdowns, classified, noticeCount, noticeLabels, percent, performanceRows, type Breakdown, type PerformanceRow, type Stats } from './statistics-report';
import { UsageDialog, type UsageSelection } from './usage-dialog';
import { QualityDialog, qualityMetric, type QualitySelection } from './quality-dialog';

const count = (n: number) => n.toLocaleString('ko-KR') + '건';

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

function Distribution({ item, action }: {
  item: NoticeCounts; action: (key: NoticeReason) => ButtonHTMLAttributes<HTMLButtonElement>;
}) {
  const stack = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState<string[]>([]);
  const segments = outcomes.map(key => ({
    key, label: noticeLabels[key], value: item[key], rate: percent(item[key], classified(item)),
    count: item[key].toLocaleString('ko-KR') + '건',
  }));
  const visible = segments.filter(s => s.value > 0);
  const below = visible.filter(s => narrow.includes(s.key));

  // Measure the labels at their actual font size. Keep narrow segments proportional.
  useEffect(() => {
    if (!stack.current) return;
    const slices = Array.from(stack.current.children);
    const observer = new ResizeObserver(() => {
      const keys = slices.flatMap(slice => {
        const label = slice.firstElementChild;
        return label && label.scrollWidth > slice.clientWidth ? [slice.getAttribute('data-outcome')!] : [];
      });
      setNarrow(previous => previous.join() === keys.join() ? previous : keys);
    });
    for (const slice of slices) {
      observer.observe(slice);
      if (slice.firstElementChild) observer.observe(slice.firstElementChild);
    }
    return () => observer.disconnect();
  }, [item]);

  const description = segments.map(s => s.label + ' ' + s.rate + ' ' + s.count).join(', ');
  return <div role="group" aria-label={description}>
    <div className="pp-notice-stack" ref={stack}>
      {visible.map(({ key, label, value, rate, count }) =>
        <button key={key} {...action(key)} data-outcome={key} style={{ flexGrow: value }}
          tabIndex={narrow.includes(key) ? -1 : undefined} title={label + ' ' + rate + ' ' + count}>
          <span className="pp-notice-value" data-narrow={narrow.includes(key)}>
            <span>{label}</span><strong>{rate}</strong><span>{count}</span>
          </span>
        </button>)}
    </div>
    {below.length > 0 && <div className="pp-notice-overflow">
      {below.map(({ key, label, rate, count }) =>
        <button key={key} {...action(key)} data-outcome={key}>{label} <strong>{rate}</strong> {count}</button>)}
    </div>}
  </div>;
}

function Rating({ row, metric, busy, open }: QualitySelection & {
  busy: boolean; open: (selection: QualitySelection) => void;
}) {
  const { label, value, sample, ratio } = qualityMetric({ row, metric });
  return <td className="pp-stat-rating" data-score={metric === 'score'} data-label={label}>
    {!row.ratings ? '—' : <button type="button" className="pp-rating-link" disabled={busy}
      aria-haspopup="dialog" aria-label={row.name + ' ' + label + ' ' + value + ' ' + sample + ' 상세 보기'}
      onClick={event => { event.stopPropagation(); open({ row, metric }); }}>
      <span><strong>{value}</strong><small>{sample}</small></span>
      <span className="pp-rating-track"><span style={{ width: ratio * 100 + '%' }} /></span>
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

  function action(row: PerformanceRow, reason: NoticeReason): ButtonHTMLAttributes<HTMLButtonElement> {
    return {
      type: 'button', disabled: busy, 'aria-haspopup': 'dialog',
      'aria-label': row.name + ' ' + noticeLabels[reason] + ' ' + count(noticeCount(row.notice, reason)) + ' 상세 보기',
      onClick: () => setSelection({ row, reason }),
    };
  }

  function metric(row: PerformanceRow, reason: NoticeReason, denominator?: number) {
    const value = noticeCount(row.notice, reason);
    const content = <>{count(value)}{!!denominator && <small>({percent(value, denominator)})</small>}</>;
    return value ? <button className="pp-usage-link" {...action(row, reason)}>{content}</button> : content;
  }

  function row(r: PerformanceRow, section: 'evaluation' | 'usage') {
    const { bureau, name, notice } = r;
    const drill = group === 'bureau' && bureau ? () => openBureau(bureau) : undefined;
    const decided = classified(notice);
    return <tr key={name} className={drill ? 'pp-stat-bureau' : undefined}
      onClick={section === 'evaluation' && !busy ? drill : undefined}>
      <th scope="row">{drill ? <button type="button" disabled={busy} aria-label={name + ' 심사과별 통계 보기'}
        onClick={section === 'usage' ? drill : undefined}>
        {name}<AppIcon name="arrow-right" size={16} />
      </button> : name}</th>
      {section === 'evaluation' ? <>
        <td data-label="의뢰">{count(r.applications)}</td>
        <td data-label="납품 완료">{count(r.deliveredApplications)}</td>
        <td data-label="평가 완료">{count(r.evaluatedApplications)}</td>
        <Rating row={r} metric="citation" busy={busy} open={setSelection} />
        <Rating row={r} metric="score" busy={busy} open={setSelection} />
      </> : view.graph ? <td className="pp-stat-stack">
        {notice && decided ? <Distribution item={notice} action={key => action(r, key)} /> : '판정 완료 건 없음'}
      </td> : <>
        <td data-label="착수">{metric(r, 'started')}</td>
        {outcomes.map(key => <td key={key} data-label={noticeLabels[key]}>{metric(r, key, decided)}</td>)}
        <td data-label="신규성 부정">{metric(r, 'novelty')}</td>
        <td data-label="주인용발명">{metric(r, 'primaryMatch')}</td>
      </>}
    </tr>;
  }

  return <>
    <section className="pp-stat-panel pp-performance-chart">
      <header>
        <h2>품질 평가</h2>
        {groups.length > 1 && <div className="pp-stat-switch" role="group" aria-label="평가와 활용률 비교 기준">
          {groups.map(key =>
            <button type="button" key={key} aria-pressed={group === key} onClick={() => changeView({ ...view, group: key })}>
              {breakdownLabels[key]}별
            </button>)}
        </div>}
      </header>
      <table aria-label={label + '별 품질 평가'}>
        <thead><tr><th>{label}</th><th>의뢰</th><th>납품 완료</th><th>평가 완료</th><th>인용률</th><th>품질점수</th></tr></thead>
        <tbody>{rows.map(r => row(r, 'evaluation'))}</tbody>
        {rows.length > 1 && <tfoot>{row(total, 'evaluation')}</tfoot>}
      </table>
    </section>
    <section className="pp-stat-panel pp-performance-chart pp-notice-overview">
      <header>
        <h2>활용률 <small>판정 {metric(total, 'classified')}</small></h2>
        <button type="button" role="switch" aria-checked={view.graph} className="pp-stat-graph-toggle"
          aria-label="활용률 그래프 보기" onClick={() => changeView({ ...view, graph: !view.graph })}>
          그래프 보기<span aria-hidden="true" />
        </button>
      </header>
      {view.graph && <div className="pp-notice-legend">
        {outcomes.map(key => <span key={key} data-outcome={key}>{noticeLabels[key]}</span>)}
      </div>}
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
