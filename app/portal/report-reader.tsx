import { Fragment, memo, useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import AppIcon from '@/app/components/app-icon';
import LiteratureLink from '@/app/components/literature-link';
import NoticeMarkdown from '@/app/components/notice-markdown';
import { citationText } from '@/app/lib/portal/citations';
import type { ReviewMemo } from '@/app/lib/portal/request-evaluation';
import { dateText, modelText, numberText, problem, useData, usePortal } from './common';
import { useEvaluation, type EvaluationWork, type Review } from './use-evaluation';
import { SaveStatus, type ReviewState } from './evaluation-autosave';
import EvaluationResults, { OverallMemo } from './evaluation-results';
import type { Citation, Go, Job, Result, View } from './types';

type Reader = Extract<View, { page: 'read' }>;
type Published = Job & { resultId: string };
type PanelProps = {
  job: Published; go: Go; entry: 'initial' | 'switch' | 'hidden';
  change: (id: string, state: ReviewState, scored: boolean, citationId?: string) => void;
  initialCitationId?: string; nextModel?: { name: string; open: () => void };
  jumpToMemo?: () => void; memoHint?: string;
  showResults?: (citationId?: string) => void;
};

const kind = (c: Citation) => c.kind === 'patent' ? '특허' : '비특허';
const name = (c: Citation) => c.documentNumber || c.title || c.bibliography || '문헌 ' + c.rank;
const publicationDate = (c: Citation) => c.publicationDate?.replace(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/,
  (_, year, month, day) => year + '. ' + month + '.' + (day ? ' ' + day + '.' : ''));
// Align short **label** paragraphs without imposing a template on longer Markdown reports.
export const ReportMarkdown = memo(function ReportMarkdown({ markdown, tableLabel }: { markdown: string; tableLabel: string }) {
  const lines = markdown.split(/\r?\n\s*\r?\n/, 13);
  if (lines.length > 1 && lines.length <= 12) {
    const pairs = lines.map(line => /^\*\*([^*\n]{1,8})\*\*\s+([^\n]+)$/.exec(line));
    if (pairs.every(pair => pair !== null)) return <dl className="pp-reader-facts">
      {pairs.map(([, label, text], i) => <Fragment key={i}>
        <dt>{label}</dt><dd><NoticeMarkdown markdown={text} tableLabel={tableLabel} /></dd>
      </Fragment>)}
    </dl>;
  }
  return <NoticeMarkdown markdown={markdown} tableLabel={tableLabel} />;
});

function OverallReport({ markdown, delivery, jump }: { markdown: string; delivery: ReactNode; jump?: () => void }) {
  const body = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setLong(entry.contentRect.height > 260));
    observer.observe(body.current!);
    return () => observer.disconnect();
  }, []);
  return <section className="pp-reader-overall" aria-label="종합보고서" data-long={long}>
    <header className="pp-head">
      <h2><AppIcon name="document-text" size={21} />종합보고서</h2>
      <div className="pp-row">
        {delivery}
        {jump && <button type="button" className="pp-reader-jump" onClick={jump}>
          선행기술로 이동<AppIcon name="arrow-right" size={17} />
        </button>}
      </div>
    </header>
    <div ref={body}><ReportMarkdown markdown={markdown} tableLabel="종합 보고서 표" /></div>
  </section>;
}

export function CitationInfo({ citation: c, showClaims, actions }: {
  citation: Citation; showClaims: boolean; actions?: ReactNode;
}) {
  const { dataPrefix } = usePortal();
  const [copy, setCopy] = useState<'idle' | 'done' | 'manual'>('idle');
  const reference = useRef<HTMLHeadingElement | HTMLParagraphElement>(null);
  const title = c.title || name(c);
  const citation = c.kind === 'npl' ? c.bibliography?.trim() || citationText(c) : '';
  const start = citation.indexOf(title);
  const details = [
    c.documentNumber !== title && c.documentNumber,
    c.publicationDate && !citation.includes(c.publicationDate) && publicationDate(c),
    c.acquiredDate && !citation.includes('입수일 ' + c.acquiredDate) && '입수일 ' + c.acquiredDate,
    c.dateNote && !citation.includes(c.dateNote) && c.dateNote,
    showClaims && c.relatedClaims?.length && '제' + c.relatedClaims.join(', ') + '항',
  ].filter(Boolean).join(' · ');

  useEffect(() => {
    if (copy !== 'done') return;
    const timer = window.setTimeout(() => setCopy('idle'), 2000);
    return () => window.clearTimeout(timer);
  }, [copy]);

  async function copyCitation() {
    try {
      await navigator.clipboard.writeText(citation);
      setCopy('done');
    } catch {
      const text = reference.current;
      if (!text) return;
      const range = document.createRange();
      range.selectNodeContents(text);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      setCopy('manual');
    }
  }

  return <header>
    <div className="pp-reader-source">
      <span>{kind(c)}문헌 {String(c.rank).padStart(2, '0')}</span>
      {actions}
      <div className="pp-reader-source-actions">
        {!dataPrefix && <LiteratureLink reference={name(c)} url={c.url} className="pp-text">
          {c.url ? '원문 열기' : '문헌 검색'}
        </LiteratureLink>}
        {citation && <button type="button" className="pp-small pp-reader-copy" onClick={copyCitation} aria-label="인용 문구 복사">
          {copy === 'done' ? <span className="pp-tick" aria-hidden="true" /> : <AppIcon name="clipboard-list" size={16} />}
          {copy === 'done' ? '복사됨' : '인용 문구 복사'}
        </button>}
      </div>
    </div>
    {start >= 0 ? <h2 ref={reference} className="pp-reader-reference">
      {citation.slice(0, start)}<strong>{title}</strong>{citation.slice(start + title.length)}
    </h2> : <>
      <h2>{title}</h2>
      {citation && <p ref={reference} className="pp-reader-reference">{citation}</p>}
    </>}
    {copy !== 'idle' && <span role="status" className={copy === 'done' ? 'ui-sr-only' : 'pp-reader-manual'}>
      {copy === 'done' ? '인용 문구를 복사했습니다.' : '선택한 인용 문구를 Ctrl+C 또는 ⌘C로 복사하세요.'}
    </span>}
    {details && <p>{details}</p>}
  </header>;
}

export function ReportDocument({ result, citation, showClaims = true }: { result: Result; citation?: Citation; showClaims?: boolean }) {
  const markdown = (citation ? citation.reportMd : result.payload.overallReportMd)?.trim();
  if (!citation && !markdown) return null;
  return <article className="pp-reader-paper" aria-label={citation && ('문헌 ' + citation.rank + (markdown ? ' 보고서' : ' 상세'))}>
    {citation && <CitationInfo key={citation.citationId ?? citation.rank} citation={citation} showClaims={showClaims} />}
    {markdown && <ReportMarkdown markdown={markdown} tableLabel={citation ? '문헌 ' + citation.rank + ' 보고서 표' : '종합 보고서 표'} />}
  </article>;
}

function Score({ rating, choose }: { rating: Review; choose: (score: number) => void }) {
  const { busy } = usePortal();
  const scores = [1, 2, 3, 4, 5];
  return <div className="pp-reader-scale" role="radiogroup" aria-label={'문헌 ' + rating.rank + ' 점수'}>
    {scores.map((score, index) => <button key={score} type="button" role="radio" aria-label={score + '점'}
      aria-checked={rating.score === score} tabIndex={score === (rating.score ?? 1) ? 0 : -1}
      disabled={busy} onClick={() => choose(score)}
      onKeyDown={event => {
        if (busy || event.altKey || event.ctrlKey || event.metaKey) return;
        const next = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
        if (!next) return;
        event.preventDefault();
        const target = (index + next + scores.length) % scores.length;
        const buttons = event.currentTarget.parentElement?.querySelectorAll('button');
        buttons?.[target].focus({ preventScroll: true });
        choose(scores[target]);
      }}>{score}</button>)}
  </div>;
}

function CitationSwitch({ rating, choose }: { rating: Review; choose: (cited: boolean) => void }) {
  const { busy } = usePortal();
  return <button type="button" role="switch" className="pp-reader-cite" aria-label={'문헌 ' + rating.rank + ' 인용 여부'}
    aria-checked={rating.cited === true} aria-description={rating.cited === null ? '미확정' : undefined}
    disabled={busy} onClick={() => choose(!rating.cited)}>
    <span aria-hidden="true" />
    {rating.cited === null ? '미확정' : rating.cited ? '인용' : '미인용'}
  </button>;
}

export function References({ citations, ratings, selected, select, showReports = false }: {
  citations: Citation[]; ratings?: Review[]; selected: number; select: (index: number) => void; showReports?: boolean;
}) {
  const list = useRef<HTMLOListElement>(null);
  useLayoutEffect(() => {
    const container = list.current!;
    const row = container.children[selected];
    if (!row) return;
    // Scroll just the list, without moving the page past the overall report.
    const reveal = () => {
      const item = row.getBoundingClientRect();
      const bounds = container.getBoundingClientRect();
      if (container.scrollWidth > container.clientWidth) {
        container.scrollLeft += (item.left + item.right - bounds.left - bounds.right) / 2;
      } else if (item.top < bounds.top) container.scrollTop += item.top - bounds.top - 8;
      else if (item.bottom > bounds.bottom) container.scrollTop += item.bottom - bounds.bottom + 8;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(container);
    return () => observer.disconnect();
  }, [selected]);
  return <nav className="pp-reader-list" aria-label="선행기술 목록">
    <ol ref={list}>{citations.map((c, i) => {
      const rating = ratings?.[i];
      const title = c.title || name(c);
      const source = c.kind === 'patent' ? c.documentNumber : c.authors || c.publication;
      return <li key={c.citationId ?? c.rank}>
        <button type="button" className="pp-reader-choice" aria-pressed={selected === i} onClick={() => select(i)}>
          <span className="pp-reader-meta">
            <b>{String(c.rank).padStart(2, '0')}</b>{kind(c)}
            {showReports && !!c.reportMd?.trim() && <span data-scored="true"><i className="pp-tick" aria-hidden="true" />보고서</span>}
            {rating && <span data-scored={rating.score !== null}>
              {rating.score !== null && <i className="pp-tick" aria-hidden="true" />}
              {rating.score !== null ? rating.score + '점' : '미평가'}{rating.cited && ' · 인용'}
            </span>}
          </span>
          <strong>{title}</strong>
          {source && source !== title && <small>{source}</small>}
          {rating?.memo.trim() && <span className="pp-reader-has-memo"><AppIcon name="document-text" size={14} />메모</span>}
        </button>
      </li>;
    })}</ol>
  </nav>;
}

function Workspace({ job, result, work, version, changeVersion, change, go, entry, initialCitationId,
  nextModel, showResults, jumpToMemo, memoHint }: PanelProps & {
  result: Result; work?: EvaluationWork; version: number; changeVersion: (n: number) => void;
}) {
  const { busy } = usePortal();
  const { citations, overallReportMd, shortfallReason } = result.payload;
  const overall = overallReportMd?.trim();
  const evaluate = result.canEvaluate && !version;
  const { ratings, comment, setComment, submitted, state, error, update, flush, selected, select: selectCitation }
    = useEvaluation(result, work, entry === 'switch', initialCitationId);
  const citation = citations[selected];
  const list = useRef<HTMLElement>(null);
  const inspector = useRef<HTMLElement>(null);
  const rating = ratings[selected];
  const unscored = ratings.findIndex(r => r.score === null);
  const complete = unscored === -1;
  useEffect(() => {
    if (evaluate) change(job.jobId, state, complete, citation?.citationId);
  }, [change, complete, evaluate, job.jobId, state, citation?.citationId]);
  const latest = Math.max(job.version || 1, result.version);
  const canEdit = result.canEdit && !version && !submitted;

  useLayoutEffect(() => {
    const section = list.current;
    if (entry !== 'initial' || !(work?.draft || initialCitationId) || !section) return;
    // Keep the model buttons in view when possible. Skip a long overall report on resume.
    if (section.getBoundingClientRect().top > window.innerHeight / 2) {
      section.focus({ preventScroll: true });
      section.scrollIntoView({ block: 'start' });
    }
  }, [entry, work, initialCitationId]);

  function select(index: number) {
    selectCitation(index);
    const section = list.current;
    if (section && section.getBoundingClientRect().top < 0) section.scrollIntoView({ block: 'start' });
  }

  function jumpToUnscored() {
    select(unscored);
    requestAnimationFrame(() => {
      const score = inspector.current?.querySelector<HTMLButtonElement>('[role="radio"][tabindex="0"]');
      score?.focus({ preventScroll: true });
      score?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }

  const tools = <div className="pp-reader-tools">
    {showResults && <button type="button" className="pp-primary" disabled={busy} onClick={() => showResults(citation?.citationId)}>
      <AppIcon name="clipboard-list" size={18} />평가 결과 보기
    </button>}
    {latest > 1 && <select aria-label="납품 버전" value={version} disabled={busy} onChange={async e => {
      const target = Number(e.target.value);
      if (await flush()) changeVersion(target);
    }}>
      <option value={0}>v{latest} (최신)</option>
      {Array.from({ length: latest - 1 }, (_, i) => <option key={i} value={latest-1-i}>v{latest-1-i}</option>)}
    </select>}
    {canEdit && <button className="pp-small" disabled={busy}
      onClick={() => go({ page: 'deliver', job, result })}>결과 수정</button>}
  </div>;
  const delivery = <div className="pp-reader-delivery">
    <strong>{modelText(job.model)}</strong><time dateTime={result.deliveredAt}>{dateText(result.deliveredAt)} 납품</time>
  </div>;
  const saveStatus = <SaveStatus state={state} error={error} flush={flush} />;
  const finish = evaluate && complete && <footer className="pp-reader-footer">
    <label className="pp-reader-comment">
      <span>모델별 의견 <small>(선택)</small></span>
      <textarea rows={3} maxLength={6000} disabled={busy} value={comment}
        onBlur={flush} onChange={e => setComment(e.target.value)} />
    </label>
    {saveStatus}
    {nextModel && <button type="button" className="pp-primary" disabled={busy} onClick={nextModel.open}>
      {nextModel.name} 평가하기<AppIcon name="arrow-right" size={17} />
    </button>}
    {memoHint && <small role="status">{memoHint}</small>}
  </footer>;
  return <>
    {tools}
    {overall && <OverallReport markdown={overall} delivery={delivery} jump={citations.length ? () => {
      list.current?.focus({ preventScroll: true });
      list.current?.scrollIntoView({ block: 'start' });
    } : undefined} />}
    <section className="pp-reader-references" ref={list} tabIndex={-1} aria-label="선행기술">
      <header className="pp-head">
        <h2>선행기술 <small>{citations.length}건</small></h2>
        {!overall && delivery}
        <div className="pp-reader-actions">
          {evaluate && !complete && <button className="pp-next-score" type="button" disabled={busy} onClick={jumpToUnscored}
            aria-label="미평가로 이동">
            <span>미평가<span>로 이동</span></span><AppIcon name="arrow-right" size={16} />
          </button>}
          {jumpToMemo && <button className="pp-next-score pp-eval-jump" type="button" disabled={busy} onClick={jumpToMemo}>
            전체 메모<AppIcon name="arrow-right" size={16} />
          </button>}
          {citations.length > 1 && <div className="pp-reader-step">
            <button type="button" disabled={selected === 0} aria-label="이전 문헌" onClick={() => select(selected - 1)}>
              <AppIcon name="arrow-left" size={17} />
            </button>
            <span aria-live="polite"><b>{citation.rank}</b> / {citations.length}</span>
            <button type="button" disabled={selected === citations.length - 1} aria-label="다음 문헌" onClick={() => select(selected + 1)}>
              <AppIcon name="arrow-right" size={17} />
            </button>
          </div>}
        </div>
      </header>
      {citation && <div className="pp-reader-layout" data-evaluate={evaluate}>
        <References citations={citations} ratings={evaluate ? ratings : undefined} selected={selected} select={select} />
        <ReportDocument result={result} citation={citation} showClaims={!evaluate} />
        {evaluate && <aside className="pp-reader-inspector pp-reader-evaluation" aria-label="문헌 평가" ref={inspector}>
          <h3>품질 평가</h3>
          <Score rating={rating} choose={score => update(selected, 'score', score)} />
          <div className="pp-reader-decision">
            <h3>인용 여부</h3>
            <CitationSwitch rating={rating} choose={cited => update(selected, 'cited', cited)} />
          </div>
          <label className="pp-reader-memo">
            <span>문헌 메모 <small>(선택)</small></span>
            <textarea key={rating.citationId} rows={3} maxLength={2000} disabled={busy}
              aria-label={'문헌 ' + rating.rank + ' 메모 (선택)'} value={rating.memo}
              onBlur={flush} onChange={e => update(selected, 'memo', e.target.value)} />
          </label>
          {complete ? finish : saveStatus}
        </aside>}
      </div>}
      {shortfallReason && <p className="pp-reader-reason"><strong>문헌 수 미달 사유</strong> {shortfallReason}</p>}
      {!citation && finish}
    </section>
  </>;
}

function ModelPanel(props: PanelProps) {
  const { job } = props;
  const { bureau, dataPrefix } = usePortal();
  const [{ version, revision }, setRequest] = useState({ version: 0, revision: 0 });
  // Returning from a read-only version must fetch the latest autosave before mounting the form.
  function loadVersion(next: number) {
    setRequest(prev => ({ version: next, revision: prev.revision + 1 }));
  }
  const path = dataPrefix + '/results/' + job.resultId;
  const response = useData<Result>(bureau, path + (version ? '?version=' + version : ''), revision);
  const result = response.data;
  const needsEvaluation = result?.canEvaluate && !version;
  const evaluation = useData<EvaluationWork>(bureau,
    needsEvaluation ? path + '/evaluation?draft=1&version=' + result.version : '', revision);
  const error = response.error || evaluation.error;
  if (error) return <div className="pp-hint pp-alert" role="alert">{problem(error)}
    <button type="button" onClick={() => loadVersion(version)}>다시 시도</button></div>;
  if (!result || (needsEvaluation && !evaluation.data)) return <div className="pp-wait" role="status">검색 결과 불러오는 중</div>;
  return <Workspace key={result.resultVersionId} {...props} result={result}
    work={evaluation.data} version={version} changeVersion={loadVersion} />;
}

export function ReportContext({ job, back, title, onBack }: {
  job: Job; back: '내 의뢰' | 'AI 검색'; title: string; onBack: () => void;
}) {
  const { busy, dataPrefix } = usePortal();
  return <nav className="pp-reader-context" aria-label="현재 위치">
    <button disabled={busy} onClick={onBack}
      aria-label={back + (back === '내 의뢰' ? '로' : '으로') + ' 돌아가기'}>
      <AppIcon name="arrow-left" size={18} />{back}
    </button>
    <span className="pp-chevron pp-chevron-right" aria-hidden="true" />
    <strong>{title}</strong>
    {dataPrefix && <span className="pp-demo-label">데모</span>}
    <span className="pp-reader-identity">
      <span className="pp-reader-number">{numberText(job.applicationNumber)}</span>
      {job.versionLabel && <span className="pp-reader-version">{job.versionLabel}</span>}
    </span>
  </nav>;
}

export function Read({ view, go }: { view: Reader; go: Go }) {
  const { bureau, dataPrefix, busy, flushEvaluations } = usePortal();
  const back = view.from === 'requests' ? '내 의뢰' : 'AI 검색';
  const [active, setActive] = useState(view.resultId);
  const [opened, setOpened] = useState([view.resultId]);
  const [screen, setScreen] = useState<'initial' | 'summary' | 'review'>(view.showResults ? 'summary' : 'initial');
  const summary = screen === 'summary';
  const [target, setTarget] = useState<string>();
  const [submitted, setSubmitted] = useState(!!view.jobs?.every(job => job.evaluated));
  const title = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (summary) title.current?.focus({ preventScroll: true });
  }, [summary]);
  const [states, setStates] = useState<Record<string, { state: ReviewState; scored: boolean; citationId?: string }>>({});
  const change = useCallback((id: string, state: ReviewState, scored: boolean, citationId?: string) => {
    setStates(prev => prev[id]?.state === state && prev[id].scored === scored && prev[id].citationId === citationId
      ? prev : { ...prev, [id]: { state, scored, citationId } });
  }, []);
  const jobs = (view.jobs ?? [{ ...view.job, resultId: view.resultId }]).filter((job): job is Published => !!job.resultId);
  // One private memo for the request, including scores saved in models we haven't reopened.
  const memoInput = useRef<HTMLTextAreaElement>(null);
  const [memoRevision, setMemoRevision] = useState(0);
  const waiting = view.jobs?.filter(job => !job.resultId) ?? [];
  const memoPath = !summary && view.from === 'requests' && !waiting.length
    ? dataPrefix + '/requests/' + view.job.requestId + '/evaluation?memo=1' : '';
  const { data: note, error: memoError } = useData<ReviewMemo>(bureau, memoPath, memoRevision);
  const unscored = jobs.filter(job => !submitted && !job.evaluated &&
    !(states[job.jobId]?.scored ?? note?.scoredDrafts.includes(job.jobId)));
  const ready = !!note && !unscored.length;
  const reviewing = ready && (submitted || screen === 'review');
  const next = unscored.find(job => job.resultId !== active);
  const memoHint = waiting.length ? waiting.map(job => modelText(job.model)).join(', ') + ' 검색 결과를 기다리고 있습니다.'
    : view.from === 'jobs' ? '내 의뢰에서 모든 모델의 평가를 함께 제출할 수 있습니다.' : undefined;
  function jumpToMemo() {
    memoInput.current?.focus({ preventScroll: true });
    memoInput.current?.scrollIntoView({ block: 'center' });
  }
  async function showResults(citationId?: string) {
    if ((await flushEvaluations())?.includes(false)) return;
    setTarget(citationId);
    setScreen('summary');
    window.scrollTo(0, 0);
  }
  // Open once after the final autosave. A document reopened from the preview stays editable.
  const autoReview = screen === 'initial' && ready && !submitted && !!states[active]?.scored && !busy &&
    !Object.values(states).some(item => item.state === 'saving' || item.state === 'error');
  const reviewReady = useEffectEvent(() => showResults(states[active]?.citationId));
  useEffect(() => {
    if (!autoReview) return;
    const frame = requestAnimationFrame(() => void reviewReady());
    return () => cancelAnimationFrame(frame);
  }, [autoReview]);
  function onSubmitted() {
    setSubmitted(true);
    setStates({});
  }
  async function openDocument(id = active, citationId = target) {
    if ((await flushEvaluations())?.includes(false)) return;
    setTarget(citationId);
    setActive(id);
    setOpened([id]);
    setMemoRevision(n => n + 1);
    setScreen('review');
    window.scrollTo(0, 0);
    title.current?.focus({ preventScroll: true });
  }
  function switchModel(id: string) {
    if (active === id) return;
    void flushEvaluations();
    if (!opened.includes(id)) setOpened([...opened, id]);
    setActive(id);
  }
  function modelStatus(job: Published, current: boolean) {
    const state = states[job.jobId]?.state ?? (!submitted && job.draftAt != null ? 'draft' : undefined);
    if (state === 'error') return <small data-state="error">저장 실패</small>;
    if (state === 'saving') return !current && <small data-state="draft">저장 중</small>;
    if (state === 'saved' || (state !== 'draft' && (submitted || job.evaluated)))
      return <small><span className="pp-tick" aria-hidden="true" />평가 완료</small>;
    if (note && !unscored.includes(job))
      return <small><span className="pp-tick" aria-hidden="true" />점수 입력 완료</small>;
    return state === 'draft' && !current && <small data-state="draft">임시 저장</small>;
  }
  const models = jobs.length > 1 && <nav className="pp-reader-tabs pp-reader-models" aria-label="AI 모델">
    {jobs.map(job => {
      const current = active === job.resultId;
      return <button type="button" key={job.resultId} aria-pressed={current}
        disabled={busy} onClick={() => switchModel(job.resultId)}>
        {modelText(job.model)}
        {modelStatus(job, current)}
      </button>;
    })}
  </nav>;
  return <>
    <ReportContext job={view.job} back={back} title={summary ? '평가 결과' : 'AI 검색 결과'} onBack={() => go({ page: view.from })} />
    <div className="pp-reader-stage">
      <div className="pp-reader-heading">
        <h1 ref={title} tabIndex={-1}>{view.title}</h1>
        {summary && <button type="button" className="pp-small" disabled={busy} onClick={() => openDocument()}>
          <AppIcon name="arrow-left" size={17} />문헌 평가 보기
        </button>}
      </div>
      {summary ? <EvaluationResults requestId={view.job.requestId} openDocument={openDocument} onSubmitted={onSubmitted} /> : models}
      {/* Keep each visited report and its save queue mounted when switching models. */}
      {!summary && jobs.filter(job => opened.includes(job.resultId)).map(job =>
        <div className="pp-reader-session" key={job.resultId} hidden={active !== job.resultId}>
          <ModelPanel job={job} go={go} change={change}
            nextModel={next ? { name: modelText(next.model), open: () => switchModel(next.resultId) } : undefined}
            jumpToMemo={reviewing ? jumpToMemo : undefined} memoHint={memoHint}
            showResults={reviewing ? showResults : undefined} initialCitationId={opened[0] === job.resultId ? target : undefined}
            entry={active !== job.resultId ? 'hidden' : opened.length === 1 ? 'initial' : 'switch'} />
        </div>)}
      {reviewing && note && <div className="pp-eval-summary">
        <OverallMemo path={memoPath} data={note} input={memoInput} />
      </div>}
      {!!memoError && <div className="pp-eval-summary">
        <div className="pp-hint pp-alert" role="alert">평가 진행 상황을 불러오지 못했습니다. {problem(memoError)}
          <button type="button" onClick={() => setMemoRevision(n => n + 1)}>다시 시도</button>
        </div>
      </div>}
    </div>
  </>;
}
