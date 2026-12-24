import { Fragment, memo, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import AppIcon from '@/app/components/app-icon';
import { Utilization } from './utilization';
import LiteratureLink from '@/app/components/literature-link';
import NoticeMarkdown from '@/app/components/notice-markdown';
import { call, dateText, Download, modelText, numberText, problem, useData, usePortal } from './common';
import type { Citation, Evaluation, Go, Job, Rating, Result, View } from './types';

type Reader = Extract<View, { page: 'read' }>;
type Review = Omit<Rating, 'score'> & { score: number | null };
type Panel = 'downloads' | number;
type Update = (index: number, patch: Partial<Pick<Review, 'score' | 'cited'>>) => void;
type Change = (state: 'draft' | 'saved' | 'clean') => void;
type Published = Job & { resultId: string };

const kind = (c: Citation) => c.kind === 'patent' ? '특허' : '비특허';
const name = (c: Citation) => c.documentNumber || c.title || c.bibliography || '문헌 ' + c.rank;
const publicationDate = (c: Citation) => c.publicationDate?.replace(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/,
  (_, year, month, day) => year + '. ' + month + '.' + (day ? ' ' + day + '.' : ''));
// Align short **label** paragraphs without imposing a template on longer Markdown reports.
const ReportMarkdown = memo(function ReportMarkdown({ markdown, tableLabel }: { markdown: string; tableLabel: string }) {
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
      <h2><AppIcon name="document-text" size={23} />종합보고서</h2>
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

function CitationInfo({ citation: c }: { citation: Citation }) {
  const title = c.title || name(c);
  const bibliography = c.bibliography?.trim() || '';
  // Keep the full reference together for copying, without printing a structured title twice.
  const start = bibliography.indexOf(title);
  const details = [
    kind(c),
    c.documentNumber !== title && c.documentNumber,
    c.publicationDate && !bibliography.includes(c.publicationDate) && publicationDate(c),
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

export function ReportDocument({ result, citation }: { result: Result; citation?: Citation }) {
  const { dataPrefix } = usePortal();
  const { payload, resultId, version } = result;
  const part = citation ? 'citation&rank=' + citation.rank : 'overall';
  const markdown = (citation ? citation.reportMd : payload.overallReportMd)?.trim();
  if (!citation && !markdown) return null;
  return <article className="pp-reader-paper">
    {citation && <CitationInfo citation={citation} />}
    <div className="pp-head">
      {!citation && <span className="pp-eyebrow">종합보고서</span>}
      <div className="pp-row">
        {citation && !dataPrefix && <LiteratureLink reference={name(citation)} url={citation.url} className="pp-text">
          {citation.url ? '원문 열기' : '문헌 검색'}
        </LiteratureLink>}
        {markdown && <Download path={dataPrefix + '/results/' + resultId + '/download?version=' + version + '&format=md&part=' + part}>
          {citation ? '문헌별 MD' : '종합 MD'}
        </Download>}
      </div>
    </div>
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

function References({ citations, ratings, update, open }: {
  citations: Citation[]; ratings: Review[]; update?: Update; open: (index: number) => void;
}) {
  const { dataPrefix } = usePortal();
  return <table className="pp-reader-list" aria-label="선행기술 목록">
    <thead><tr>
      <th scope="col">순위</th><th scope="col">문헌명 · 서지정보</th><th scope="col">관련 청구항</th>
      {update && <><th scope="col">평가 점수</th><th scope="col">인용 여부</th></>}
    </tr></thead>
    <tbody>{citations.map((c, i) => {
      const title = c.title || name(c);
      const sources = c.kind === 'patent' ? [c.documentNumber] : [c.authors, c.publication];
      const meta = [kind(c), ...sources.filter(value => value !== title), publicationDate(c)].filter(Boolean).join('  ·  ');
      return <tr key={c.citationId} data-rank={c.rank} data-scored={update ? ratings[i].score !== null : undefined}>
        <td className="pp-reader-rank">{String(c.rank).padStart(2, '0')}</td>
        <th scope="row">
          <button type="button" className="pp-reader-title" aria-haspopup="dialog" onClick={() => open(i)}>
            <span>{title}</span>{c.reportMd?.trim() && <><AppIcon name="document-text" size={17} /><span className="ui-sr-only"> 문헌별 보고서</span></>}
          </button>
          <div className="pp-reader-meta"><span>{meta}</span>
            {!dataPrefix && <LiteratureLink reference={name(c)} url={c.url} className="pp-text">
              {c.url ? '원문' : '문헌 검색'}
            </LiteratureLink>}
          </div>
        </th>
        <td className="pp-reader-claims">{c.relatedClaims?.length ? '제' + c.relatedClaims.join(', ') + '항' : '—'}</td>
        {update && <>
          <td><Score rating={ratings[i]} choose={score => update(i, { score })} /></td>
          <td><CitationSwitch rating={ratings[i]} choose={cited => update(i, { cited })} /></td>
        </>}
      </tr>;
    })}</tbody>
  </table>;
}

function ReaderDialog({ title, rank, total, close, children, footer }: {
  title: string; rank?: number; total?: number; close: () => void; children: ReactNode; footer?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="pp-work-dialog pp-reader-dialog" aria-label={rank ? title + ' ' + rank : title} onCancel={close}>
    <header className="pp-head">
      <h2><AppIcon name={rank ? 'document-text' : 'document-download'} size={22} />{title}
        {rank && <span aria-live="polite">{rank} / {total}</span>}
      </h2>
      <button type="button" aria-label="닫기" onClick={close}><AppIcon name="x" size={21} /></button>
    </header>
    <div className="pp-reader-scroll" key={rank ?? title}>{children}</div>
    {footer && <footer>{footer}</footer>}
  </dialog>;
}

function ReportFiles({ result, base, close }: { result: Result; base: string; close: () => void }) {
  const { overallReportMd, citations } = result.payload;
  const files = citations.filter(c => c.reportMd?.trim());
  const combined = Number(!!overallReportMd?.trim()) + files.length > 1;
  const url = base + '/download?version=' + result.version;
  return <div className="pp-reader-files" onClick={event => {
    if (event.target instanceof Element && event.target.closest('button')) close();
  }}>
    {combined && <div className="pp-row">
      <Download path={url + '&format=md&part=combined'}>통합 MD</Download>
      <Download path={url + '&format=zip&part=combined'}>전체 ZIP</Download>
    </div>}
    {overallReportMd?.trim() && <div><strong>종합보고서</strong>
      <Download path={url + '&format=md&part=overall'}>종합 MD</Download></div>}
    {files.map(c => <div key={c.citationId}><span>{c.rank}. {c.title || name(c)}</span>
      <Download path={url + '&format=md&part=citation&rank=' + c.rank}>문헌별 MD</Download></div>)}
  </div>;
}

function Workspace({ job, result, current, version, changeVersion, change, go }: {
  job: Published; result: Result; current: Evaluation | null; version: number;
  changeVersion: (n: number) => void; change: Change; go: Go;
}) {
  const { bureau, busy, run, dataPrefix } = usePortal();
  const { citations, overallReportMd, shortfallReason } = result.payload;
  const overall = overallReportMd?.trim();
  const hasReports = !!overall || citations.some(c => c.reportMd?.trim());
  const evaluate = result.canEvaluate && !version;
  const [panel, setPanel] = useState<Panel | null>(null);
  const [ratings, setRatings] = useState<Review[]>(() => citations.map(c => {
    const rating = current?.ratings.find(r => r.citationId === c.citationId);
    // An existing undecided rating must stay undecided when only the score or comment changes.
    return { citationId: c.citationId!, rank: c.rank, score: rating?.score ?? null, cited: rating ? rating.cited : false };
  }));
  const [comment, setComment] = useState(current?.comment ?? '');
  const [saved, setSaved] = useState(!!current);
  const [changed, setChanged] = useState(false);
  const list = useRef<HTMLElement>(null);
  const footer = useRef<HTMLElement>(null);
  const count = ratings.filter(r => r.score !== null).length;
  const unscored = ratings.findIndex(r => r.score === null);
  const complete = unscored === -1;
  const latest = Math.max(job.version || 1, result.version);
  const canEdit = result.canEdit && !version && !saved;
  const base = dataPrefix + '/results/' + result.resultId;

  // Reveal the optional comment once, after the final rating or when its dialog closes.
  const revealComment = useRef(!complete);
  useLayoutEffect(() => {
    if (!complete || panel !== null || !revealComment.current) return;
    revealComment.current = false;
    footer.current?.scrollIntoView({ block: 'nearest' });
  }, [complete, panel]);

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

  function jumpToUnscored() {
    const button = list.current?.querySelector<HTMLButtonElement>('[data-rank="' + ratings[unscored].rank + '"] .pp-reader-scale button');
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: 'center', inline: 'nearest' });
  }
  const close = () => setPanel(null);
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
    {hasReports && <button type="button" className="pp-download" aria-haspopup="dialog" onClick={() => setPanel('downloads')}>
      <AppIcon name="document-download" size={21} />보고서 다운로드
    </button>}
  </div>;
  const delivery = <div className="pp-reader-delivery">
    <strong>{modelText(job.model)}</strong><time dateTime={result.deliveredAt}>{dateText(result.deliveredAt)} 납품</time>
  </div>;
  return <>
    {tools}
    {overall && <OverallReport markdown={overall} delivery={delivery} jump={citations.length ? () => {
      list.current?.focus({ preventScroll: true });
      list.current?.scrollIntoView({ block: 'start' });
    } : undefined} />}
    <section className="pp-reader-references" ref={list} data-evaluate={evaluate && !!citations.length} tabIndex={-1} aria-label="선행기술">
      <header className="pp-head">
        <h2>선행기술 <small>{citations.length}건</small></h2>
        {!overall && delivery}
        {evaluate && !!citations.length && <div className="pp-reader-progress" role="status">
          <span>문헌 평가 <b>{count} / {citations.length}</b></span>
          <progress aria-label="문헌 평가 진행률" max={citations.length} value={count} />
          {changed ? <small data-state="draft">저장 전</small> : saved && <small>저장 완료</small>}
          {!complete && <button className="pp-next-score" type="button" disabled={busy} onClick={jumpToUnscored}>
            미평가로 이동<AppIcon name="arrow-right" size={16} />
          </button>}
        </div>}
      </header>
      {citations.length > 0 && <References citations={citations} ratings={ratings} update={evaluate ? update : undefined} open={setPanel} />}
      {shortfallReason && <p className="pp-reader-reason"><strong>문헌 수 미달 사유</strong> {shortfallReason}</p>}
      {evaluate && <footer ref={footer} className="pp-reader-footer" data-complete={complete}>
        {complete ? <>
          <label className="pp-reader-comment">
            <span>전체 의견 <small>(선택)</small></span>
            <textarea aria-label="전체 의견 (선택)" rows={2} placeholder="의견을 입력하세요" maxLength={6000} disabled={busy} value={comment}
              onChange={e => { setComment(e.target.value); edit(); }} />
          </label>
          <button type="button" className="pp-primary" disabled={busy || (saved && !changed)} onClick={save}>
            <span className="pp-tick" aria-hidden="true" />{saved && changed ? '수정 저장' : '평가 완료'}
          </button>
        </> : <button type="button" className="pp-small" disabled={busy} onClick={jumpToUnscored}>
          미평가로 이동<AppIcon name="arrow-right" size={16} />
        </button>}
      </footer>}
    </section>
    {panel === 'downloads' && <ReaderDialog title="보고서 다운로드" close={close}>
      <ReportFiles result={result} base={base} close={close} />
    </ReaderDialog>}
    {typeof panel === 'number' && <ReaderDialog rank={citations[panel].rank} total={citations.length}
      title={citations[panel].reportMd?.trim() ? '문헌별 보고서' : '문헌 상세'} close={close}
      footer={<>
        {evaluate && <div className="pp-row">
          <Score rating={ratings[panel]} choose={score => update(panel, { score })} />
          <CitationSwitch rating={ratings[panel]} choose={cited => update(panel, { cited })} />
        </div>}
        <div className="pp-row">
          {citations.length > 1 && <>
            <button className="pp-small" disabled={panel === 0} onClick={() => setPanel(panel - 1)}>이전</button>
            <button className="pp-small" disabled={panel === citations.length - 1} onClick={() => setPanel(panel + 1)}>다음</button>
          </>}
          <button className="pp-small pp-primary" onClick={close}>닫기</button>
        </div>
      </>}>
      <ReportDocument result={result} citation={citations[panel]} />
    </ReaderDialog>}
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
  const back = view.from === 'requests' ? '내 의뢰' : 'AI 검색';
  const [active, setActive] = useState(view.resultId);
  const [opened, setOpened] = useState([view.resultId]);
  const [states, setStates] = useState<Record<string, 'draft' | 'saved' | 'clean'>>({});
  const jobs = (view.jobs ?? [{ ...view.job, resultId: view.resultId }]).filter((job): job is Published => !!job.resultId);
  function switchModel(id: string) {
    if (!opened.includes(id)) setOpened([...opened, id]);
    setActive(id);
  }
  return <>
    <nav className="pp-reader-context" aria-label="현재 위치">
      <button disabled={busy} onClick={() => go({ page: view.from })}
        aria-label={back + (back === '내 의뢰' ? '로' : '으로') + ' 돌아가기'}>
        <AppIcon name="arrow-left" size={18} />{back}
      </button>
      <span className="pp-chevron pp-chevron-right" aria-hidden="true" />
      <strong>AI 검색 결과</strong>
      <span className="pp-reader-number">{numberText(view.job.applicationNumber)}</span>
      {dataPrefix && <span className="pp-demo-label">데모</span>}
      {view.job.versionLabel && <span className="pp-reader-version">{view.job.versionLabel}</span>}
    </nav>
    <div className="pp-reader-stage">
      <h1>{view.title}</h1>
      <Utilization item={{...view.job, demo:view.demo}} />
      {jobs.length > 1 && <nav className="pp-reader-tabs" aria-label="AI 모델">
        {jobs.map(job => {
          const state = states[job.resultId];
          return <button type="button" key={job.resultId} aria-pressed={active === job.resultId}
            disabled={busy} onClick={() => switchModel(job.resultId)}>
            {modelText(job.model)}
            {state === 'draft' ? <small data-state="draft">평가 중</small> : (state === 'saved' || job.evaluated) && <small>평가 완료</small>}
          </button>;
        })}
      </nav>}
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
