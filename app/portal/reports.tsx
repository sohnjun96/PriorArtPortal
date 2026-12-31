import { Fragment, useLayoutEffect, useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { bibliographyFields, citationKey } from '@/app/lib/portal/citations';
import type { CitationDraft, DeliveryDraft, DeliveryWork } from '@/app/lib/portal/delivery-drafts';
import { CitationInfo, References, ReportContext } from './report-reader';
import { CitationEditor, ReportEditor } from './result-editor';
import { ResultImport } from './result-import';
import { call, Data, Download, modelText, timeText, usePortal } from './common';
import { SaveStatus, useAutosave } from './autosave';
import type { Citation, Go, Payload, Result, View } from './types';

type Submission = Extract<View, { page: 'deliver' }>;

export function Deliver({ view, go }: { view: Submission; go: Go }) {
  const { job, result } = view;
  const path = '/jobs/' + job.jobId + '/draft';
  const label = result ? '수정본 납품' : '결과 납품';
  return <>
    <ReportContext job={job} title={label} back="AI 검색" onBack={() => go({ page: 'jobs' })} />
    <Data<DeliveryWork> path={path}>{work =>
      work.version === (result?.version ?? 0) && work.leaseId === (result ? null : job.leaseId)
        ? <DeliveryEditor key={job.jobId} path={path} view={view} go={go} work={work} label={label} />
        : <div className="pp-hint pp-alert" role="alert">작업이 변경됐습니다. AI 검색에서 다시 열어 주세요.</div>
    }</Data>
  </>;
}

function describe(draft: DeliveryDraft | null) {
  if (!draft) return '초안 없음';
  function document(item: Citation, claims = item.relatedClaims?.join(', ')) {
    return [
      '문헌 ' + item.rank + (item.kind === 'patent' ? ' · 특허문헌' : ' · 비특허문헌'),
      item.title, item.documentNumber, item.bibliography,
      ...bibliographyFields.map(({ key, label }) => item[key] && label + ' · ' + item[key]),
      item.url, claims && '관련 청구항 · ' + claims, item.reportMd,
    ].filter(Boolean).join('\n');
  }
  return [
    draft.overall && '종합 보고서\n' + draft.overall,
    ...draft.citations.map(item => document(item)),
    ...draft.drafts.map(([, value]) => '편집 중인 ' + document(value.item, value.claims)),
    draft.source && '가져올 자료\n' + draft.source,
  ].filter(Boolean).join('\n\n');
}

function DeliveryEditor({ view, go, path, work, label }: {
  view: Submission; go: Go; path: string; work: DeliveryWork; label: string;
}) {
  const { job, result } = view;
  const { bureau, busy, run, refresh } = usePortal();
  const { draft } = work;
  const [citations, setCitations] = useState<Citation[]>(draft?.citations ?? result?.payload.citations ?? []);
  const [overall, setOverall] = useState(draft?.overall ?? result?.payload.overallReportMd ?? '');
  const [source, setSource] = useState(draft?.source ?? '');
  const [importing, setImporting] = useState(draft?.importing ?? !result);
  // Positive ranks address a document. Rank zero is the overall report.
  const [rank, setRank] = useState(draft?.rank ?? (citations.length ? 1 : 0));
  const [editing, edit] = useState<DeliveryDraft['editing']>(draft?.editing);
  // Identify drafts by the original citation, since deleting a row changes later ranks.
  const [drafts, setDrafts] = useState(() => new Map(draft?.drafts));
  const modified = useRef(false);
  const revision = useRef(work.revision);
  const [updated, setUpdated] = useState(work.updated);
  async function write(snapshot: DeliveryDraft | null, id?: string) {
    const saved = await call<{ revision: string; updated: string }>(bureau, path, 'PUT', {
      version: work.version, leaseId: work.leaseId, revision: revision.current, draft: snapshot,
    }, id);
    revision.current = saved.revision;
    setUpdated(saved.updated);
  }
  const { state, error, save, flush, compare } = useAutosave<{ draft: DeliveryDraft | null }>(
    'delivery:' + job.jobId, draft ? 'draft' : 'clean', async (snapshot, id) => {
      await write(snapshot.draft, id);
      return snapshot.draft ? 'draft' : 'saved';
    },
    async snapshot => {
      const latest = await call<DeliveryWork>(bureau, path);
      if (latest.version !== work.version || latest.leaseId !== work.leaseId)
        throw new Error('배정 또는 납품본이 변경되었습니다. 내용을 복사한 뒤 AI 검색에서 다시 열어 주세요.');
      return {
        server: describe(latest.draft), local: describe(snapshot.draft),
        rebase() { revision.current = latest.revision; },
        accept() { refresh(); return 'clean'; },
      };
    },
  );
  // An import or citation edit updates several fields together. Queue only the
  // committed form, never a mix of the old list and the new editor contents.
  useLayoutEffect(() => {
    if (!modified.current) return;
    modified.current = false;
    const unchanged = !drafts.size && !source && (result
      ? citations === result.payload.citations && overall === (result.payload.overallReportMd ?? '')
      : !citations.length && !overall);
    save({ draft: unchanged ? null : { citations, overall, source, rank, importing, editing, drafts: [...drafts] } });
  });
  function discardDraft() {
    if (!confirm(result ? '수정 중인 초안을 삭제하고 기존 납품본으로 돌아갈까요?' : '이 작업의 납품 초안을 삭제할까요? 작성한 내용은 복구할 수 없습니다.')) return;
    run(async () => {
      if (!await flush()) return;
      await write(null);
      refresh();
    });
  }
  const [key] = useState(() => crypto.randomUUID());
  const paper = useRef<HTMLElement>(null);
  const pendingImport = !!source.trim();
  const current = citations[rank - 1];
  const adding = editing === 'new';
  const showImport = importing && !adding;
  const draftKey = !adding && current ? citationKey(current) : '';
  const editorOpen = adding || (!importing && !!current && (editing === 'existing' || drafts.has(draftKey)));
  const pendingRank = citations.find(c => drafts.has(citationKey(c)))?.rank;
  const blocked = busy || pendingImport || editorOpen || drafts.size > 0;
  const patents = citations.filter(c => c.kind === 'patent').length;
  const reports = citations.filter(c => c.reportMd?.trim()).length;

  function reveal(focus: boolean) {
    requestAnimationFrame(() => {
      const node = paper.current;
      if (!node) return;
      if (focus) {
        const first = node.querySelector<HTMLElement>('[data-first], .pp-import:not([hidden]) textarea');
        (first ?? node).focus({ preventScroll: true });
      }
      const y = node.getBoundingClientRect().top;
      if (y < parseFloat(getComputedStyle(node).scrollMarginTop)) node.scrollIntoView({ block: 'start' });
      else if (y > window.innerHeight * .65) {
        (node.closest('section') ?? node).scrollIntoView({ block: 'start' });
      }
    });
  }
  function select(next: number, focus = true) {
    if (busy) return;
    edit(undefined);
    setRank(next);
    setImporting(false);
    reveal(focus);
  }
  function openImport() {
    edit(undefined);
    setImporting(true);
    reveal(true);
  }
  function markChanged() {
    modified.current = true;
  }
  function startEditing(mode: 'new' | 'existing') {
    edit(mode);
    reveal(true);
  }
  function updateDraft(value?: CitationDraft) {
    if (!value && !drafts.has(draftKey)) return;
    const next = new Map(drafts);
    if (value) next.set(draftKey, value);
    else next.delete(draftKey);
    setDrafts(next);
    markChanged();
  }
  function cancelEditing() {
    updateDraft();
    edit(undefined);
    reveal(true);
  }
  function saveCitation(next: Citation) {
    updateDraft();
    if (adding) append([next]);
    else {
      setCitations(items => items.map(c => c.rank === next.rank ? next : c));
      markChanged();
      select(next.rank);
    }
  }
  function append(entries: Citation[], summary?: string) {
    setCitations(current => [...current, ...entries]);
    if (summary) setOverall(summary);
    markChanged();
    select(entries[0]?.rank ?? 0);
  }
  function remove() {
    if (!confirm(current.reportMd?.trim() ? '이 문헌과 문헌별 보고서를 삭제할까요?' : '이 문헌을 삭제할까요?')) return;
    const next = citations.filter(c => c.rank !== rank).map((c, i) => ({ ...c, rank: i + 1 }));
    setCitations(next);
    markChanged();
    if (!next.length && !overall.trim()) {
      setRank(0);
      openImport();
    } else select(Math.min(rank, next.length));
  }
  function writeReport(text: string) {
    if (!rank) setOverall(text);
    else setCitations(items => items.map(c => c.rank === rank ? { ...c, reportMd: text } : c));
    markChanged();
  }
  const fillSample = () => {
    if (bureau !== '샘플' || result || blocked) return;
    if ((citations.length || overall) && !confirm('작성 중인 내용을 연습용 결과로 바꿀까요?')) return;
    // The sample amendment adds occupancy sensing to claim 1.
    const amended = job.claimSetId.endsWith('-amendment-1');
    const comparison = amended
      ? '제1항은 재실 여부도 반영하지만 D1은 조도만 사용한다.'
      : '제1항의 조도 측정과 출력 조절에서 차이가 확인되지 않는다.';
    setOverall('## 조명 제어 장치 조사 결과\n\nD1은 제1항과 같이 조도 센서로 주변 밝기를 측정해 조명 출력을 조절한다. ' + comparison);
    const rows = amended ? [
      '| 2. 재실 센서 | 대응 구성 기재 없음 | 일부 차이 | — |',
      '| 3. 두 센서의 신호에 따른 조명 출력 제어 | 조도만으로 출력을 조절 | 일부 차이 | 5쪽 |',
    ] : [
      '| 2. 조도에 따른 조명 출력 제어 | 측정한 밝기에 따라 출력을 조절 | 동일 | 5쪽 |',
    ];
    setCitations([{
      rank: 1, kind: 'npl', title: '주변 밝기에 따른 조명 제어 실습',
      bibliography: '가상 조명 연구회, 학습 자료집 1권, 2022년 (연습용 문헌)', relatedClaims: [1],
      reportMd: [
        '**관련 청구항** 제1항(조도 측정과 밝기 제어)', '',
        '| 청구항 구성 | 선행문헌 대응 내용 | 판단 | 근거 위치 |',
        '| --- | --- | --- | --- |',
        '| 1. 조도 센서 | 조도 센서로 주변 밝기를 측정 | 동일 | 4쪽 |',
        ...rows, '', comparison,
      ].join('\n'),
    }]);
    markChanged();
    select(1);
  };
  const submit = () => run(async () => {
    if (!await flush()) throw new Error('초안을 저장하지 못했습니다. 저장 상태를 확인하고 다시 납품해 주세요.');
    const payload: Omit<Payload, 'modelVersion' | 'methodVersion' | 'searchedAt'> = {
      model: job.model, claimSetId: job.claimSetId,
      overallReportMd: overall.trim() || undefined,
      citations: citations.map(c => ({ ...c, citationId: undefined, reportMd: c.reportMd?.trim() || undefined })),
    };
    const data = { payload, draftRevision: revision.current };
    const saved = result
      ? await call<Result>(bureau, '/results/' + result.resultId, 'PUT', { version: result.version, ...data }, key)
      : await call<Result>(bureau, '/jobs/' + job.jobId + '/results', 'POST', { leaseId: job.leaseId, ...data }, key);
    go({ page: 'read', resultId: saved.resultId, from: 'jobs', title: job.title,
      job: { ...job, version: saved.version, hasDeliveryDraft: false } });
  }, result ? '수정본을 납품했습니다.' : '검색 결과를 납품했습니다.');
  function deliver() {
    if (blocked) return;
    if (!citations.length && !confirm('선행기술이 0건입니다. 문헌 없이 납품할까요?')) return;
    void submit();
  }
  return <>
    <div className="pp-reader-stage pp-delivery">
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
            {bureau === '샘플' && !result && <button type="button" className="pp-small pp-fill-example"
              disabled={blocked} onClick={fillSample}>연습용 결과 채우기</button>}
            <div className="pp-row pp-delivery-tools">
              {!showImport && <button type="button" className="pp-small" disabled={busy} onClick={openImport}>
                <AppIcon name="clipboard-list" size={17} />JSON 일괄 추가
              </button>}
              {(citations.length < job.maxCitations || drafts.has('')) && <button type="button" className="pp-small pp-add-citation"
                disabled={busy || adding} onClick={() => startEditing('new')}>
                <AppIcon name="plus" size={18} />문헌 추가
              </button>}
            </div>
          </header>
          <div className="pp-reader-layout" data-populated={!!citations.length}>
            {!!citations.length && <References citations={citations} showReports selected={showImport || adding ? -1 : rank - 1}
              select={index => select(index + 1, false)} />}
            <article className="pp-reader-paper" ref={paper} tabIndex={-1}
              aria-label={adding ? '새 문헌' : importing ? 'JSON 입력' : current ? '문헌 ' + rank : '종합보고서'}>
              <ResultImport open={showImport} existing={citations} limit={job.maxCitations} append={append} overall={overall}
                source={source} setSource={text => { setSource(text); markChanged(); }}
                close={citations.length || overall.trim() ? () => select(rank) : undefined} />
              {editorOpen && <CitationEditor key={'fields-' + draftKey} rank={adding ? citations.length + 1 : rank}
                entries={citations} limit={job.maxCitations} value={drafts.get(draftKey)} changeDraft={updateDraft}
                close={cancelEditing} commit={saveCitation} />}
              {!showImport && !adding && <Fragment key={current ? citationKey(current) : 'overall'}>
                {current && !editorOpen && <CitationInfo citation={current} showClaims actions={
                  <div className="pp-delivery-manage">
                    <button type="button" aria-label={'문헌 ' + rank + ' 수정'}
                      disabled={busy} onClick={() => startEditing('existing')}>수정</button>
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
              <button type="button" className="pp-delivery-overall" aria-pressed={!showImport && !adding && !rank}
                disabled={busy} onClick={() => select(0)}>
                종합보고서
                {overall.trim() ? <span><i className="pp-tick" aria-hidden="true" />보기</span>
                  : <span><AppIcon name="plus" size={16} />작성</span>}
              </button>
              {pendingImport && <button type="button" className="pp-import-warning" disabled={busy} onClick={openImport}>미반영 JSON 확인</button>}
              {!editorOpen && drafts.size > 0 && <button type="button" className="pp-resume-citation" disabled={busy}
                onClick={() => pendingRank ? select(pendingRank) : startEditing('new')}>
                {pendingRank ? '문헌 ' + pendingRank + ' 수정 계속' : '새 문헌 입력 계속'}
              </button>}
              <div className="pp-delivery-save">
                {error ? <SaveStatus state={state} error={error} flush={flush} compare={compare} /> : <small role="status">
                  {state === 'saving' ? '초안 저장 중…' : state === 'draft' && updated ? <>
                    <span className="pp-tick" aria-hidden="true" />
                    {draft && updated === work.updated ? '초안 불러옴' : '초안 저장됨'}
                    <time dateTime={updated} title={timeText(updated)}>{new Date(updated).toLocaleTimeString('ko-KR', {
                      hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul',
                    })}</time>
                  </> : '초안 자동 저장'}
                </small>}
                {state === 'draft' && <button type="button" disabled={busy} onClick={discardDraft}>초안 삭제</button>}
              </div>
              <button type="button" onClick={deliver} disabled={blocked} className="pp-primary">
                <span className="pp-tick" aria-hidden="true" />{label}
              </button>
              <small className="pp-draft-hint">초안은 나만 볼 수 있습니다.</small>
            </aside>
          </div>
        </section>
      </div>
    </div>
  </>;
}
