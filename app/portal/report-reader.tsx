import { Fragment, memo, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import AppIcon from '@/app/components/app-icon';
import LiteratureLink from '@/app/components/literature-link';
import NoticeMarkdown from '@/app/components/notice-markdown';
import { citationLabel, citationText } from '@/app/lib/portal/citations';
import { isRated, nextUnratedIndex, type EvaluationProgress } from '@/app/lib/portal/request-evaluation';
import { dateText, modelText, numberText, problem, useData, usePortal } from './common';
import { useEvaluation, type EvaluationWork, type ModelEntry, type Review } from './use-evaluation';
import { SaveStatus, type ReviewState } from './autosave';
import EvaluationResults from './evaluation-results';
import type { Citation, Go, Job, Result, View } from './types';

type Reader = Extract<View, { page: 'read' }>;
type Published = Job & { resultId: string };
type PanelProps = {
  job: Published; go: Go; entry: ModelEntry; fromRequests: boolean;
  version: number; changeVersion: (n: number) => void;
  change: (id: string, state: ReviewState, complete: boolean) => void;
  initialCitationId?: string; nextModel?: { name: string; open: () => void };
  pendingHint?: string;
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
        <dt>{label}</dt><dd><NoticeMarkdown variant="report" markdown={text} tableLabel={tableLabel} /></dd>
      </Fragment>)}
    </dl>;
  }
  return <NoticeMarkdown variant="report" markdown={markdown} tableLabel={tableLabel} />;
});

function OverallReport({ markdown, delivery, jump, evaluate }: {
  markdown: string; delivery: ReactNode; jump?: () => void; evaluate: boolean;
}) {
  const bodyId = useId();
  const section = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const collapsed = long && !expanded;

  useLayoutEffect(() => {
    // Measure the full Markdown, even while its parent clips the preview.
    const node = body.current!;
    const measure = () => {
      const height = node.getBoundingClientRect().height;
      if (height) setLong(height > 204); // 160px preview plus the toggle
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return <section ref={section} className="pp-reader-overall" aria-label="종합보고서" data-long={long}>
    <header className="pp-head">
      <h2><AppIcon name="document-text" size={21} />종합보고서</h2>
      <div className="pp-row">
        {delivery}
        {jump && <button type="button" className="pp-reader-jump" onClick={jump}>
          {evaluate ? '문헌 평가로 이동' : '선행기술로 이동'}<AppIcon name="arrow-right" size={17} />
        </button>}
      </div>
    </header>
    <div className="pp-overall-content">
      <div id={bodyId} inert={collapsed}>
        <div ref={body} tabIndex={-1}><ReportMarkdown markdown={markdown} tableLabel="종합 보고서 표" /></div>
      </div>
      {long && <button type="button" className="pp-overall-toggle" aria-expanded={expanded} aria-controls={bodyId}
        onClick={event => {
          setExpanded(!expanded);
          if (expanded) requestAnimationFrame(() => section.current?.scrollIntoView({ block: 'nearest' }));
          else if (event.detail === 0) requestAnimationFrame(() => body.current?.focus({ preventScroll: true }));
        }}>
        {expanded ? '접기' : '전체 펼치기'}<span className="pp-chevron" aria-hidden="true" />
      </button>}
    </div>
  </section>;
}

export function CitationInfo({ citation: c, showClaims, actions, fromRequests = false }: {
  citation: Citation; showClaims: boolean; actions?: ReactNode; fromRequests?: boolean;
}) {
  const { dataPrefix } = usePortal();
  const [copy, setCopy] = useState<'idle' | 'done' | 'manual'>('idle');
  const reference = useRef<HTMLHeadingElement | HTMLParagraphElement>(null);
  const label = citationLabel(c, fromRequests);
  const title = label.title || name(c);
  const citation = c.kind === 'npl' ? c.bibliography?.trim() || citationText(c) : '';
  const start = citation.indexOf(title);
  const details = [
    label.subtitle,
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

  return <header data-from-requests={fromRequests}>
    <div className="pp-reader-source">
      <span>{kind(c)}문헌 {String(c.rank).padStart(2, '0')}</span>
      {actions}
      <div className="pp-reader-source-actions">
        {!dataPrefix && <LiteratureLink reference={name(c)} url={c.url} className="pp-text">
          {c.url ? '원문 열기' : '문헌 검색'}
        </LiteratureLink>}
        {citation && <button type="button" className="pp-small pp-reader-copy" onClick={copyCitation} aria-label="인용 문구 복사">
          {copy === 'done' ? <span className="pp-tick" aria-hidden="true" /> : <AppIcon name="copy" size={16} />}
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

export function ReportDocument({ result, citation, showClaims = true, fromRequests }: {
  result: Result; citation?: Citation; showClaims?: boolean; fromRequests?: boolean;
}) {
  const markdown = (citation ? citation.reportMd : result.payload.overallReportMd)?.trim();
  if (!citation && !markdown) return null;
  return <article className="pp-reader-paper" aria-label={citation && ('문헌 ' + citation.rank + (markdown ? ' 보고서' : ' 상세'))}>
    {citation && <CitationInfo key={citation.citationId ?? citation.rank} citation={citation} showClaims={showClaims}
      fromRequests={fromRequests} />}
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

function CitationChoice({ rating, choose }: { rating: Review; choose: (cited: boolean | null) => void }) {
  const { busy } = usePortal();
  return <div className="pp-reader-decision">
    <h3>인용 여부{rating.cited === null && <small>미선택</small>}</h3>
    <div className="pp-reader-cite" role="group" aria-label={'문헌 ' + rating.rank + ' 인용 여부'}>
      {[true, false].map(cited => {
        const selected = rating.cited === cited;
        return <button type="button" key={String(cited)} aria-pressed={selected} disabled={busy}
          title={selected ? '다시 누르면 선택이 해제됩니다.' : undefined}
          onClick={() => choose(selected ? null : cited)}>
          {selected && <span className="pp-tick" aria-hidden="true" />}
          {cited ? '인용' : '미인용'}
        </button>;
      })}
    </div>
  </div>;
}

function RatingStatus({ rating }: { rating: Review }) {
  const complete = isRated(rating);
  const score = rating.score === null ? '미채점' : rating.score + '점';
  const decision = rating.cited === null ? '인용 미정' : rating.cited ? '인용' : '미인용';
  return <span data-scored={complete}>
    {complete && <i className="pp-tick" aria-hidden="true" />}
    {rating.score === null && rating.cited === null ? '미평가' : score + ' · ' + decision}
  </span>;
}

export function References({ citations, ratings, selected, select, showReports = false, fromRequests = false }: {
  citations: Citation[]; ratings?: Review[]; selected: number; select: (index: number) => void; showReports?: boolean;
  fromRequests?: boolean;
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
      const label = citationLabel(c, fromRequests);
      const title = label.title || name(c);
      const source = c.kind === 'patent' ? label.subtitle : c.authors || c.publication;
      return <li key={c.citationId ?? c.rank}>
        <button type="button" className="pp-reader-choice" aria-pressed={selected === i} onClick={() => select(i)}>
          <span className="pp-reader-meta">
            <b>{String(c.rank).padStart(2, '0')}</b>{kind(c)}
            {showReports && !!c.reportMd?.trim() && <span data-scored="true"><i className="pp-tick" aria-hidden="true" />보고서</span>}
            {rating && <RatingStatus rating={rating} />}
          </span>
          <strong>{title}</strong>
          {source && source !== title && <small>{source}</small>}
          {rating?.memo.trim() && <span className="pp-reader-has-memo"><AppIcon name="document-text" size={14} />피드백</span>}
        </button>
      </li>;
    })}</ol>
  </nav>;
}

function Workspace({ job, result, work, version, changeVersion, change, go, entry, initialCitationId, fromRequests,
  nextModel, showResults, pendingHint }: PanelProps & {
  result: Result; work?: EvaluationWork;
}) {
  const { busy } = usePortal();
  const { citations, overallReportMd, shortfallReason } = result.payload;
  const overall = overallReportMd?.trim();
  const { ratings, submitted, state, error, update, flush, compare, selected, select: selectCitation }
    = useEvaluation(result, work, entry, initialCitationId);
  const evaluate = result.canEvaluate && !submitted && !version;
  const reviewing = evaluate || submitted;
  const citation = citations[selected];
  const list = useRef<HTMLElement>(null);
  const inspector = useRef<HTMLElement>(null);
  const rating = ratings[selected];
  const nextIndex = nextUnratedIndex(ratings, selected);
  const remaining = ratings.filter(r => !isRated(r)).length;
  const complete = submitted || nextIndex === -1;
  const nextDocument = !complete && nextIndex !== selected;
  useEffect(() => {
    if (reviewing) change(job.jobId, state, complete);
  }, [change, complete, reviewing, job.jobId, state]);
  const latest = Math.max(job.version || 1, result.version);
  const canEdit = result.canEdit && !version && !submitted;
  const rated = evaluate && !!rating && isRated(rating);
  const citationId = rating?.citationId;
  const previous = useRef({ citationId, rated });

  useLayoutEffect(() => {
    // Reveal the button after a decision, never on resume or while typing feedback.
    const panel = inspector.current;
    if (rated && !previous.current.rated && previous.current.citationId === citationId &&
        panel && panel.clientHeight < window.innerHeight) {
      panel.querySelector('.pp-reader-footer button')?.scrollIntoView({ block: 'nearest' });
    }
    previous.current = { citationId, rated };
  }, [rated, citationId]);

  useLayoutEffect(() => {
    const section = list.current;
    if (!section) return;
    if (entry === 'next') {
      section.focus({ preventScroll: true });
      section.scrollIntoView({ block: 'start' });
      return;
    }
    if (entry !== 'initial' || !(work?.draft || initialCitationId)) return;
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

  function jumpToIncomplete() {
    const incomplete = ratings.findIndex(r => !isRated(r));
    if (incomplete < 0) return;
    select(incomplete);
    const selector = ratings[incomplete].score === null ? '[role="radio"][tabindex="0"]' : '.pp-reader-cite button';
    requestAnimationFrame(() => {
      const field = inspector.current?.querySelector<HTMLButtonElement>(selector);
      field?.focus({ preventScroll: true });
      field?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }

  const finish = complete && showResults;
  function advance() {
    if (finish) return finish(citation?.citationId);
    if (nextDocument) {
      select(nextIndex);
      list.current?.focus({ preventScroll: true });
    } else if (!complete) jumpToIncomplete();
    else nextModel?.open();
  }

  const tools = <div className="pp-reader-tools">
    {!fromRequests && latest > 1 && <select aria-label="납품 버전" value={version} disabled={busy} onChange={async e => {
      const target = Number(e.target.value);
      if (await flush()) changeVersion(target);
    }}>
      <option value={0}>v{latest} (최신)</option>
      {Array.from({ length: latest - 1 }, (_, i) => <option key={i} value={latest-1-i}>v{latest-1-i}</option>)}
    </select>}
    {!fromRequests && canEdit && <button className="pp-small" disabled={busy}
      onClick={() => go({ page: 'deliver', job, result })}>{job.hasDeliveryDraft ? '수정 이어서 작성' : '결과 수정'}</button>}
  </div>;
  const delivery = <div className="pp-reader-delivery">
    <strong>{modelText(job.model)}</strong><time dateTime={result.deliveredAt}>{dateText(result.deliveredAt)} {fromRequests ? '조사 완료' : '납품'}</time>
  </div>;
  const nextLabel = finish ? (submitted ? '평가 결과 보기' : '제출 전 확인')
    : nextDocument ? '문헌 ' + ratings[nextIndex].rank + ' 평가'
    : !complete ? (rating.score === null ? '점수 선택' : '인용 여부 선택')
    : '다음 모델 평가';
  const actions = reviewing && <footer className="pp-reader-footer">
    {finish || !complete || nextModel ? <button type="button" className="pp-primary pp-reader-results" disabled={busy}
      title={!finish && complete && nextModel ? nextModel.name + ' 평가로 이동' : undefined} onClick={advance}>
      {nextLabel}<AppIcon name="arrow-right" size={20} />
    </button> : pendingHint && <small role="status">{pendingHint}</small>}
  </footer>;
  return <>
    {tools}
    {overall && <OverallReport markdown={overall} delivery={delivery} evaluate={evaluate} jump={citations.length ? () => {
      list.current?.focus({ preventScroll: true });
      list.current?.scrollIntoView({ block: 'start' });
    } : undefined} />}
    <section className="pp-reader-references" ref={list} tabIndex={-1} aria-label="선행기술">
      <header className="pp-head">
        <h2>선행기술 <small>{citations.length}건</small></h2>
        {!overall && delivery}
        <div className="pp-reader-actions">
          {evaluate && !complete && <button className="pp-next-score" type="button" disabled={busy} onClick={jumpToIncomplete}
            aria-label={'미평가 ' + remaining + '건 중 첫 미입력 항목으로 이동'}>
            <span>미평가 {remaining}건</span><AppIcon name="arrow-right" size={16} />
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
      {citation && <div className="pp-reader-layout" data-evaluate={reviewing}>
        <References citations={citations} ratings={reviewing ? ratings : undefined} selected={selected} select={select}
          fromRequests={fromRequests} />
        <ReportDocument result={result} citation={citation} showClaims={!reviewing} fromRequests={fromRequests} />
        {submitted && <aside className="pp-reader-inspector pp-reader-evaluation" aria-label="제출한 문헌 평가">
          <h3>품질 점수 <strong>{rating.score}점</strong></h3>
          <h3 className="pp-reader-decision">인용 여부 <strong>{rating.cited == null ? '미선택' : rating.cited ? '인용' : '미인용'}</strong></h3>
          {rating.memo && <div className="pp-reader-memo">
            <h3>문헌별 피드백</h3><p className="pp-saved-feedback">{rating.memo}</p>
          </div>}
          {actions}
        </aside>}
        {evaluate && <aside className="pp-reader-inspector pp-reader-evaluation" aria-label="문헌 평가" ref={inspector}>
          <h3>품질 점수{rating.score === null && <small>미선택</small>}</h3>
          <Score rating={rating} choose={score => update(selected, 'score', score)} />
          <CitationChoice rating={rating} choose={cited => update(selected, 'cited', cited)} />
          <label className="pp-reader-memo">
            <span>문헌별 피드백 <small>(선택)</small></span>
            <textarea key={rating.citationId} rows={3} maxLength={2000} disabled={busy}
              aria-label={'문헌별 피드백 (선택) · 문헌 ' + rating.rank} value={rating.memo}
              onBlur={flush} onChange={e => update(selected, 'memo', e.target.value)} />
          </label>
          <SaveStatus state={state} error={error} flush={flush} compare={compare} />
          {actions}
        </aside>}
      </div>}
      {shortfallReason && <p className="pp-reader-reason"><strong>문헌 수 미달 사유</strong> {shortfallReason}</p>}
      {!citation && actions}
    </section>
  </>;
}

function ModelPanel(props: PanelProps) {
  const { job, version } = props;
  const { bureau, dataPrefix } = usePortal();
  const [revision, setRevision] = useState(0);
  const path = dataPrefix + '/results/' + job.resultId;
  const response = useData<Result>(bureau, path + (version ? '?version=' + version : ''), revision);
  const result = response.data;
  const needsEvaluation = result?.canReadEvaluation && !version;
  const evaluation = useData<EvaluationWork>(bureau, needsEvaluation ? path + '/evaluation?draft=1' : '', revision);
  const error = response.error || evaluation.error ||
    (evaluation.data && evaluation.data.resultVersionId !== result?.resultVersionId && new Error('조사 결과가 변경되었습니다.'));
  if (error) return <div className="pp-hint pp-alert" role="alert">{problem(error)}
    <button type="button" onClick={() => setRevision(n => n + 1)}>다시 시도</button></div>;
  if (!result || (needsEvaluation && !evaluation.data)) return <div className="pp-wait" role="status">검색 결과 불러오는 중</div>;
  return <Workspace key={result.resultVersionId} {...props} result={result} work={evaluation.data} />;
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
  const { bureau, dataPrefix, busy, flushSaves } = usePortal();
  const back = view.from === 'requests' ? '내 의뢰' : 'AI 검색';
  const [{ id: active, entry }, setActive] = useState<{ id: string; entry: ModelEntry }>({ id: view.resultId, entry: 'initial' });
  // Version 0 follows the latest delivery. Manual tab changes preserve a read-only version.
  const [opened, setOpened] = useState<Record<string, number>>({ [view.resultId]: 0 });
  const [summary, setSummary] = useState(!!view.showResults);
  const [target, setTarget] = useState<string>();
  const [submitted, setSubmitted] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (summary) title.current?.focus({ preventScroll: true });
  }, [summary]);
  const [states, setStates] = useState<Record<string, { state: ReviewState; complete: boolean }>>({});
  const change = useCallback((id: string, state: ReviewState, complete: boolean) => {
    setStates(prev => prev[id]?.state === state && prev[id].complete === complete
      ? prev : { ...prev, [id]: { state, complete } });
  }, []);
  const jobs = (view.jobs ?? [{ ...view.job, resultId: view.resultId }]).filter((job): job is Published => !!job.resultId);
  const finalized = submitted || view.showResults || jobs.every(job => job.evaluated);
  const summaryTitle = finalized ? '평가 결과' : '제출 전 확인';
  const [progressRevision, setProgressRevision] = useState(0);
  const waiting = view.jobs?.filter(job => !job.resultId) ?? [];
  const progressPath = !summary && view.from === 'requests' && !waiting.length
    ? dataPrefix + '/requests/' + view.job.requestId + '/evaluation?progress=1' : '';
  const { data: progress, error: progressError } = useData<EvaluationProgress>(bureau, progressPath, progressRevision);
  // Local inputs take precedence over saved progress, including a cleared citation decision.
  const incomplete = jobs.filter(job => {
    const complete = states[job.jobId]?.complete ?? progress?.completedJobIds.includes(job.jobId);
    return !submitted && !job.evaluated && !complete;
  });
  const ready = !!progress && !incomplete.length;
  const activeIndex = jobs.findIndex(job => job.resultId === active);
  const next = progressPath && !progress ? undefined : [...jobs.slice(activeIndex + 1), ...jobs.slice(0, activeIndex)]
    .find(job => incomplete.includes(job));
  const pendingHint = waiting.length ? '남은 결과가 도착하면 함께 제출할 수 있습니다.'
    : view.from === 'jobs' ? '내 의뢰에서 모든 모델의 평가를 함께 제출할 수 있습니다.' : undefined;
  async function showResults(citationId?: string) {
    if ((await flushSaves())?.includes(false)) return;
    setTarget(citationId);
    setSummary(true);
    window.scrollTo(0, 0);
  }
  function onSubmitted() {
    setSubmitted(true);
  }
  async function openDocument(id = active, citationId = target) {
    if ((await flushSaves())?.includes(false)) return;
    setTarget(citationId);
    setActive({ id, entry: 'initial' });
    setOpened({ [id]: 0 });
    setStates({});
    setProgressRevision(n => n + 1);
    setSummary(false);
    window.scrollTo(0, 0);
    title.current?.focus({ preventScroll: true });
  }
  function switchModel(id: string, entry: 'switch' | 'next' = 'switch') {
    if (active === id) return;
    void flushSaves();
    if (opened[id] === undefined || entry === 'next') setOpened(prev => ({ ...prev, [id]: 0 }));
    setActive({ id, entry });
  }
  function modelStatus(job: Published, current: boolean) {
    if (submitted || job.evaluated) return <small><span className="pp-tick" aria-hidden="true" />평가 완료</small>;
    const state = states[job.jobId]?.state ?? (job.draftAt != null ? 'draft' : undefined);
    if (state === 'error') return <small data-state="error">저장 실패</small>;
    // Switching to a read-only version already awaited the last save before unmounting the editor.
    if (state === 'saving' && opened[job.resultId] === 0) return !current && <small data-state="draft">저장 중</small>;
    if (!incomplete.includes(job)) {
      return <small><span className="pp-tick" aria-hidden="true" />{state === 'saved' ? '평가 완료' : '입력 완료'}</small>;
    }
    return (state === 'draft' || state === 'saving') && !current && <small data-state="draft">임시 저장</small>;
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
    <ReportContext job={view.job} back={back} title={summary ? summaryTitle : 'AI 검색 결과'}
      onBack={() => go({ page: view.from })} />
    <div className="pp-reader-stage">
      <div className="pp-reader-heading">
        <h1 ref={title} tabIndex={-1}>{view.title}</h1>
        {waiting.length > 0 && <small className="pp-partial-result" role="status">
          결과 {jobs.length}/{jobs.length + waiting.length}건 도착 · {waiting.map(job => modelText(job.model)).join(', ')} 결과 대기
        </small>}
        {summary && <button type="button" className="pp-small" disabled={busy} onClick={() => openDocument()}>
          <AppIcon name="arrow-left" size={17} />{finalized ? '조사 결과 보기' : '문헌 평가 보기'}
        </button>}
      </div>
      {summary ? <EvaluationResults requestId={view.job.requestId} openDocument={openDocument}
        onSubmitted={onSubmitted} back={() => go({ page: 'requests' })} /> : models}
      {/* Keep each visited report and its save queue mounted when switching models. */}
      {!summary && jobs.filter(job => opened[job.resultId] !== undefined).map(job =>
        <div className="pp-reader-session" key={job.resultId} hidden={active !== job.resultId}>
          <ModelPanel key={opened[job.resultId]} version={opened[job.resultId]}
            changeVersion={version => setOpened(prev => ({ ...prev, [job.resultId]: version }))}
            job={job} go={go} change={change} fromRequests={view.from === 'requests'}
            nextModel={next ? { name: modelText(next.model), open: () => switchModel(next.resultId, 'next') } : undefined}
            pendingHint={pendingHint} showResults={ready ? showResults : undefined}
            initialCitationId={active === job.resultId && entry === 'initial' ? target : undefined}
            entry={active === job.resultId ? entry : 'hidden'} />
        </div>)}
      {!!progressError && <div className="pp-eval-summary">
        <div className="pp-hint pp-alert" role="alert">평가 진행 상황을 불러오지 못했습니다. {problem(progressError)}
          <button type="button" onClick={() => setProgressRevision(n => n + 1)}>다시 시도</button>
        </div>
      </div>}
    </div>
  </>;
}
