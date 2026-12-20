import { useState } from 'react';
import NoticeMarkdown from '@/app/components/notice-markdown';
import { call, Data, Download, Heading, modelText, numberText, timeText, usePortal } from './common';
import type { Citation, Evaluation, Go, Payload, Rating, Result, View } from './types';

type Reader = Extract<View, { page: 'read' }>;
type Submission = Extract<View, { page: 'deliver' }>;

function MarkdownInput({ name, body, limit, onChange }: { name: string; body: string; limit: number; onChange: (body: string) => void }) {
  const { run, busy } = usePortal();
  return <div className="pp-stack">
    <label>{name}<textarea rows={6} required value={body} maxLength={limit} onChange={e => onChange(e.target.value)}
      placeholder="Markdown 본문을 입력하거나 아래에서 .md 파일을 불러오세요." /></label>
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
      <small>{body.length.toLocaleString('ko-KR')} / {limit.toLocaleString('ko-KR')}자</small>
    </div>
    {body && <details><summary>본문 미리보기</summary><NoticeMarkdown markdown={body} tableLabel={name + ' 표'} /></details>}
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
  const [expires, setExpires] = useState(job.expiresAt);
  const [searched, setSearched] = useState(() => localMinute(draft?.searchedAt));
  const [key] = useState(() => crypto.randomUUID());
  const short = citations.length < job.maxCitations;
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
      <button disabled={busy} onClick={() => go({ page: 'jobs' })}>목록으로</button>
    </Heading>
    <form onChange={() => setDirty(true)} onSubmit={e => { e.preventDefault(); submit(); }}>
      <section className="pp-card pp-stack">
        <h2>{job.title}</h2>
        <p>기준일 {job.searchReferenceDate} · {job.targetClaimNumbers.length ? '제' + job.targetClaimNumbers.join(', ') + '항' : '전체 청구항'} · {job.versionLabel || job.claimSetId}</p>
        {job.searchNotes && <p>{job.searchNotes}</p>}
        {bureau === '샘플' && !draft && <div className="pp-row"><button type="button" className="pp-small" disabled={busy} onClick={fillSample}>연습용 보고서 채우기</button>
          <small>가상 자료로 납품과 평가를 체험할 수 있습니다.</small></div>}
        {!result && <div className="pp-row">담당 기한 · {timeText(expires)}
          <button className="pp-small" type="button" disabled={busy} onClick={() => run(async () => {
            const renewed = await call<{expiresAt:string}>(bureau, '/jobs/' + job.jobId + '/renew', 'POST', { leaseId: job.leaseId });
            setExpires(renewed.expiresAt);
          }, '담당 기한을 연장했습니다.')}>기한 연장</button></div>}
        <div className="pp-grid">
          <label>실제 모델 버전<input required maxLength={120} name="modelVersion" value={modelVersion} onChange={e => setModelVersion(e.target.value)} placeholder="모델명과 버전" /></label>
          <label>검색 방법 버전<input required maxLength={120} name="methodVersion" value={methodVersion} onChange={e => setMethodVersion(e.target.value)} placeholder="예시 · 조명 검색 v1.0" /></label>
          <label>검색 수행 시각<input required type="datetime-local" value={searched} onChange={e => setSearched(e.target.value)} /></label>
        </div>
        <MarkdownInput name="전체 보고서" body={overall} limit={120000} onChange={setOverall} />
      </section>
      <section className="pp-card pp-stack">
        <h2>선행문헌 {citations.length} / {job.maxCitations}건</h2>
        {citations.map((item, i) => <CitationEditor key={item.localKey} item={item}
          change={diff => setCitations(current => current.map(c => c.localKey === item.localKey ? { ...c, ...diff } : c))}
          remove={() => {
            if (!confirm('이 문헌과 문헌별 보고서를 삭제할까요?')) return;
            setDirty(true);
            setCitations(citations.filter((_, n) => n !== i).map((c, n) => ({ ...c, rank: n + 1 })));
          }} />)}
        {short && <>
          <button type="button" disabled={busy} onClick={() => setCitations([...citations, {
            rank: citations.length + 1, localKey: crypto.randomUUID(), kind: 'patent', title: '', reportMd: '',
          }])}>+ 선행문헌 추가</button>
          <label>{citations.length ? '문헌 수 미달 사유' : '유효 문헌이 없는 이유'}
            <textarea required maxLength={1000} rows={2} name="reason" value={reason} onChange={e => setReason(e.target.value)} placeholder="검색 범위와 미달 사유를 작성하세요." />
          </label>
        </>}
        <div className="pp-head"><p>납품 후 심사관이 보고서를 열람할 수 있습니다.</p>
          <button type="submit" disabled={busy} className="pp-primary">{result ? '수정본 납품' : '납품 완료'}</button></div>
      </section>
    </form>
  </>;
}

function Evaluate({ result, current }: { result: Result; current: Evaluation | null }) {
  const { run, bureau, busy, setDirty, refresh } = usePortal();
  const [submitted, setSubmitted] = useState(!!current);
  const citations = result.payload.citations;
  return <form className="pp-card pp-stack" onChange={() => setDirty(true)} onSubmit={e => {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    const ratings: Rating[] = citations.map(c => {
      const cited = fields.get('cite' + c.rank);
      return { citationId: c.citationId!, rank: c.rank, score: Number(fields.get('score' + c.rank)), cited: cited === '' ? null : cited === 'true' };
    });
    run(async () => {
      await call(bureau, '/results/' + result.resultId + '/evaluation', 'PUT', {
        resultVersionId: result.resultVersionId, ratings, comment: String(fields.get('comment')),
      });
      setSubmitted(true);
      setDirty(false);
      if (result.canEdit) refresh();
    }, '평가를 저장했습니다.');
  }}>
    <h2>심사관 평가</h2>
    {citations.length > 0 && <p>인용 여부와 품질을 각각 평가하세요. 3점은 기존 인용문헌의 평균 수준입니다.</p>}
    {citations.map(c => {
      const previous = current?.ratings.find(r => r.citationId === c.citationId);
      return <fieldset key={c.citationId} className="pp-citation pp-stack">
        <legend>{c.rank}. {c.title}</legend>
        <div className="pp-grid">
          <label>실제 인용 여부<select name={'cite' + c.rank} defaultValue={previous?.cited == null ? '' : String(previous.cited)}>
            <option value="">미확정</option><option value="true">인용</option><option value="false">미인용</option>
          </select></label>
          <label>품질 점수<select required name={'score' + c.rank} defaultValue={previous?.score || ''}>
            <option value="">점수 선택</option>{['매우 미흡', '미흡', '평균', '우수', '매우 우수'].map((s,i) => <option value={i+1} key={s}>{i+1}점 · {s}</option>)}
          </select></label>
        </div>
      </fieldset>;
    })}
    <label>평가 의견 (선택)<textarea rows={3} name="comment" maxLength={6000} defaultValue={current?.comment} /></label>
    <div className="pp-row"><button className="pp-primary" disabled={busy}>{submitted ? '평가 수정' : '평가 저장'}</button></div>
  </form>;
}

export function Read({ view, go }: { view: Reader; go: Go }) {
  const { busy, discard } = usePortal();
  const [version, setVersion] = useState(0);
  const path = '/results/' + view.resultId;
  return <>
    <Heading title="조사 보고서" info={numberText(view.job.applicationNumber) + ' · ' + view.title}>
      <button disabled={busy} onClick={() => go({ page: view.from })}>목록으로</button>
    </Heading>
    <Data<Result> path={path + (version ? '?version=' + version : '')}>{result => {
      const { payload } = result;
      const download = path + '/download?version=' + result.version + '&format=md&part=';
      return <>
        <section className="pp-card pp-stack">
          <div className="pp-head">
            <h2>{modelText(payload.model)} · {payload.modelVersion}</h2>
            <div className="pp-row">
              <select aria-label="납품 버전" value={version} disabled={busy} onChange={e => { if (discard()) setVersion(Number(e.target.value)); }}>
                <option value={0}>최신본</option>
                {Array.from({ length: (view.job.version || result.version) - 1 }, (_, i) => <option key={i} value={i+1}>버전 {i+1}</option>)}
              </select>
              {result.canEdit && !version && <button className="pp-small" onClick={() => go({ page: 'deliver', job: view.job, result })}>수정 납품</button>}
            </div>
          </div>
          <p>검색 방법 {payload.methodVersion} · 검색일 {timeText(payload.searchedAt)} · 납품 v{result.version} · {timeText(result.deliveredAt)}</p>
          <p>CPC · {view.job.cpc?.join(', ') || '미확인'}<br />조사 청구범위 · {view.job.versionLabel || payload.claimSetId}
            {view.job.targetClaimNumbers.length ? ' · 제' + view.job.targetClaimNumbers.join(', ') + '항' : ' · 전체 청구항'}</p>
          <div className="pp-row">
            <Download path={download + 'overall'}>전체 보고서 MD</Download>
            <Download path={download + 'combined'}>통합 MD</Download>
            <Download path={path + '/download?format=zip&part=combined&version=' + result.version}>묶음 ZIP</Download>
          </div>
          <NoticeMarkdown markdown={payload.overallReportMd} tableLabel="전체 보고서 표" />
          {payload.shortfallReason && <div className="pp-hint">문헌 수 미달 사유 · {payload.shortfallReason}</div>}
        </section>
        {payload.citations.map(c => <article className="pp-card pp-stack" key={c.citationId}>
          <div className="pp-head"><h2>{c.rank}. {c.title}</h2>
            <Download path={download + 'citation&rank=' + c.rank}>문헌별 MD</Download></div>
          <p>{c.documentNumber || c.bibliography} {c.publicationDate} {c.relatedClaims?.length ? ' · 제' + c.relatedClaims.join(', ') + '항 관련' : ''}</p>
          {c.url && /^https?:\/\//i.test(c.url) && <a href={c.url} className="pp-text" target="_blank" rel="noreferrer noopener">문헌 원문 보기 (새 창)</a>}
          <NoticeMarkdown markdown={c.reportMd} tableLabel={'선행문헌 ' + c.rank + ' 표'} />
        </article>)}
        {result.canEvaluate && !version && <Data<{evaluation: Evaluation | null}> path={path + '/evaluation?version=' + result.version}>
          {data => <Evaluate current={data.evaluation} result={result} />}
        </Data>}
      </>;
    }}</Data>
  </>;
}
