import { useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import NoticeMarkdown from '@/app/components/notice-markdown';
import { CitationImportDialog } from './citation-import-dialog';
import { call, Download, Heading, modelText, numberText, usePortal } from './common';
import type { Citation, Go, Payload, Result, View } from './types';

type Submission = Extract<View, { page: 'deliver' }>;

function MarkdownInput({ name, body, limit, onChange }: { name: string; body: string; limit: number; onChange: (body: string) => void }) {
  const { run, busy } = usePortal();
  const preview = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  return <div className="pp-stack">
    <label>{name}<textarea rows={6} required value={body} maxLength={limit} onChange={e => onChange(e.target.value)}
      placeholder="Markdown 본문" /></label>
    <div className="pp-row">
      <label className="pp-upload">MD 파일 불러오기
        <input type="file" accept=".md,.markdown,text/markdown" disabled={busy} onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file || (body && !confirm('작성한 본문을 파일 내용으로 바꿀까요?'))) return;
          run(async () => {
            if (file.size > 1_000_000 || !/\.(md|markdown)$/i.test(file.name)) throw new Error('1MB 이하의 Markdown 파일을 선택하세요.');
            const text = await file.text();
            if (text.length > limit) throw new Error(name + '는 ' + limit.toLocaleString('ko-KR') + '자까지 등록할 수 있습니다.');
            onChange(text);
          });
        }} />
      </label>
      <button type="button" className="pp-small" disabled={!body.trim()} aria-haspopup="dialog"
        onClick={() => { setOpen(true); preview.current?.showModal(); }}>미리보기</button>
      <small>{body.length.toLocaleString('ko-KR')} / {limit.toLocaleString('ko-KR')}자</small>
    </div>
    <dialog className="pp-work-dialog pp-md-preview" aria-label={name + ' 미리보기'} ref={preview} onClose={() => setOpen(false)}>
      <div className="pp-head">
        <h2>{name} 미리보기</h2>
        <button type="button" onClick={() => preview.current?.close()} aria-label="닫기"><AppIcon name="x" size={20} /></button>
      </div>
      {open && <NoticeMarkdown markdown={body} tableLabel={name + ' 표'} />}
    </dialog>
  </div>;
}

function CitationEditor({ item, change, remove }: { item: Citation; change: (diff: Partial<Citation>) => void; remove: () => void }) {
  const [claims, setClaims] = useState(item.relatedClaims?.join(', ') || '');
  return <section className="pp-citation pp-stack">
    <div className="pp-head"><h3>선행문헌 {item.rank}</h3><button type="button" className="pp-small pp-danger" onClick={remove}>문헌 삭제</button></div>
    <div className="pp-grid">
      <label>문헌 종류<select value={item.kind} onChange={e => change({ kind: e.target.value as Citation['kind'], documentNumber: undefined, bibliography: undefined })}>
        <option value="patent">특허문헌</option><option value="npl">비특허문헌</option>
      </select></label>
      {item.kind === 'patent'
        ? <label>문헌번호<input required maxLength={60} placeholder="KR20100001234A" value={item.documentNumber || ''} onChange={e => change({ documentNumber: e.target.value })} /></label>
        : <label>서지정보<input required maxLength={3000} placeholder="저자, 학술지, 발행 연도 등" value={item.bibliography || ''} onChange={e => change({ bibliography: e.target.value })} /></label>}
    </div>
    <label>문헌명<input required maxLength={600} value={item.title} onChange={e => change({ title: e.target.value })} /></label>
    <div className="pp-grid">
      <label>공개일 또는 발행일 (선택)<input type="date" value={item.publicationDate || ''} onChange={e => change({ publicationDate: e.target.value || undefined })} /></label>
      <label>관련 청구항 (선택)<input placeholder="1, 2, 3" pattern="[0-9]+(, *[0-9]+)*" value={claims} onChange={e => {
        setClaims(e.target.value); change({ relatedClaims: e.target.value ? e.target.value.split(',').map(Number) : undefined });
      }} /></label>
    </div>
    <label>원문 주소 (선택)<input maxLength={2048} type="url" placeholder="https://" value={item.url || ''} onChange={e => change({ url: e.target.value || undefined })} /></label>
    <MarkdownInput name="문헌별 보고서" body={item.reportMd} limit={30000} onChange={reportMd => change({ reportMd })} />
  </section>;
}

function localMinute(iso?: string) {
  const date = iso ? new Date(iso) : new Date();
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function Deliver({ view, go }: { view: Submission; go: Go }) {
  const { job, result } = view;
  const { bureau, busy, run, setDirty } = usePortal();
  const draft = result?.payload;
  const [citations, setCitations] = useState<(Citation & { localKey: string })[]>(() => draft?.citations.map(c => ({ ...c, localKey: String(c.rank) })) || []);
  const [overall, setOverall] = useState(draft?.overallReportMd || '');
  const [modelVersion, setModelVersion] = useState(draft?.modelVersion || '');
  const [methodVersion, setMethodVersion] = useState(draft?.methodVersion || '');
  const [reason, setReason] = useState(draft?.shortfallReason || '');
  const [searched, setSearched] = useState(() => localMinute(draft?.searchedAt));
  const [key] = useState(() => crypto.randomUUID());
  const list = useRef<HTMLElement>(null);
  const short = citations.length < job.maxCitations;
  function append(entries: Citation[]) {
    const additions = entries.map(c => ({ ...c, localKey: crypto.randomUUID() }));
    setCitations(current => [...current, ...additions]);
    setDirty(true);
    requestAnimationFrame(() => {
      list.current?.querySelectorAll('.pp-citation')[citations.length]?.scrollIntoView({ block: 'start' });
    });
  }
  const fillSample = () => {
    if (bureau !== '샘플' || draft) return;
    if ((citations.length || overall || modelVersion || methodVersion || reason) && !confirm('작성 중인 내용을 연습용 보고서로 바꿀까요?')) return;
    setModelVersion(modelText(job.model) + ' 연습용');
    setMethodVersion('가상 자료 비교 v1');
    setOverall('## 조명 제어 장치 조사 결과\n\n연습용 자료입니다. 조도 센서로 밝기를 조절하는 기술을 비교했습니다.');
    setCitations([{
      localKey: crypto.randomUUID(), rank: 1, kind: 'npl', title: '주변 밝기에 따른 조명 제어 실습',
      bibliography: '가상 조명 연구회, 학습 자료집 1권, 2022년 (연습용 문헌)', relatedClaims: [1],
      reportMd: '### 청구항별 비교\n\n- **제1항** · 조도 센서의 측정값에 따라 밝기를 조절합니다.\n- 재실 여부는 감지하지 않습니다.',
    }]);
    setReason('연습용 자료집에서 관련 문헌 1건만 확인했습니다.');
    setDirty(true);
  };
  const submit = () => run(async () => {
    const payload: Payload = {
      model: job.model, claimSetId: job.claimSetId, searchedAt: new Date(searched).toISOString(),
      modelVersion, methodVersion,
      overallReportMd: overall, citations: citations.map(c => ({
        rank: c.rank, kind: c.kind, title: c.title, documentNumber: c.documentNumber, bibliography: c.bibliography,
        reportMd: c.reportMd, publicationDate: c.publicationDate || undefined, url: c.url || undefined, relatedClaims: c.relatedClaims,
      })),
      shortfallReason: short ? reason : undefined,
    };
    const saved = result
      ? await call<Result>(bureau, '/results/' + result.resultId, 'PUT', { version: result.version, payload }, key)
      : await call<Result>(bureau, '/jobs/' + job.jobId + '/results', 'POST', { leaseId: job.leaseId, payload }, key);
    setDirty(false);
    go({ page: 'read', resultId: saved.resultId, from: 'jobs', title: job.title, job: { ...job, version: saved.version } });
  }, result ? '수정본을 납품했습니다.' : '검색 결과를 납품했습니다.');
  return <>
    <Heading title={result ? '수정 납품' : '검색 결과 납품'} info={numberText(job.applicationNumber) + ' · ' + modelText(job.model)}>
      <div className="pp-row">
        <button disabled={busy} onClick={() => go({ page: 'jobs' })}><AppIcon name="arrow-left" />목록으로</button>
        <CitationImportDialog existing={citations} limit={job.maxCitations} append={append} />
      </div>
    </Heading>
    <form onChange={() => setDirty(true)} onSubmit={e => { e.preventDefault(); submit(); }}>
      <section className="pp-card pp-stack">
        <div className="pp-head"><h2>{job.title}</h2>
          {!result && <div className="pp-row">
            <Download path={'/jobs/' + job.jobId + '/publication'}>공개공보 PDF</Download>
            <Download path={'/jobs/' + job.jobId + '/claims'}>청구범위 JSON</Download>
          </div>}
        </div>
        <p>기준일 {job.searchReferenceDate} · {job.targetClaimNumbers.length ? '제' + job.targetClaimNumbers.join(', ') + '항' : '전체 청구항'} · {job.versionLabel || job.claimSetId}</p>
        {job.searchNotes && <p>{job.searchNotes}</p>}
        {bureau === '샘플' && !draft && <div className="pp-row"><button type="button" className="pp-small" disabled={busy} onClick={fillSample}>연습용 보고서 채우기</button></div>}
        <div className="pp-grid">
          <label>모델 버전<input required maxLength={120} name="modelVersion" value={modelVersion} onChange={e => setModelVersion(e.target.value)} /></label>
          <label>검색 방법 버전<input required maxLength={120} name="methodVersion" value={methodVersion} onChange={e => setMethodVersion(e.target.value)} placeholder="예시 · 조명 검색 v1.0" /></label>
          <label>검색 수행 시각<input required type="datetime-local" value={searched} onChange={e => setSearched(e.target.value)} /></label>
        </div>
        <MarkdownInput name="전체 보고서" body={overall} limit={120000} onChange={setOverall} />
      </section>
      <section className="pp-card pp-stack" ref={list}>
        <h2>선행문헌 {citations.length} / {job.maxCitations}건</h2>
        {citations.map((item, i) => <CitationEditor key={item.localKey} item={item}
          change={diff => setCitations(current => current.map(c => c.localKey === item.localKey ? { ...c, ...diff } : c))}
          remove={() => {
            if (!confirm('이 문헌과 문헌별 보고서를 삭제할까요?')) return;
            setDirty(true);
            setCitations(citations.filter((_, n) => n !== i).map((c, n) => ({ ...c, rank: n + 1 })));
          }} />)}
        {short && <>
          <button type="button" disabled={busy} onClick={() => append([{
            rank: citations.length + 1, kind: 'patent', title: '', reportMd: '',
          }])}>+ 선행문헌 추가</button>
          <label>{citations.length ? '문헌 수 미달 사유' : '유효 문헌이 없는 이유'}
            <textarea required maxLength={1000} rows={2} name="reason" value={reason} onChange={e => setReason(e.target.value)} placeholder="검색 범위와 사유" />
          </label>
        </>}
        <button type="submit" disabled={busy} className="pp-primary pp-submit">{result ? '수정본 납품' : '납품 완료'}</button>
      </section>
    </form>
  </>;
}
