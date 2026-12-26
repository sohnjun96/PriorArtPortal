import { useEffect, useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import type { NoticeCounts } from '@/app/lib/portal/notice-stats';
import { NoticeBatch, NoticeBatchButton, type useNoticeBatch } from './notice-batch';
import { breakdownLabels, breakdowns, classified, percent, performanceRows, type Breakdown, type PerformanceRow, type Stats } from './statistics-report';

const count = (n: number) => n.toLocaleString('ko-KR') + '건';

export function Overview({ stats: s }: { stats: Stats }) {
  const cards = [
    ['clipboard-list', '조사 의뢰', s.applications, '출원번호 기준'],
    ['document-text', '납품 완료', s.deliveredApplications, '납품 대기 ' + count(s.applications - s.deliveredApplications)],
    ['chart-square', '평가 완료', s.evaluatedApplications, '평가 대기 ' + count(s.deliveredApplications - s.evaluatedApplications)],
  ] as const;
  return <dl className="pp-stat-overview" aria-label="의뢰 및 AI 검색 결과 현황">
    {cards.map(([icon, label, value, detail]) => <div key={label} className="pp-stat-panel">
      <dt><AppIcon name={icon} size={21} />{label}</dt>
      <dd><strong>{value.toLocaleString('ko-KR')}<span>건</span></strong><small>{detail}</small></dd>
    </div>)}
  </dl>;
}

const outcomes = [
  ['full', '전부활용'], ['partial', '일부활용'], ['none', '미활용'],
] as const;

function Distribution({ item }: { item: NoticeCounts }) {
  const stack = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState<string[]>([]);
  const segments = outcomes.map(([key, label]) => ({
    key, label, value: item[key], rate: percent(item[key], classified(item)),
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
  return <div role="img" aria-label={description}>
    <div className="pp-notice-stack" ref={stack}>
      {visible.map(({ key, label, value, rate, count }) =>
        <span key={key} data-outcome={key} style={{ flexGrow: value }} title={label + ' ' + rate + ' ' + count}>
          <span className="pp-notice-value" data-narrow={narrow.includes(key)}>
            <span>{label}</span><strong>{rate}</strong><span>{count}</span>
          </span>
        </span>)}
    </div>
    {below.length > 0 && <div className="pp-notice-overflow">
      {below.map(({ key, label, rate, count }) =>
        <span key={key} data-outcome={key}>{label} <strong>{rate}</strong> {count}</span>)}
    </div>}
  </div>;
}

function Rating({ row, score = false }: { row: PerformanceRow; score?: boolean }) {
  const { avgScore, cited, confirmed, ratings } = row;
  const ratio = score ? avgScore == null ? null : avgScore / 5 : confirmed ? cited / confirmed : null;
  const value = score && avgScore !== null ? avgScore.toFixed(2) + '점' : percent(cited, confirmed);
  const sample = score ? ratings.toLocaleString('ko-KR') + '개 문헌'
    : cited.toLocaleString('ko-KR') + ' / ' + confirmed.toLocaleString('ko-KR');
  return <td className="pp-stat-rating" data-score={score} data-label={score ? '품질점수' : '인용률'}>
    {ratio === null ? '—' : <>
      <div><strong>{value}</strong><small>{sample}</small></div>
      <div className="pp-rating-track"><span style={{ width: ratio * 100 + '%' }} /></div>
    </>}
  </td>;
}

export type ChartView = { group: Breakdown; graph: boolean };
export type ChartControls = {
  view: ChartView; changeView: (next: ChartView) => void; openBureau: (bureau: string) => void;
};

export function Charts({ stats: s, all, controls, batch }: {
  stats: Stats; all: boolean; controls: ChartControls; batch: ReturnType<typeof useNoticeBatch>;
}) {
  const { view, changeView, openBureau } = controls;
  const groups = breakdowns(s);
  const group = groups.includes(view.group) ? view.group : 'model';
  const label = breakdownLabels[group];
  const { rows, total } = performanceRows(s, all, group);

  function row(r: PerformanceRow, section: 'evaluation' | 'usage') {
    const { bureau, name, notice } = r;
    const drill = group === 'bureau' && bureau ? () => openBureau(bureau) : undefined;
    const decided = classified(notice);
    return <tr key={name} className={drill ? 'pp-stat-bureau' : undefined}
      onClick={drill && !batch.busy ? drill : undefined}>
      <th scope="row">{drill ? <button type="button" disabled={batch.busy} aria-label={name + ' 심사과별 통계 보기'}>
        {name}<AppIcon name="arrow-right" size={16} />
      </button> : name}</th>
      {section === 'evaluation' ? <>
        <td data-label="의뢰">{count(r.applications)}</td>
        <td data-label="납품 완료">{count(r.deliveredApplications)}</td>
        <td data-label="평가 완료">{count(r.evaluatedApplications)}</td>
        <Rating row={r} /><Rating row={r} score />
      </> : view.graph ? <td className="pp-stat-stack">
        {notice && decided ? <Distribution item={notice} /> : '판정 완료 건 없음'}
      </td> : <>
        <td data-label="착수">{count(notice?.started ?? 0)}</td>
        {outcomes.map(([key, title]) => <td key={key} data-label={title}>
          {count(notice?.[key] ?? 0)}
          <small>{percent(notice?.[key] ?? 0, decided)}</small>
        </td>)}
        <td data-label="신규성 부정">{count(notice?.novelty ?? 0)}</td>
        <td data-label="주인용발명">{count(notice?.primaryMatch ?? 0)}</td>
      </>}
    </tr>;
  }

  return <>
    <section className="pp-stat-panel pp-performance-chart">
      <header>
        <h2>심사관 평가</h2>
        {groups.length > 1 && <div className="pp-stat-switch" role="group" aria-label="평가와 활용률 비교 기준">
          {groups.map(key =>
            <button type="button" key={key} aria-pressed={group === key} onClick={() => changeView({ ...view, group: key })}>
              {breakdownLabels[key]}별
            </button>)}
        </div>}
      </header>
      <table aria-label={label + '별 심사관 평가'}>
        <thead><tr><th>{label}</th><th>의뢰</th><th>납품 완료</th><th>평가 완료</th><th>인용률</th><th>품질점수</th></tr></thead>
        <tbody>{rows.map(r => row(r, 'evaluation'))}</tbody>
        {rows.length > 1 && <tfoot>{row(total, 'evaluation')}</tfoot>}
      </table>
      <p>출원번호별로 한 번만 세고, 배정된 모든 AI의 납품과 평가가 각각 끝나야 완료로 집계합니다.
        인용률은 인용 여부가 확정된 문헌 기준이며, 품질점수는 평가 문헌의 평균입니다(5점 만점).</p>
    </section>
    <section className="pp-stat-panel pp-performance-chart pp-notice-overview">
      <header>
        <h2>{label}별 활용률</h2>
        <button type="button" role="switch" aria-checked={view.graph} className="pp-stat-graph-toggle"
          aria-label="활용률 그래프 보기" onClick={() => changeView({ ...view, graph: !view.graph })}>
          그래프 보기<span aria-hidden="true" />
        </button>
      </header>
      {view.graph && <div className="pp-notice-legend">
        {outcomes.map(([key,title]) => <span key={key} data-outcome={key}>{title}</span>)}
      </div>}
      <table aria-label={label + (view.graph ? '별 활용률 그래프' : '별 통지서 활용 현황')}>
        <thead><tr><th>{label}</th>{view.graph ? <th>활용률</th> : <>
          <th>착수</th>{outcomes.map(([key,title]) => <th key={key}>{title}</th>)}<th>신규성 부정</th><th>주인용발명</th>
        </>}</tr></thead>
        <tbody>{rows.map(r => row(r, 'usage'))}</tbody>
        {rows.length > 1 && <tfoot>{row(total, 'usage')}</tfoot>}
      </table>
      <p>활용률은 전부활용·일부활용·미활용으로 판정된 {count(classified(total.notice))}을 기준으로 계산합니다.
        {!view.graph && ' 착수 건수에는 미판정 건이, 주인용발명 건수에는 신규성 부정 건이 포함됩니다.'}</p>
      {s.noticeStats.total.delivered > 0 && <div className="pp-stat-history">
        <NoticeBatchButton stats={s.noticeStats} batch={batch} />
        <NoticeBatch stats={s.noticeStats} batch={batch} />
      </div>}
    </section>
  </>;
}
