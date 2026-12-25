import { useEffect, useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import type { NoticeCounts } from '@/app/lib/portal/notice-stats';
import { NoticeBatch, NoticeBatchButton, type useNoticeBatch } from './notice-batch';
import { breakdownLabels, breakdowns, percent, performanceRows, type Breakdown, type PerformanceRow, type Stats } from './statistics-report';

const count = (n: number) => n.toLocaleString('ko-KR') + '건';

export function Overview({ stats: s }: { stats: Stats }) {
  const cards = [
    ['clipboard-list', '조사 의뢰', s.requests, 'AI 배정', s.jobs],
    ['document-text', 'AI 검색 결과 납품', s.delivered, '미납품', s.jobs - s.delivered],
    ['chart-square', '평가 완료', s.evaluated, '평가 대기', s.delivered - s.evaluated],
  ] as const;
  return <dl className="pp-stat-overview" aria-label="의뢰 및 AI 검색 결과 현황">
    {cards.map(([icon, label, value, detail, n]) => <div key={label} className="pp-stat-panel">
      <dt><AppIcon name={icon} size={21} />{label}</dt>
      <dd><strong>{value.toLocaleString('ko-KR')}<span>건</span></strong><small>{detail} {count(n)}</small></dd>
    </div>)}
  </dl>;
}

const outcomes = [
  ['full', '전부활용'], ['partial', '일부활용'], ['none', '미활용'], ['unresolved', '미판정'],
] as const;

function Distribution({ item }: { item: NoticeCounts }) {
  const stack = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState<string[]>([]);
  const segments = outcomes.map(([key, label]) => ({
    key, label, value: item[key], rate: percent(item[key], item.started),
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

  const description = item.started
    ? segments.map(s => s.label + ' ' + s.rate + ' ' + s.count).join(', ')
    : '착수 0건';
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

function evaluation(row: PerformanceRow) {
  return <tr key={row.name}>
    <th scope="row">{row.name}</th>
    <td data-label="의뢰">{count(row.requests)}</td>
    <td data-label="납품">{count(row.delivered)}</td>
    <td data-label="평가 완료">{count(row.evaluated)}</td>
    <Rating row={row} /><Rating row={row} score />
  </tr>;
}

function utilization({ name, notice }: PerformanceRow) {
  return <tr key={name}>
    <th scope="row">{name}</th>
    <td data-label="착수">{count(notice?.started ?? 0)}</td>
    <td className="pp-stat-stack">{notice?.started ? <Distribution item={notice} /> : '착수 건 없음'}</td>
    <td data-label="신규성 부정">{notice?.started ? count(notice.novelty) : '—'}</td>
    <td data-label="주인용발명">{notice?.started ? count(notice.primaryMatch) : '—'}</td>
  </tr>;
}

export function Charts({ stats: s, all, view, changeView, batch }: {
  stats: Stats; all: boolean; view: Breakdown; changeView: (next: Breakdown) => void; batch: ReturnType<typeof useNoticeBatch>;
}) {
  const groups = breakdowns(s);
  const group = groups.includes(view) ? view : 'model';
  const label = breakdownLabels[group];
  const { rows, total } = performanceRows(s, all, group);
  return <>
    <section className="pp-stat-panel pp-performance-chart">
      <header>
        <h2>심사관 평가</h2>
        {groups.length > 1 && <div className="pp-stat-switch" role="group" aria-label="평가와 활용률 비교 기준">
          {groups.map(key =>
            <button type="button" key={key} aria-pressed={group === key} onClick={() => changeView(key)}>
              {breakdownLabels[key]}별
            </button>)}
        </div>}
      </header>
      <table aria-label={label + '별 심사관 평가'}>
        <thead><tr><th>{label}</th><th>의뢰</th><th>납품</th><th>평가 완료</th><th>인용률</th><th>품질점수</th></tr></thead>
        <tbody>{rows.map(evaluation)}</tbody>
        {rows.length > 1 && <tfoot>{evaluation(total)}</tfoot>}
      </table>
      <p>의뢰는 중복 없이, 납품과 평가는 AI 결과별로 셉니다. 인용률은 인용 여부가 확정된 문헌 중 인용한 비율이며, 품질점수는 평가 문헌의 평균입니다(5점 만점).</p>
    </section>
    <section className="pp-stat-panel pp-performance-chart pp-notice-overview">
      <header>
        <h2>{label}별 활용률</h2>
        <div className="pp-notice-legend">
          {outcomes.map(([key,title]) => <span key={key} data-outcome={key}>{title}</span>)}
        </div>
      </header>
      <table aria-label={label + '별 통지서 활용 현황'}>
        <thead><tr><th>{label}</th><th>착수</th><th>활용률</th><th>신규성 부정</th><th>주인용발명</th></tr></thead>
        <tbody>{rows.map(utilization)}</tbody>
        {rows.length > 1 && <tfoot>{utilization(total)}</tfoot>}
      </table>
      <p>의뢰 후 첫 통지를 기준으로 착수 건 중 각 등급의 비율을 표시합니다. 주인용발명 건수에는 신규성 부정 건이 포함됩니다.</p>
      {s.delivered > 0 && <div className="pp-stat-history">
        <NoticeBatchButton stats={s.noticeStats} batch={batch} />
        <NoticeBatch stats={s.noticeStats} batch={batch} />
      </div>}
    </section>
  </>;
}
