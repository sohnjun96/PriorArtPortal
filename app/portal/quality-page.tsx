import { useRef, useState } from 'react';
import type { CitationFilter, RatedReference, RatingDetails } from '@/app/lib/portal/rating-stats';
import { modelText, numberText, problem, useData, usePortal } from './common';
import { Pager } from './pager';
import { bureauLabel, countText as count, qualityMetric, scoreSelectionLabel, type QualitySelection } from './statistics-report';

function ReferenceRow({ item, params }: { item: RatedReference; params: URLSearchParams }) {
  const { title, documentNumber, bibliography, kind, score, cited } = item;
  const organization = [!params.has('drillBureau') && bureauLabel(item.bureau),
    !params.has('division') && item.division].filter(Boolean).join(' · ');
  const name = title || documentNumber || bibliography || '제목 없음';
  const source = kind === 'patent' ? documentNumber
    : [item.publication, item.publicationDate].filter(Boolean).join(' · ') || bibliography;
  return <tr>
    <td className="pp-quality-application">
      {numberText(item.applicationNumber)}{organization && <small>{organization}</small>}
    </td>
    {!params.has('model') && <td className="pp-quality-model">{modelText(item.model)}</td>}
    <th scope="row" className="pp-quality-reference">
      {name}
      <small>{kind === 'patent' ? '특허' : '비특허'}{source && source !== name && ' · ' + source}</small>
    </th>
    <td className="pp-quality-score">
      <span className="pp-eval-score">{score}점<span className="pp-eval-scale" aria-hidden="true">
        {[1, 2, 3, 4, 5].map(n => <i key={n} data-filled={n <= score} />)}
      </span></span>
    </td>
    <td className="pp-quality-citation">
      <span className="pp-eval-cited" data-cited={cited === 1} data-undecided={cited == null}>
        {cited === 1 && <span className="pp-tick" aria-hidden="true" />}
        {cited == null ? '미확정' : cited ? '인용' : '미인용'}
      </span>
    </td>
  </tr>;
}

export function QualityPage({ row, metric, band, filter }: QualitySelection & { filter: string }) {
  const { bureau, revision } = usePortal();
  const rate = metric === 'citation';
  const [selected, setSelected] = useState<readonly number[]>(band?.scores ?? []);
  const [citation, setCitation] = useState<CitationFilter>(rate ? row.confirmed ? 'confirmed' : 'undecided' : 'all');
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const tabs: [CitationFilter, string, number][] = [
    rate ? ['confirmed', '확정 전체', row.confirmed] : ['all', '전체', row.ratings],
    ['cited', '인용', row.cited], ['uncited', '미인용', row.confirmed - row.cited],
    ['undecided', '미확정', row.ratings - row.confirmed],
  ];
  const params = new URLSearchParams(filter);
  if (row.model) params.set('model', row.model);
  params.set('detail', 'ratings');
  params.set('citation', citation);
  if (selected.length) params.set('score', selected.join(','));
  params.set('page', String(page));
  const { data, error } = useData<RatingDetails>(bureau, '/stats/monthly?' + params, revision + retry);
  const label = selected.length ? scoreSelectionLabel(selected) : rate ? '전체 인용률' : '전체 평균';
  const value = selected.length ? data ? count(data.total) : '—' : qualityMetric({ row, metric }).value;

  function changePage(next: number) {
    setPage(next);
    list.current?.focus({ preventScroll: true });
    list.current?.scrollIntoView({ block: 'start' });
  }

  return <section className="pp-stat-panel pp-quality-details">
    <header>
      <h2 aria-live="polite">{label} <span className="pp-stat-total" data-score={!rate && !selected.length}>{value}</span></h2>
      <div className="pp-report-filters" data-types={false} role="group" aria-label="인용 여부">
        {tabs.map(([key, name, n]) => <button type="button" key={key} aria-pressed={citation === key}
          disabled={!n} onClick={() => { setCitation(key); setPage(1); }}>{name} <strong>{count(n)}</strong></button>)}
      </div>
    </header>
    <div className="pp-score-choices" role="group" aria-label="품질점수별 문헌 수">
      {[0, 5, 4, 3, 2, 1].map(n => {
        const total = data?.scores[n];
        const active = n ? selected.includes(n) : !selected.length;
        return <button type="button" key={n} aria-pressed={active} disabled={total === 0 && !active}
          onClick={() => {
            setSelected(!n ? [] : active ? selected.filter(score => score !== n) : [...selected, n]);
            setPage(1);
          }}>
          {n ? <>{n}점 <strong>{total == null ? '—' : count(total)}</strong></> : '전체 점수'}
        </button>;
      })}
    </div>
    <div className="pp-stat-results pp-quality-list" role="region" aria-label="선행기술별 평가" tabIndex={-1} ref={list}>
      {error ? <div role="alert" className="pp-hint pp-alert">{problem(error)}
        <button type="button" onClick={() => setRetry(retry + 1)}>다시 시도</button>
      </div> : !data ? <div className="pp-wait" role="status">불러오는 중</div> : <>
        {data.items.length ? <table aria-label="선행기술별 품질 평가">
          <thead><tr>
            <th scope="col" className="pp-quality-application">출원번호</th>
            {!params.has('model') && <th scope="col" className="pp-quality-model">AI 모델</th>}
            <th scope="col">선행기술</th>
            <th scope="col" className="pp-quality-score">품질점수</th>
            <th scope="col" className="pp-quality-citation">인용 여부</th>
          </tr></thead>
          <tbody>{data.items.map(item => <ReferenceRow key={item.citationId} item={item} params={params} />)}</tbody>
        </table> : <p>해당하는 평가 문헌이 없습니다.</p>}
        <Pager label="선행기술별 평가" page={page} pages={data.pages} onChange={changePage} />
      </>}
    </div>
  </section>;
}
