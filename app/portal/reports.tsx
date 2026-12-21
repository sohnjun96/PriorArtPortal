import { useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import LiteratureLink from '@/app/components/literature-link';
import { CitationEditor, ReportEditor } from './result-editor';
import { CitationImportDialog } from './citation-import-dialog';
import { call, Download, Heading, modelText, numberText, usePortal } from './common';
import type { Citation, Go, Payload, Result, View } from './types';

type Submission = Extract<View, { page: 'deliver' }>;

function localMinute(iso?: string) {
  const date = iso ? new Date(iso) : new Date();
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function Deliver({ view, go }: { view: Submission; go: Go }) {
  const { job, result } = view;
  const { bureau, busy, run, setDirty } = usePortal();
  const draft = result?.payload;
  const [citations, setCitations] = useState<Citation[]>(draft?.citations || []);
  const [editing, edit] = useState<{ kind: 'citation' | 'report'; rank: number }>();
  const [overall, setOverall] = useState(draft?.overallReportMd || '');
  const [modelVersion, setModelVersion] = useState(draft?.modelVersion || '');
  const [methodVersion, setMethodVersion] = useState(draft?.methodVersion || '');
  const [reason, setReason] = useState(draft?.shortfallReason || '');
  const [searched, setSearched] = useState(() => localMinute(draft?.searchedAt));
  const [key] = useState(() => crypto.randomUUID());
  const short = citations.length < job.maxCitations;
  function append(entries: Citation[], summary?: string) {
    setCitations(current => [...current, ...entries]);
    if (summary) setOverall(summary);
    setDirty(true);
  }
  function reportButton(rank: number, text = '') {
    const name = rank ? '문헌 ' + rank + ' 보고서' : '종합 보고서';
    return <button className="pp-small" type="button" aria-label={name + (text ? ' 수정' : ' 작성')}
      disabled={busy} aria-haspopup="dialog" onClick={() => edit({ kind: 'report', rank })}>
      <AppIcon name={text ? 'document-text' : 'plus'} size={17} />{text ? '수정' : '작성'}
    </button>;
  }
  const fillSample = () => {
    if (bureau !== '샘플' || draft) return;
    if ((citations.length || overall || modelVersion || methodVersion || reason) && !confirm('작성 중인 내용을 연습용 결과로 바꿀까요?')) return;
    setModelVersion(modelText(job.model) + ' 연습용');
    setMethodVersion('가상 자료 비교 v1');
    setOverall('## 조명 제어 장치 조사 결과\n\n연습용 자료입니다. 조도 센서로 밝기를 조절하는 기술을 비교했습니다.');
    setCitations([{
      rank: 1, kind: 'npl', title: '주변 밝기에 따른 조명 제어 실습',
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
      overallReportMd: overall || undefined,
      citations: citations.map(c => ({ ...c, citationId: undefined, reportMd: c.reportMd || undefined })),
      shortfallReason: short ? reason : undefined,
    };
    const saved = result
      ? await call<Result>(bureau, '/results/' + result.resultId, 'PUT', { version: result.version, payload }, key)
      : await call<Result>(bureau, '/jobs/' + job.jobId + '/results', 'POST', { leaseId: job.leaseId, payload }, key);
    setDirty(false);
    go({ page: 'read', resultId: saved.resultId, from: 'jobs', title: job.title, job: { ...job, version: saved.version } });
  }, result ? '수정본을 납품했습니다.' : '검색 결과를 납품했습니다.');
  return <>
    <Heading title={result ? '수정본 납품' : '검색 결과 납품'} info={numberText(job.applicationNumber) + ' · ' + modelText(job.model)}>
      <button className="pp-small" aria-label="AI 검색으로 돌아가기" disabled={busy} onClick={() => go({ page: 'jobs' })}><AppIcon name="arrow-left" size={18} />AI 검색</button>
    </Heading>
    <form onChange={() => setDirty(true)} onSubmit={e => { e.preventDefault(); submit(); }}>
      <section className="pp-card pp-stack">
        <div className="pp-head">
          <div>
            <h2>{job.title}</h2>
            <p>{job.versionLabel || job.claimSetId} · {job.targetClaimNumbers.length ? '제' + job.targetClaimNumbers.join(', ') + '항' : '전체 청구항'} · 검색 기준일 {job.searchReferenceDate}</p>
          </div>
          {!result && <div className="pp-row">
            <Download path={'/jobs/' + job.jobId + '/publication'}>공개공보 PDF</Download>
            <Download path={'/jobs/' + job.jobId + '/claims'}>청구범위 JSON</Download>
          </div>}
        </div>
        {job.searchNotes && <p><strong>요청사항</strong> {job.searchNotes}</p>}
        {bureau === '샘플' && !draft && <div className="pp-row"><button type="button" className="pp-small" disabled={busy} onClick={fillSample}>연습용 결과 채우기</button></div>}
        <div className="pp-grid">
          <label>모델 버전<input required maxLength={120} name="modelVersion" value={modelVersion} onChange={e => setModelVersion(e.target.value)} /></label>
          <label>검색 방법 버전<input required maxLength={120} name="methodVersion" value={methodVersion} onChange={e => setMethodVersion(e.target.value)} placeholder="조명 검색 v1.0" /></label>
          <label>검색 일시<input required type="datetime-local" value={searched} onChange={e => setSearched(e.target.value)} /></label>
        </div>
      </section>
      <section className="pp-card pp-stack">
        <div className="pp-head">
          <h2>선행기술 목록 <small>{citations.length} / {job.maxCitations}건</small></h2>
          {short && <div className="pp-row">
            <button type="button" className="pp-small" disabled={busy} aria-haspopup="dialog"
              onClick={() => edit({ kind: 'citation', rank: citations.length + 1 })}><AppIcon name="plus" size={18} />문헌 추가</button>
            <CitationImportDialog existing={citations} limit={job.maxCitations} append={append} hasOverall={!!overall.trim()} />
          </div>}
        </div>
        {!!citations.length && <div className="pp-delivery-list">
          <table aria-label="선행기술 목록">
            <thead><tr>
              <th scope="col">순위</th><th scope="col">구분</th><th scope="col">문헌번호·서지정보</th>
              <th scope="col">원문</th><th scope="col">문헌별 보고서 <small>(선택)</small></th><th scope="col">관리</th>
            </tr></thead>
            <tbody>{citations.map((c,i) => {
              const patent = c.kind === 'patent';
              const name = patent ? c.documentNumber || c.title : c.bibliography || c.title;
              return <tr key={c.rank}>
                <td>{c.rank}</td><td>{patent ? '특허' : '비특허'}</td>
                <th scope="row">
                  <button type="button" className="pp-text" aria-haspopup="dialog" aria-label={'문헌 ' + c.rank + ' 수정 ' + name}
                    disabled={busy} onClick={() => edit({ kind: 'citation', rank: c.rank })}>{name}</button>
                  {((patent && c.title !== name) || (!patent && !name.includes(c.title))) && <small>{c.title}</small>}
                </th>
                <td><LiteratureLink reference={c.documentNumber || c.title} url={c.url} className="pp-text">
                  {c.url ? '원문 열기' : '문헌 검색'}
                </LiteratureLink></td>
                <td>{reportButton(c.rank, c.reportMd)}</td>
                <td><button type="button" className="pp-small pp-danger" aria-label={'문헌 ' + c.rank + ' 삭제'}
                  disabled={busy} onClick={() => {
                    if (!confirm(c.reportMd ? '이 문헌과 문헌별 보고서를 삭제할까요?' : '이 문헌을 삭제할까요?')) return;
                    setDirty(true);
                    setCitations(citations.filter((_, n) => n !== i).map((item, n) => ({ ...item, rank: n + 1 })));
                  }}>삭제</button></td>
              </tr>;
            })}</tbody>
          </table>
        </div>}
        {short && <label>{citations.length ? job.maxCitations + '건 미만인 이유' : '문헌이 없는 이유'}
          <textarea required maxLength={1000} rows={2} name="reason" value={reason} onChange={e => setReason(e.target.value)} />
        </label>}
        <div className="pp-head pp-overall-row">
          <h3>종합 보고서 <small>(선택)</small></h3>
          {reportButton(0, overall)}
        </div>
        <button type="submit" disabled={busy} className="pp-primary pp-submit">{result ? '수정본 납품' : '결과 납품'}</button>
      </section>
    </form>
    {editing?.kind === 'citation' && <CitationEditor rank={editing.rank} entries={citations}
      close={() => edit(undefined)} commit={next => {
        if (next.rank > citations.length) append([next]);
        else setCitations(citations.map(c => c.rank === next.rank ? next : c));
        setDirty(true);
        edit(undefined);
      }} />}
    {editing?.kind === 'report' && <ReportEditor
      name={editing.rank ? '문헌 ' + editing.rank + ' 보고서' : '종합 보고서'}
      original={editing.rank ? citations[editing.rank - 1].reportMd || '' : overall}
      limit={editing.rank ? 30000 : 120000}
      close={() => edit(undefined)} commit={text => {
        if (!editing.rank) setOverall(text);
        else setCitations(citations.map(c => c.rank === editing.rank ? { ...c, reportMd: text } : c));
        setDirty(true);
        edit(undefined);
      }} />}
  </>;
}
