import { Fragment, useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { citationKey } from '@/app/lib/portal/citations';
import { CitationInfo, References, ReportContext } from './report-reader';
import { CitationEditor, ReportEditor } from './result-editor';
import { ResultImport } from './result-import';
import { call, Download, modelText, usePortal } from './common';
import type { Citation, Go, Payload, Result, View } from './types';

type Submission = Extract<View, { page: 'deliver' }>;

export function Deliver({ view, go }: { view: Submission; go: Go }) {
  const { job, result } = view;
  const { bureau, busy, run, setDirty } = usePortal();
  const draft = result?.payload;
  const [citations, setCitations] = useState<Citation[]>(draft?.citations || []);
  const [overall, setOverall] = useState(draft?.overallReportMd || '');
  const [source, setSource] = useState('');
  const [importing, setImporting] = useState(!draft);
  // Positive ranks address a document. Rank zero is the overall report.
  const [rank, setRank] = useState(citations.length ? 1 : 0);
  const [editing, edit] = useState<number>();
  const [key] = useState(() => crypto.randomUUID());
  const paper = useRef<HTMLElement>(null);
  const pendingImport = !!source.trim();
  const current = citations[rank - 1];
  const patents = citations.filter(c => c.kind === 'patent').length;
  const reports = citations.filter(c => c.reportMd?.trim()).length;
  const label = result ? '수정본 납품' : '결과 납품';

  function reveal(focus: boolean) {
    requestAnimationFrame(() => {
      const node = paper.current;
      if (!node) return;
      if (focus) (node.querySelector<HTMLTextAreaElement>('.pp-import:not([hidden]) textarea') ?? node).focus({ preventScroll: true });
      const y = node.getBoundingClientRect().top;
      if (y < parseFloat(getComputedStyle(node).scrollMarginTop)) node.scrollIntoView({ block: 'start' });
      else if (y > window.innerHeight * .65) {
        (node.closest('section') ?? node).scrollIntoView({ block: 'start' });
      }
    });
  }
  function select(next: number, focus = true) {
    if (busy) return;
    setRank(next);
    setImporting(false);
    reveal(focus);
  }
  function openImport() {
    setImporting(true);
    reveal(true);
  }
  function append(entries: Citation[], summary?: string) {
    setCitations(current => [...current, ...entries]);
    if (summary) setOverall(summary);
    setDirty(true);
    select(entries[0]?.rank ?? 0);
  }
  function remove() {
    if (!confirm(current.reportMd?.trim() ? '이 문헌과 문헌별 보고서를 삭제할까요?' : '이 문헌을 삭제할까요?')) return;
    const next = citations.filter(c => c.rank !== rank).map((c, i) => ({ ...c, rank: i + 1 }));
    setCitations(next);
    setDirty(true);
    if (!next.length && !overall.trim()) {
      setRank(0);
      openImport();
    } else select(Math.min(rank, next.length));
  }
  function writeReport(text: string) {
    if (!rank) setOverall(text);
    else setCitations(items => items.map(c => c.rank === rank ? { ...c, reportMd: text } : c));
    setDirty(true);
  }
  const fillSample = () => {
    if (bureau !== '샘플' || draft) return;
    if ((citations.length || overall) && !confirm('작성 중인 내용을 연습용 결과로 바꿀까요?')) return;
    setOverall('## 조명 제어 장치 조사 결과\n\n연습용 자료입니다. 조도 센서로 밝기를 조절하는 기술을 비교했습니다.');
    setCitations([{
      rank: 1, kind: 'npl', title: '주변 밝기에 따른 조명 제어 실습',
      bibliography: '가상 조명 연구회, 학습 자료집 1권, 2022년 (연습용 문헌)', relatedClaims: [1],
      reportMd: '### 청구항별 비교\n\n- **제1항** · 조도 센서의 측정값에 따라 밝기를 조절합니다.\n- 재실 여부는 감지하지 않습니다.',
    }]);
    setDirty(true);
    select(1);
  };
  const submit = () => run(async () => {
    const payload: Omit<Payload, 'modelVersion' | 'methodVersion' | 'searchedAt'> = {
      model: job.model, claimSetId: job.claimSetId,
      overallReportMd: overall.trim() || undefined,
      citations: citations.map(c => ({ ...c, citationId: undefined, reportMd: c.reportMd?.trim() || undefined })),
    };
    const saved = result
      ? await call<Result>(bureau, '/results/' + result.resultId, 'PUT', { version: result.version, payload }, key)
      : await call<Result>(bureau, '/jobs/' + job.jobId + '/results', 'POST', { leaseId: job.leaseId, payload }, key);
    setDirty(false);
    go({ page: 'read', resultId: saved.resultId, from: 'jobs', title: job.title, job: { ...job, version: saved.version } });
  }, result ? '수정본을 납품했습니다.' : '검색 결과를 납품했습니다.');
  return <>
    <ReportContext job={job} title={label} back="AI 검색" onBack={() => go({ page: 'jobs' })} />
    <form className="pp-reader-stage pp-delivery" onSubmit={e => {
      e.preventDefault();
      if (busy || pendingImport) return;
      if (citations.length === 0 && !confirm('선행기술이 0건입니다. 문헌 없이 납품할까요?')) return;
      submit();
    }}>
      <div className="pp-reader-heading">
        <h1>{job.title}</h1>
        {!result && <div className="pp-row">
          <Download path={'/jobs/' + job.jobId + '/publication'}>공개공보 PDF</Download>
          <Download path={'/jobs/' + job.jobId + '/claims'}>청구범위 JSON</Download>
        </div>}
      </div>
      <div className="pp-row pp-delivery-meta">
        <strong>{modelText(job.model)}</strong>
        {!job.versionLabel && <span>{job.claimSetId}</span>}
        <span>검색 기준일 {job.searchReferenceDate}</span>
      </div>
      {job.searchNotes && <p className="pp-delivery-notes"><strong>요청사항</strong>{job.searchNotes}</p>}

      <div className="pp-reader-session">
        <section className="pp-reader-references" aria-label="납품 문헌">
          <header className="pp-head">
            <h2>선행기술 <small>{citations.length} / {job.maxCitations}건</small></h2>
            {bureau === '샘플' && !draft && <button type="button" className="pp-small pp-fill-example"
              disabled={busy || pendingImport} onClick={fillSample}>연습용 결과 채우기</button>}
            <div className="pp-row pp-delivery-tools">
              {!importing && <button type="button" className="pp-small" disabled={busy} onClick={openImport}>
                <AppIcon name="clipboard-list" size={17} />JSON 일괄 추가
              </button>}
              {citations.length < job.maxCitations && <button type="button" className="pp-small pp-add-citation"
                disabled={busy} aria-haspopup="dialog" onClick={() => edit(citations.length + 1)}>
                <AppIcon name="plus" size={18} />문헌 추가
              </button>}
            </div>
          </header>
          <div className="pp-reader-layout" data-populated={!!citations.length}>
            {!!citations.length && <References citations={citations} showReports selected={importing ? -1 : rank - 1}
              select={index => select(index + 1, false)} />}
            <article className="pp-reader-paper" ref={paper} tabIndex={-1}
              aria-label={importing ? 'JSON 입력' : current ? '문헌 ' + rank : '종합보고서'}>
              <ResultImport open={importing} existing={citations} limit={job.maxCitations} append={append} overall={overall}
                source={source} setSource={text => { setSource(text); setDirty(true); }}
                close={citations.length || overall.trim() ? () => select(rank) : undefined} />
              {!importing && <Fragment key={current ? citationKey(current) : 'overall'}>
                {current && <CitationInfo citation={current} showClaims actions={
                  <div className="pp-delivery-manage">
                    <button type="button" aria-label={'문헌 ' + rank + ' 수정'} aria-haspopup="dialog"
                      disabled={busy} onClick={() => edit(rank)}>수정</button>
                    <button type="button" className="pp-danger" aria-label={'문헌 ' + rank + ' 삭제'}
                      disabled={busy} onClick={remove}>삭제</button>
                  </div>
                } />}
                <ReportEditor rank={rank} text={current ? current.reportMd || '' : overall} change={writeReport} />
              </Fragment>}
            </article>

            <aside className="pp-reader-inspector pp-delivery-submit" aria-label="납품 내역">
              <h2>납품 내역</h2>
              <dl aria-live="polite">
                <dt>특허문헌</dt><dd>{patents}건</dd>
                <dt>비특허문헌</dt><dd>{citations.length - patents}건</dd>
                <dt>문헌별 보고서</dt><dd>{reports}건</dd>
              </dl>
              <button type="button" className="pp-delivery-overall" aria-pressed={!importing && !rank}
                disabled={busy} onClick={() => select(0)}>
                종합보고서
                {overall.trim() ? <span><i className="pp-tick" aria-hidden="true" />보기</span>
                  : <span><AppIcon name="plus" size={16} />작성</span>}
              </button>
              {pendingImport && <button type="button" className="pp-import-warning" disabled={busy} onClick={openImport}>미반영 JSON 확인</button>}
              <button type="submit" disabled={busy || pendingImport} className="pp-primary">
                <span className="pp-tick" aria-hidden="true" />{label}
              </button>
            </aside>
          </div>
        </section>
      </div>
    </form>
    {editing !== undefined && <CitationEditor rank={editing} entries={citations}
      close={() => edit(undefined)} commit={next => {
        if (next.rank > citations.length) append([next]);
        else {
          setCitations(citations.map(c => c.rank === next.rank ? next : c));
          setDirty(true);
          select(next.rank);
        }
        edit(undefined);
      }} />}
  </>;
}
