import { useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import LiteratureLink from '@/app/components/literature-link';
import NoticeMarkdown from '@/app/components/notice-markdown';
import { call, Download, Heading, modelText, numberText, problem, useData, usePortal } from './common';
import type { Citation, Evaluation, Go, Job, Rating, Result, View } from './types';

type Reader = Extract<View, { page: 'read' }>;
type Review = Omit<Rating, 'score'> & { score: number | null };
type Page = 'overall' | 'summary' | number;
type Change = (state: 'draft' | 'saved' | 'clean') => void;
type Published = Job & { resultId: string };

const kind = (c: Citation) => c.kind === 'patent' ? '특허' : '비특허';
const name = (c: Citation) => c.documentNumber || c.title || c.bibliography || '문헌 ' + c.rank;
const scoreText = (r: Review) => r.score === null ? '미평가' : r.score + '점';
const citeText = (cited: Review['cited']) => cited === null ? '미확정' : cited ? '인용' : '미인용';

function CitationInfo({ citation: c }: { citation: Citation }) {
  const title = c.title || name(c);
  const bibliography = c.bibliography?.trim() || '';
  // Keep the full reference together for copying, without printing a structured title twice.
  const start = bibliography.indexOf(title);
  const details = [
    c.documentNumber !== title && c.documentNumber,
    c.publicationDate && !bibliography.includes(c.publicationDate) && c.publicationDate,
    c.acquiredDate && !bibliography.includes('입수일 ' + c.acquiredDate) && '입수일 ' + c.acquiredDate,
    c.dateNote && !bibliography.includes(c.dateNote) && c.dateNote,
    c.relatedClaims?.length && '제' + c.relatedClaims.join(', ') + '항',
  ].filter(Boolean).join(' · ');
  return <header>
    {start !== -1 && bibliography !== title
      ? <h2 className="pp-reader-reference">{bibliography.slice(0, start)}<strong>{title}</strong>{bibliography.slice(start + title.length)}</h2>
      : <h2>{title}</h2>}
    {bibliography && start === -1 && <p>{bibliography}</p>}
    {details && <p>{details}</p>}
  </header>;
}

function Document({ result, citation }: { result: Result; citation?: Citation }) {
  const { dataPrefix } = usePortal();
  const { payload, resultId, version } = result;
  const part = citation ? 'citation&rank=' + citation.rank : 'overall';
  const markdown = (citation ? citation.reportMd : payload.overallReportMd)?.trim();
  if (!citation && !markdown) return null;
  return <article className="pp-reader-paper">
    <div className="pp-head">
      <span className="pp-eyebrow">{citation ? kind(citation) + '문헌 ' + citation.rank : '종합 보고서'}</span>
      <div className="pp-row">
        {citation && !dataPrefix && <LiteratureLink reference={name(citation)} url={citation.url} className="pp-text">
          {citation.url ? '원문 열기' : '문헌 검색'}
        </LiteratureLink>}
        {markdown && <Download path={dataPrefix + '/results/' + resultId + '/download?version=' + version + '&format=md&part=' + part}>
          {citation ? '문헌별 MD' : '종합 MD'}
        </Download>}
      </div>
    </div>
    {citation && <CitationInfo citation={citation} />}
    {markdown && <NoticeMarkdown markdown={markdown} tableLabel={citation ? '문헌 ' + citation.rank + ' 보고서 표' : '종합 보고서 표'} />}
  </article>;
}

function Scores({ citations, ratings, select }: {
  citations: Citation[]; ratings: Review[]; select: (page: Page) => void;
}) {
  return <section className="pp-reader-paper pp-reader-scores">
    <h2>문헌별 평가</h2>
    <div className="pp-table" tabIndex={0} role="region" aria-label="문헌별 평가">
      <table>
        <thead><tr><th scope="col">문헌</th><th scope="col">점수</th><th scope="col">인용 여부</th></tr></thead>
        <tbody>{citations.map((c, index) => <tr key={c.citationId}>
          <th scope="row"><button type="button" onClick={() => select(index)}>{c.rank}. {name(c)}</button></th>
          <td>{scoreText(ratings[index])}</td><td>{citeText(ratings[index].cited)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
}

function Inspector({ selected, update, comment, onComment, next }: {
  selected?: Review; update: (patch: Partial<Pick<Review,'score' | 'cited'>>) => void;
  comment: string; onComment: (text: string) => void; next: (() => void) | null;
}) {
  const { busy } = usePortal();
  return <aside className="pp-reader-rate" aria-label="심사관 평가">
    {selected && <>
      <div>
        <h2>문헌 {selected.rank} 평가</h2>
        <div className="pp-reader-scale" role="group" aria-label="문헌 점수">
          {[1, 2, 3, 4, 5].map(score => <button key={score} type="button" aria-label={score + '점'}
            aria-pressed={selected.score === score} disabled={busy} onClick={() => update({ score })}>{score}점</button>)}
        </div>
      </div>
      <div>
        <strong>인용 여부</strong>
        <div className="pp-reader-cite" role="group" aria-label="인용 여부">
          {([true, false, null] as const).map(cited => <button type="button" key={String(cited)}
            aria-pressed={selected.cited === cited} disabled={busy} onClick={() => update({ cited })}>
            {citeText(cited)}
          </button>)}
        </div>
      </div>
    </>}
    <label>전체 의견 (선택)
      <textarea rows={4} maxLength={6000} disabled={busy} value={comment} onChange={e => onComment(e.target.value)} />
    </label>
    {next && <button type="button" className="pp-small" disabled={busy} onClick={next}>
      {selected ? '다음 문헌' : '첫 문헌 보기'}<AppIcon name="arrow-right" size={17} />
    </button>}
  </aside>;
}

function Workspace({ job, result, current, version, changeVersion, change, go }: {
  job: Published; result: Result; current: Evaluation | null; version: number;
  changeVersion: (n: number) => void; change: Change; go: Go;
}) {
  const { bureau, busy, run, dataPrefix } = usePortal();
  const { citations, overallReportMd, shortfallReason } = result.payload;
  const hasOverall = !!overallReportMd?.trim();
  const reportCount = Number(hasOverall) + citations.filter(c => c.reportMd?.trim()).length;
  const evaluate = result.canEvaluate && !version;
  const [page, setPage] = useState<Page>(citations.length ? 0 : 'overall');
  const [ratings, setRatings] = useState<Review[]>(() => citations.map(c => {
    const rating = current?.ratings.find(r => r.citationId === c.citationId);
    return { citationId: c.citationId!, rank: c.rank, score: rating?.score ?? null, cited: rating?.cited ?? null };
  }));
  const [comment, setComment] = useState(current?.comment ?? '');
  const [saved, setSaved] = useState(!!current);
  const [changed, setChanged] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const count = ratings.filter(r => r.score !== null).length;
  const unscored = ratings.findIndex(r => r.score === null);
  const index = typeof page === 'number' ? page : -1;
  const selected = citations[index];
  const latest = Math.max(job.version || 1, result.version);
  const canEdit = result.canEdit && !version && !saved;
  const base = dataPrefix + '/results/' + result.resultId;

  function select(next: Page) {
    setPage(next);
    const area = content.current;
    if (next !== 'summary') {
      const button = area?.querySelector<HTMLButtonElement>('[data-page="' + next + '"]');
      button?.focus({ preventScroll: true });
      button?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    if (area && area.getBoundingClientRect().top < 80) area.scrollIntoView({ block: 'start' });
  }
  function edit() { setChanged(true); change('draft'); }
  function update(patch: Partial<Pick<Review,'score' | 'cited'>>) {
    setRatings(prev => prev.map((r,i) => i === index ? { ...r, ...patch } : r));
    edit();
  }
  function save() {
    if (!evaluate || busy || count !== ratings.length) return;
    run(async () => {
      await call(bureau, base + '/evaluation', 'PUT', {
        resultVersionId: result.resultVersionId, ratings, comment,
      });
      setChanged(false);
      setSaved(true);
      change('saved');
    }, '평가를 저장했습니다.');
  }

  return <>
    {(latest > 1 || canEdit || reportCount > 1) && <div className="pp-reader-tools">
      {latest > 1 && <select aria-label="납품 버전" value={version} disabled={busy} onChange={e => {
        if (changed && !confirm('저장하지 않은 평가를 버리고 다른 버전을 열까요?')) return;
        if (changed) change(saved ? 'saved' : 'clean');
        changeVersion(Number(e.target.value));
      }}>
        <option value={0}>v{latest} (최신)</option>
        {Array.from({ length: latest - 1 }, (_, i) => <option key={i} value={latest-1-i}>v{latest-1-i}</option>)}
      </select>}
      {canEdit && <button className="pp-small" disabled={busy}
        onClick={() => go({ page: 'deliver', job, result })}>결과 수정</button>}
      {reportCount > 1 && <>
        <Download path={base + '/download?format=md&part=combined&version=' + result.version}>통합 MD</Download>
        <Download path={base + '/download?format=zip&part=combined&version=' + result.version}>전체 ZIP</Download>
      </>}
    </div>}
    <div className={'pp-reader-content' + (evaluate ? ' can-evaluate' : '')} ref={content}>
      {citations.length > 0 && <nav className="pp-reader-nav" aria-label="선행기술 목록">
        {hasOverall && <button type="button" className="pp-reader-overall" data-page="overall"
          aria-pressed={page === 'overall'} onClick={() => select('overall')}>
          <AppIcon name="document-text" size={19} />종합 보고서
        </button>}
        <h2>선행기술 <small>{citations.length}건</small></h2>
        {citations.map((c,i) => <button type="button" className="pp-reader-choice" key={c.citationId}
          data-page={i} aria-pressed={page === i} onClick={() => select(i)}>
          <small>
            <span>{String(c.rank).padStart(2,'0')} · {kind(c)}
              {c.reportMd?.trim() && <><AppIcon name="document-text" size={15} /><span className="sr-only">문헌별 보고서</span></>}
            </span>
            {evaluate && <span className={ratings[i].score ? 'is-scored' : ''}>{scoreText(ratings[i])}</span>}
          </small>
          <strong>{name(c)}</strong>
        </button>)}
      </nav>}
      <div className="pp-reader-main" aria-live="polite">
        {page === 'summary' ? <Scores citations={citations} ratings={ratings} select={select} />
          : <Document key={page} result={result} citation={selected} />}
        {!citations.length && <section className="pp-reader-reason">
          <h2>선행기술 0건</h2>
          {shortfallReason && <p>{shortfallReason}</p>}
        </section>}
      </div>
      {evaluate && <Inspector selected={ratings[index]} update={update} comment={comment}
        onComment={text => { setComment(text); edit(); }}
        next={page !== 'summary' && citations.length && index < citations.length - 1 ? () => select(index+1) : null} />}
    </div>
    {!!citations.length && shortfallReason && <div className="pp-reader-reason">
      <b>문헌 수 미달 사유</b><p>{shortfallReason}</p>
    </div>}
    {evaluate && <footer className="pp-reader-footer">
      <div className="pp-reader-progress" role="status">
        {citations.length > 0 && <><span>문헌 평가 <b>{count} / {citations.length}</b></span>
          <progress aria-label="문헌 평가 진행률" max={citations.length} value={count} /></>}
      </div>
      <div className="pp-row">
        {!!citations.length && <button type="button" className="pp-small" disabled={busy}
          onClick={() => select(page === 'summary' ? Math.max(0, unscored) : 'summary')}>
          {page !== 'summary' ? '평가표 보기' : unscored < 0 ? '첫 문헌 보기' : '미평가 문헌 보기'}
        </button>}
        <button type="button" className="pp-primary pp-small" disabled={busy || count !== ratings.length || (saved && !changed)}
          onClick={save}>{saved && !changed ? '평가 완료' : '평가 저장'}</button>
      </div>
    </footer>}
  </>;
}

function ModelPanel({ job, go, change }: { job: Published; go: Go; change: Change }) {
  const { bureau, dataPrefix } = usePortal();
  const [version, setVersion] = useState(0);
  const [retry, setRetry] = useState(0);
  const path = dataPrefix + '/results/' + job.resultId;
  const response = useData<Result>(bureau, path + (version ? '?version=' + version : ''), retry);
  const result = response.data;
  const needsEvaluation = result?.canEvaluate && !version;
  const evaluation = useData<{ evaluation: Evaluation | null }>(bureau,
    needsEvaluation ? path + '/evaluation?version=' + result.version : '', retry);
  const error = response.error || evaluation.error;
  if (error) return <div className="pp-hint pp-alert" role="alert">{problem(error)}
    <button type="button" onClick={() => setRetry(n => n+1)}>다시 시도</button></div>;
  if (!result || (needsEvaluation && !evaluation.data)) return <div className="pp-wait" role="status">검색 결과 불러오는 중</div>;
  return <Workspace key={result.resultVersionId} result={result} job={job} go={go}
    current={evaluation.data?.evaluation ?? null} change={change} version={version} changeVersion={setVersion} />;
}

export function Read({ view, go }: { view: Reader; go: Go }) {
  const { busy, setDirty, dataPrefix } = usePortal();
  const back = dataPrefix ? '납품 목록' : view.from === 'requests' ? '내 의뢰' : 'AI 검색';
  const [active, setActive] = useState(view.resultId);
  const [opened, setOpened] = useState([view.resultId]);
  const [states, setStates] = useState<Record<string, 'draft' | 'saved' | 'clean'>>({});
  const jobs = (view.jobs ?? [{ ...view.job, resultId: view.resultId }]).filter((job): job is Published => !!job.resultId);
  function switchModel(id: string) {
    if (!opened.includes(id)) setOpened([...opened, id]);
    setActive(id);
  }
  return <>
    <Heading title={dataPrefix ? '납품 데모 · AI 검색 결과' : 'AI 검색 결과'} info={[numberText(view.job.applicationNumber), view.job.versionLabel, view.title].filter(Boolean).join(' · ')}>
      <button className="pp-small" disabled={busy} onClick={() => go({ page: view.from })}
        aria-label={back + (back === '내 의뢰' ? '로' : '으로') + ' 돌아가기'}>
        <AppIcon name="arrow-left" size={18} />{back}
      </button>
    </Heading>
    <div className="pp-reader-stage">
      <nav className="pp-reader-tabs" aria-label="AI 모델">
        {jobs.map(job => {
          const state = states[job.resultId];
          return <button type="button" key={job.resultId} aria-pressed={active === job.resultId}
            disabled={busy} onClick={() => switchModel(job.resultId)}>
            {modelText(job.model)}
            {state === 'draft' ? <small>평가 중</small> : (state === 'saved' || job.evaluated) && <small>평가 완료</small>}
          </button>;
        })}
      </nav>
      {/* Mount each report on first visit. Switching models preserves independent, unsaved scores. */}
      {jobs.filter(job => opened.includes(job.resultId)).map(job =>
        <div className="pp-reader-session" key={job.resultId} hidden={active !== job.resultId}>
          <ModelPanel job={job} go={go} change={state => {
            const next = { ...states, [job.resultId]: state };
            setStates(next);
            setDirty(Object.values(next).includes('draft'));
          }} />
        </div>)}
    </div>
  </>;
}
