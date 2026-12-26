import { useRef, useState } from 'react';
import type { CitationFilter, RatedReference, RatingDetails } from '@/app/lib/portal/rating-stats';
import { RecordDialog } from './admin-dialog';
import { modelText, numberText, problem, useData, usePortal } from './common';
import { Pager } from './pager';
import { bureauLabel, percent, performanceScope, type PerformanceRow, type ScoreBand } from './statistics-report';

export type QualitySelection = { row: PerformanceRow; metric: 'citation' | 'score'; band?: ScoreBand };
const count = (n: number) => n.toLocaleString('ko-KR') + '건';

export function qualityMetric({ row, metric }: QualitySelection) {
  const { avgScore, cited, confirmed, ratings } = row;
  if (metric === 'score') return {
    label: '품질점수', value: avgScore == null ? '—' : avgScore.toFixed(2) + '점',
    sample: ratings.toLocaleString('ko-KR') + '개 문헌', ratio: (avgScore ?? 0) / 5,
  };
  return {
    label: '인용률', value: percent(cited, confirmed), ratio: confirmed ? cited / confirmed : 0,
    sample: confirmed ? cited.toLocaleString('ko-KR') + ' / ' + confirmed.toLocaleString('ko-KR') : '미확정 ' + count(ratings),
  };
}

function ReferenceRow({ item }: { item: RatedReference }) {
  const { title, documentNumber, bibliography, kind, score, cited } = item;
  const name = title || documentNumber || bibliography || '제목 없음';
  const source = kind === 'patent' ? documentNumber
    : [item.publication, item.publicationDate].filter(Boolean).join(' · ') || bibliography;
  return <tr>
    <td className="pp-quality-application">
      {numberText(item.applicationNumber)}<small>{bureauLabel(item.bureau)} · {item.division}</small>
    </td>
    <td className="pp-quality-model">{modelText(item.model)}</td>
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

function RatedReferences({ filter, selected, setSelected }: {
  filter: string; selected: readonly number[]; setSelected: (scores: number[]) => void;
}) {
  const { bureau, revision } = usePortal();
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const params = new URLSearchParams(filter);
  if (selected.length) params.set('score', selected.join(','));
  params.set('page', String(page));
  const { data, previous, error } = useData<RatingDetails>(bureau, '/stats/monthly?' + params, revision + retry);
  const scores = (data ?? previous)?.scores;
  function changePage(next: number) {
    setPage(next);
    list.current?.focus({ preventScroll: true });
    list.current?.scrollTo(0, 0);
  }

  return <>
    <div className="pp-stat-choices pp-score-choices" role="group" aria-label="품질점수별 문헌 수">
      {[0, 5, 4, 3, 2, 1].map(n => {
        const total = scores?.[n];
        const active = n ? selected.includes(n) : !selected.length;
        return <button type="button" key={n} aria-pressed={active} disabled={!total && n !== 0 && !active}
          onClick={() => {
            setSelected(!n ? [] : active ? selected.filter(score => score !== n) : [...selected, n]);
            changePage(1);
          }}>
          {n ? <>{n}점 <strong>{total == null ? '—' : count(total)}</strong></> : '전체 점수'}
        </button>;
      })}
    </div>
    <div className="pp-stat-results pp-quality-list" role="region" aria-label="선행기술별 평가" tabIndex={0} ref={list}>
      {error ? <div role="alert" className="pp-hint pp-alert">{problem(error)}
        <button type="button" onClick={() => setRetry(retry + 1)}>다시 시도</button>
      </div> : !data ? <div className="pp-wait" role="status">불러오는 중</div> : <>
        {data.items.length ? <table aria-label="선행기술별 품질 평가">
          <thead><tr>
            {['출원번호', 'AI 모델', '선행기술 명', '품질점수', '인용 여부'].map(label => <th scope="col" key={label}>{label}</th>)}
          </tr></thead>
          <tbody>{data.items.map(item => <ReferenceRow key={item.citationId} item={item} />)}</tbody>
        </table> : <p>해당하는 평가 문헌이 없습니다.</p>}
        <Pager label="선행기술별 평가" page={page} pages={data.pages} onChange={changePage} />
      </>}
    </div>
  </>;
}

export function QualityDialog({ row, metric, band, filter, close }: QualitySelection & { filter: string; close: () => void }) {
  const { params, caption } = performanceScope(row, filter);
  const { label, value } = qualityMetric({ row, metric });
  const rate = metric === 'citation';
  const [selected, setSelected] = useState<readonly number[]>(band?.scores ?? []);
  const [citation, setCitation] = useState<CitationFilter>(rate ? row.confirmed ? 'confirmed' : 'undecided' : 'all');
  const tabs: [CitationFilter, string, number][] = [
    rate ? ['confirmed', '확정 전체', row.confirmed] : ['all', '전체', row.ratings],
    ['cited', '인용', row.cited], ['uncited', '미인용', row.confirmed - row.cited],
    ['undecided', '미확정', row.ratings - row.confirmed],
  ];
  if (row.model) params.set('model', row.model);
  params.set('detail', 'ratings');
  params.set('citation', citation);
  return <RecordDialog size="report" close={close} title={<>
    {label} 상세 <span className="pp-stat-total" data-score={!rate}>{value}</span>
    <small>{caption} · {rate && row.confirmed ? '확정 ' + count(row.confirmed) + ' 중 ' + count(row.cited) + ' 인용'
      : '평가 문헌 ' + count(row.ratings)}</small>
  </>}>
    <div className="pp-record-scroll pp-stat-dialog-body pp-quality-details">
      <div className="pp-stat-tabs pp-citation-tabs" role="group" aria-label="인용 여부">
        {tabs.map(([key, name, n]) => <button type="button" key={key} aria-pressed={citation === key}
          disabled={!n} onClick={() => setCitation(key)}>{name} <strong>{count(n)}</strong></button>)}
      </div>
      <RatedReferences key={citation} filter={params.toString()} selected={selected} setSelected={setSelected} />
    </div>
  </RecordDialog>;
}
