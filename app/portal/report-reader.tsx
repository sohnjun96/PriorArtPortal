import { Fragment, memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import AppIcon from '@/app/components/app-icon';
import LiteratureLink from '@/app/components/literature-link';
import NoticeMarkdown from '@/app/components/notice-markdown';
import { citationText } from '@/app/lib/portal/citations';
import { call, dateText, modelText, numberText, problem, useData, usePortal } from './common';
import type { Citation, Evaluation, Go, Job, Rating, Result, View } from './types';

type Reader = Extract<View, { page: 'read' }>;
type Review = Omit<Rating, 'score'> & { score: number | null };
type Update = (index: number, patch: Partial<Pick<Review, 'score' | 'cited'>>) => void;
type Change = (state: 'draft' | 'saved' | 'clean') => void;
type Published = Job & { resultId: string };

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

function OverallReport({ markdown, delivery, jump, collapsible }: {
  markdown: string; delivery: ReactNode; jump?: () => void; collapsible: boolean;
}) {
  const body = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [expanded, setExpanded] = useState(!collapsible);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setLong(entry.contentRect.height > 260));
    observer.observe(body.current!);
    return () => observer.disconnect();
  }, []);
  const title = <><AppIcon name="document-text" size={21} />종합보고서</>;
  return <section className="pp-reader-overall" aria-label="종합보고서" data-long={long} data-expanded={expanded}>
    <header className="pp-head">
      <h2>{collapsible ? <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {title}<span className="pp-chevron" aria-hidden="true" />
      </button> : title}</h2>
      <div className="pp-row">
        {delivery}
        {expanded && jump && <button type="button" className="pp-reader-jump" onClick={jump}>
          선행기술로 이동<AppIcon name="arrow-right" size={17} />
        </button>}
      </div>
    </header>
    <div ref={body} hidden={!expanded}>{expanded && <ReportMarkdown markdown={markdown} tableLabel="종합 보고서 표" />}</div>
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
        </button>
      </li>;
    })}</ol>
  </nav>;
}

function Workspace({ job, result, current, version, changeVersion, change, go, citationsFirst }: {
  job: Published; result: Result; current: Evaluation | null; version: number; citationsFirst: boolean;
  changeVersion: (n: number) => void; change: Change; go: Go;
}) {
  const { bureau, busy, run, dataPrefix } = usePortal();
  const { citations, overallReportMd, shortfallReason } = result.payload;
  const overall = overallReportMd?.trim();
  const evaluate = result.canEvaluate && !version;
  const [selected, setSelected] = useState(0);
  const citation = citations[selected];
  const [ratings, setRatings] = useState<Review[]>(() => citations.map(c => {
    const rating = current?.ratings.find(r => r.citationId === c.citationId);
    // An existing undecided rating must stay undecided when only the score or comment changes.
    return { citationId: c.citationId!, rank: c.rank, score: rating?.score ?? null, cited: rating ? rating.cited : false };
  }));
  const [comment, setComment] = useState(current?.comment ?? '');
  const [saved, setSaved] = useState(!!current);
  const [changed, setChanged] = useState(false);
  const list = useRef<HTMLElement>(null);
  const inspector = useRef<HTMLElement>(null);
  const rating = ratings[selected];
  const unscored = ratings.findIndex(r => r.score === null);
  const complete = unscored === -1;
  const latest = Math.max(job.version || 1, result.version);
  const canEdit = result.canEdit && !version && !saved;
  const base = dataPrefix + '/results/' + result.resultId;

  function edit() { setChanged(true); change('draft'); }
  const update: Update = (index, patch) => {
    if (patch.score !== undefined && patch.score === ratings[index].score) return;
    if (patch.cited !== undefined && patch.cited === ratings[index].cited) return;
    setRatings(prev => prev.map((r,i) => i === index ? { ...r, ...patch } : r));
    edit();
  };
  function save() {
    if (!evaluate || busy || !complete || (saved && !changed)) return;
    run(async () => {
      await call(bureau, base + '/evaluation', 'PUT', {
        resultVersionId: result.resultVersionId, ratings, comment,
      });
      setChanged(false);
      setSaved(true);
      change('saved');
    }, saved ? '평가를 수정했습니다.' : '평가를 완료했습니다.');
  }

  function select(index: number) {
    setSelected(index);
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
  </div>;
  const delivery = <div className="pp-reader-delivery">
    <strong>{modelText(job.model)}</strong><time dateTime={result.deliveredAt}>{dateText(result.deliveredAt)} 납품</time>
  </div>;
  const finish = evaluate && complete && <footer className="pp-reader-footer">
    <label className="pp-reader-comment">
      <span>전체 의견 <small>(선택)</small></span>
      <textarea rows={3} maxLength={6000} disabled={busy} value={comment}
        onChange={e => { setComment(e.target.value); edit(); }} />
    </label>
    <button type="button" className="pp-primary" disabled={busy || (saved && !changed)} onClick={save}>
      <span className="pp-tick" aria-hidden="true" />{saved && changed ? '수정 저장' : '평가 완료'}
    </button>
  </footer>;
  return <>
    {tools}
    {overall && <OverallReport markdown={overall} delivery={delivery}
      collapsible={citationsFirst && !version && citations.length > 0} jump={citations.length ? () => {
      list.current?.focus({ preventScroll: true });
      list.current?.scrollIntoView({ block: 'start' });
    } : undefined} />}
    <section className="pp-reader-references" ref={list} tabIndex={-1} aria-label="선행기술">
      <header className="pp-head">
        <h2>선행기술 <small>{citations.length}건</small></h2>
        {!overall && delivery}
        <div className="pp-reader-actions">
          {changed && <small role="status">저장 전</small>}
          {evaluate && !complete && <button className="pp-next-score" type="button" disabled={busy} onClick={jumpToUnscored}
            aria-label="미평가로 이동">
            <span>미평가<span>로 이동</span></span><AppIcon name="arrow-right" size={16} />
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
        {evaluate && <aside className="pp-reader-inspector" aria-label="문헌 평가" ref={inspector}>
          <h3>품질 평가</h3>
          <Score rating={rating} choose={score => update(selected, { score })} />
          <div className="pp-reader-decision">
            <h3>인용 여부</h3>
            <CitationSwitch rating={rating} choose={cited => update(selected, { cited })} />
          </div>
          {finish}
        </aside>}
      </div>}
      {shortfallReason && <p className="pp-reader-reason"><strong>문헌 수 미달 사유</strong> {shortfallReason}</p>}
      {!citation && finish}
    </section>
  </>;
}

function ModelPanel({ job, go, change, citationsFirst }: { job: Published; go: Go; change: Change; citationsFirst: boolean }) {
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
  return <Workspace key={result.resultVersionId} result={result} job={job} go={go} citationsFirst={citationsFirst}
    current={evaluation.data?.evaluation ?? null} change={change} version={version} changeVersion={setVersion} />;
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
  const { busy, setDirty } = usePortal();
  const back = view.from === 'requests' ? '내 의뢰' : 'AI 검색';
  const [active, setActive] = useState(view.resultId);
  const [opened, setOpened] = useState([view.resultId]);
  const [states, setStates] = useState<Record<string, 'draft' | 'saved' | 'clean'>>({});
  const jobs = (view.jobs ?? [{ ...view.job, resultId: view.resultId }]).filter((job): job is Published => !!job.resultId);
  const citationsFirst = view.from === 'requests' && jobs.some(job => !job.evaluated);
  function switchModel(id: string) {
    if (!opened.includes(id)) setOpened([...opened, id]);
    setActive(id);
  }
  return <>
    <ReportContext job={view.job} back={back} title="AI 검색 결과" onBack={() => go({ page: view.from })} />
    <div className="pp-reader-stage">
      <div className="pp-reader-heading">
        <h1>{view.title}</h1>
        {jobs.length > 1 && <nav className="pp-reader-tabs" aria-label="AI 모델">
          {jobs.map(job => {
            const state = states[job.resultId];
            return <button type="button" key={job.resultId} aria-pressed={active === job.resultId}
              disabled={busy} onClick={() => switchModel(job.resultId)}>
              {modelText(job.model)}
              {state === 'draft'
                ? active !== job.resultId && <small data-state="draft">저장 전</small>
                : (state === 'saved' || job.evaluated) && <small><span className="pp-tick" aria-hidden="true" />평가 완료</small>}
            </button>;
          })}
        </nav>}
      </div>
      {/* Mount each report on first visit. Switching models preserves independent, unsaved scores. */}
      {jobs.filter(job => opened.includes(job.resultId)).map(job =>
        <div className="pp-reader-session" key={job.resultId} hidden={active !== job.resultId}>
          <ModelPanel job={job} go={go} citationsFirst={citationsFirst} change={state => {
            const next = { ...states, [job.resultId]: state };
            setStates(next);
            setDirty(Object.values(next).includes('draft'));
          }} />
        </div>)}
    </div>
  </>;
}
