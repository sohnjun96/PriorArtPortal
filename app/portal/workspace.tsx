import { useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { call, Data, Download, Empty, Heading, modelText, numberText, Status, timeText, usePortal } from './common';
import type { Actor, Go, Job, Lookup, RequestRow } from './types';

const example = '10-2024-0000001';

export function NewRequest({ go }: { go: Go }) {
  const { bureau, run, busy } = usePortal();
  const [num, setNum] = useState(bureau === '샘플' ? example : '10-');
  const [lookup, setLookup] = useState<Lookup>();
  const [index, setIndex] = useState(0);
  const [selected, setSelected] = useState<number[]>([]);
  const set = lookup?.claimSets[index];
  const [token, resetToken] = useState('');
  return <>
    <Heading title="조사 의뢰" info="출원정보를 조회한 뒤 조사할 청구범위를 확인하세요.">
      <button disabled={busy} onClick={() => go({ page: 'requests' })}>목록으로</button>
    </Heading>
    <section className="pp-card pp-stack">
      <form className="pp-tools" onSubmit={e => {
        e.preventDefault();
        run(async () => {
          setLookup(undefined);
          const data = await call<Lookup>(bureau, '/applications/lookup', 'POST', { applicationNumber: num.trim() });
          setLookup(data); setIndex(0); setSelected([]); resetToken(crypto.randomUUID());
        });
      }}>
        <label>출원번호<input required value={num} inputMode="numeric" maxLength={15} placeholder={example} onChange={e => { setNum(e.target.value); setLookup(undefined); }} disabled={busy} /></label>
        <button disabled={busy} className="pp-primary"><AppIcon name="search" />출원 조회</button>
        {bureau === '샘플' && <button type="button" disabled={busy} onClick={() => {
          setLookup(undefined);
          setNum('10-2024-' + String(Math.floor(Math.random() * 9999999) + 1).padStart(7, '0'));
        }}>다른 연습 번호</button>}
      </form>
      <p>{bureau === '샘플' ? '이미 의뢰한 번호라면 다른 연습 번호로 조회하세요. 모든 번호에 가상 자료를 사용합니다.' : '공개된 출원만 의뢰할 수 있습니다. 하이픈 없이 숫자만 입력해도 됩니다.'}</p>
    </section>
    {lookup && <form className="pp-card pp-stack" onSubmit={e => {
      e.preventDefault();
      const fields = new FormData(e.currentTarget);
      if (!set) return;
      run(async () => {
        await call(bureau, '/requests', 'POST', {
          lookupId: lookup.lookupId, claimSetId: set.claimSetId, targetClaimNumbers: selected,
          searchNotes: fields.get('notes'), searchReferenceDate: fields.get('date') || undefined,
        }, token);
        go({ page: 'requests' });
      }, '조사 의뢰를 접수했습니다.');
    }}>
      <div><span className="pp-eyebrow">{numberText(lookup.applicationNumber)}</span><h2>{lookup.title}</h2></div>
      <dl className="pp-meta">
        <div><dt>출원일</dt><dd>{lookup.applicationDate}</dd></div>
        <div><dt>공개번호</dt><dd>{lookup.publicationNumber}</dd></div>
        <div><dt>공개일</dt><dd>{lookup.publicationDate}</dd></div>
        <div><dt>CPC</dt><dd>{lookup.cpc.join(', ') || '미확인'}</dd></div>
      </dl>
      {!!lookup.priorities?.length && <div className="pp-hint"><b>우선권 주장</b>
        {lookup.priorities.map((priority, i) => <p key={i}>{priority.country} · {priority.number} · {priority.date}</p>)}
      </div>}
      {lookup.history.length > 0 && <details><summary>행정처리 이력 {lookup.history.length}건</summary>
        {lookup.history.map((event, i) => <p key={i}>{event.date} · {event.title}</p>)}
      </details>}
      {lookup.warnings.map((text, i) => <div className="pp-hint" key={i}>{text}</div>)}
      {set ? <>
        <label>조사 대상 청구범위<select value={index} onChange={e => { setIndex(Number(e.target.value)); setSelected([]); }}>
          {lookup.claimSets.map((s, i) => <option key={s.claimSetId} value={i}>{s.versionLabel} · {s.sourceDate} · {s.claims.length}개 항</option>)}
        </select></label>
        <fieldset><legend>중점 조사 청구항</legend>
          <p>{selected.length ? selected.length + '개 항을 선택했습니다.' : '선택하지 않으면 전체 청구항을 조사합니다.'}</p>
          <div className="pp-claims">{set.claims.map(c => <label key={c.number} className="pp-check">
            <input type="checkbox" checked={selected.includes(c.number)} onChange={e => setSelected(e.target.checked ? [...selected, c.number] : selected.filter(n => n !== c.number))} />
            <span><strong>제{c.number}항</strong> {c.text}</span>
          </label>)}</div>
        </fieldset>
        <label>검색 기준일<input type="date" name="date" required defaultValue={lookup.applicationDate} />
          <small>기본값은 출원일입니다. 우선권 주장 내역을 확인하고 필요하면 변경하세요.</small>
        </label>
        <label>조사 요청사항 (선택)<textarea name="notes" rows={3} maxLength={2000} placeholder="중점 조사할 기술이나 기존 검색 문헌 등" /></label>
        <div className="pp-head"><small>조회 유효시간 · {timeText(lookup.expiresAt)}까지</small>
          <button disabled={busy} className="pp-primary">조사 의뢰 접수</button></div>
      </> : <p>원문을 확인한 청구범위가 없어 의뢰할 수 없습니다.</p>}
    </form>}
  </>;
}

function Pager({ stack, update, next }: { stack: string[]; update: (value: string[]) => void; next?: string }) {
  return (next || stack.length > 0) && <div className="pp-row pp-pager">
    <button disabled={!stack.length} onClick={() => update(stack.slice(0, -1))}>이전</button>{stack.length + 1}
    <button disabled={!next} onClick={() => next && update(stack.concat(next))}>다음</button>
  </div>;
}

function CaseInfo({ item }: { item: RequestRow | Job }) {
  return <div className="pp-case">
    <div className="pp-row"><strong>{numberText(item.applicationNumber)}</strong><small>{timeText(item.requestedAt)} 의뢰</small></div>
    <h2>{item.title}</h2>
    <p>{item.bureau} · {item.division} · {item.targetClaimNumbers?.length ? '제' + item.targetClaimNumbers.join(', ') + '항' : '전체 청구항'}{item.searchReferenceDate && ' · 기준일 ' + item.searchReferenceDate}</p>
    <details><summary>의뢰 상세 정보</summary>
      <p>의뢰번호 · {item.requestId}</p>
      <p>CPC · {item.cpc?.join(', ') || '미확인'}</p>
      <p>적용 청구범위 · {item.versionLabel || item.claimSetId}</p>
    </details>
    {item.searchNotes && <div className="pp-hint">{item.searchNotes}</div>}
  </div>;
}

export function Requests({ go, canRequest }: { go: Go; canRequest: boolean }) {
  const { run, busy, bureau, refresh } = usePortal();
  const [stack, update] = useState<string[]>([]);
  return <>
    <Heading title="내 조사 의뢰" info="먼저 도착한 보고서부터 읽고 평가할 수 있습니다.">
      <div className="pp-row"><button onClick={refresh} disabled={busy}>새로고침</button>{canRequest && <button disabled={busy} className="pp-primary" onClick={() => go({ page: 'lookup' })}>새 조사 의뢰<AppIcon name="arrow-right" /></button>}</div>
    </Heading>
    <Data<{ items: RequestRow[]; used: number; limit: number; nextCursor?: string }> path={'/requests' + (stack.length ? '?cursor=' + encodeURIComponent(stack.at(-1)!) : '')}>
      {data => <>
        {canRequest ? <div className="pp-quota"><span>의뢰 한도</span><strong>{data.used} / {data.limit}건</strong><progress aria-label="의뢰 한도 사용량" value={data.used} max={data.limit || 1} /></div> :
          <p className="pp-hint">새 조사는 내 정보에서 소속 심사국으로 이동해 의뢰할 수 있습니다.</p>}
        {!data.items.length && <Empty>등록한 의뢰가 없습니다.{canRequest && <button onClick={() => go({ page: 'lookup' })}>첫 조사 의뢰하기</button>}</Empty>}
        {data.items.map(item => <article className="pp-card pp-stack" key={item.requestId}>
          <div className="pp-head"><CaseInfo item={item} /><div className="pp-row">
            <Status state={item.state} />
            {item.evaluationState && item.evaluationState !== 'waiting' &&
              <Status state={item.evaluationState === 'complete' ? 'evaluated' : item.evaluationState === 'partial' ? 'rating' : 'waiting'} />}
          </div></div>
          {item.jobs.map(job => <div className="pp-line" key={job.jobId}>
            <strong>{modelText(job.model)}</strong><Status state={job.state} />
            {job.resultId && <button className="pp-small" onClick={() => go({ page: 'read', from: 'requests', title: item.title, resultId: job.resultId!, job })}>
              {job.evaluated ? '보고서와 평가 보기' : '보고서 평가하기'}<AppIcon name="arrow-right" size={16} />
            </button>}
          </div>)}
          {item.canCancel && <div className="pp-row"><button className="pp-danger pp-small" disabled={busy} onClick={() => {
            if (confirm('착수 전인 이 의뢰를 취소할까요?')) run(async () => { await call(bureau, '/requests/' + item.requestId + '/cancel', 'POST', {}); refresh(); }, '의뢰를 취소했습니다.');
          }}>의뢰 취소</button></div>}
        </article>)}
        <Pager stack={stack} update={update} next={data.nextCursor} />
      </>}
    </Data>
  </>;
}

export function Jobs({ go, actor }: { go: Go; actor: Actor }) {
  const { run, busy, bureau, refresh } = usePortal();
  const [state, setState] = useState('');
  const [model, setModel] = useState('');
  const [stack, update] = useState<string[]>([]);
  const query = new URLSearchParams();
  if (state) query.set('state', state);
  if (model) query.set('model', model);
  if (stack.length) query.set('cursor', stack.at(-1)!);
  const act = (job: Job, op: string, success: string, reason?: string) => run(async () => {
    await call(bureau, (op === 'retry' ? '/admin' : '') + '/jobs/' + job.jobId + '/' + op, 'POST', { leaseId: job.leaseId, reason });
    refresh();
  }, success);
  return <>
    <Heading title="조사 작업" info="모델별로 작업을 맡아 검색하고 보고서를 납품합니다.">
      <form className="pp-tools" onSubmit={e => {
        e.preventDefault();
        const value = String(new FormData(e.currentTarget).get('model')).trim();
        if (value === model) refresh();
        else { setModel(value); update([]); }
      }}>
        <label><input name="model" aria-label="모델 이름" placeholder="전체 모델" maxLength={40} /></label>
        <select aria-label="조사 상태" value={state} onChange={e => { setState(e.target.value); update([]); }}>
          <option value="">모든 상태</option><option value="queued">조사 대기</option><option value="in_progress">조사 중</option>
          <option value="failed">조사 실패</option><option value="delivered">납품 완료</option>
          <option value="cancelled">취소</option>
        </select><button disabled={busy}>조회</button>
      </form>
    </Heading>
    <Data<{ items: Job[]; nextCursor?: string }> path={'/jobs' + (query.size ? '?' + query : '')}>{data => <>
      {!data.items.length && <Empty>조회 조건에 맞는 조사 작업이 없습니다.</Empty>}
      {data.items.map(job => <article key={job.jobId} className="pp-card pp-stack">
        <div className="pp-head"><CaseInfo item={job} /><div className="pp-row"><b>{modelText(job.model)}</b><Status state={job.state} /></div></div>
        {job.failureReason && <p>실패 사유 · {job.failureReason}</p>}
        {job.state === 'queued' && <div className="pp-row"><button className="pp-primary" disabled={busy} onClick={() => act(job, 'claim', '조사를 맡았습니다. 담당 기한을 확인해 주세요.')}>조사 착수</button></div>}
        {(actor.role === 'admin' || (job.state === 'in_progress' && job.mine)) &&
          <div className="pp-row"><Download path={'/jobs/' + job.jobId + '/publication'}>공개공보 PDF</Download>
            <Download path={'/jobs/' + job.jobId + '/claims'}>청구범위 JSON</Download></div>}
        {job.state === 'in_progress' && (job.mine && job.leaseId ? <>
          <p>내 담당 기한 · {timeText(job.expiresAt)}까지</p>
          <div className="pp-line">
            <button disabled={busy} className="pp-small" onClick={() => act(job, 'renew', '담당 기한을 연장했습니다.')}>기한 연장</button>
            <button disabled={busy} className="pp-small" onClick={() => { if (confirm('다른 사람이 이 조사를 맡을 수 있도록 반납할까요?')) act(job, 'release', '작업을 반납했습니다.'); }}>반납</button>
            <button disabled={busy} className="pp-small pp-danger" onClick={() => { const reason = prompt('검색에 실패한 이유를 입력하세요.')?.trim(); if (reason) act(job, 'failure', '실패 사유를 등록했습니다.', reason); }}>실패 등록</button>
            <button disabled={busy} className="pp-primary" onClick={() => go({ page: 'deliver', job })}>결과 납품</button>
          </div>
        </> : <p>다른 담당자가 조사 중입니다.</p>)}
        {job.resultId && <div className="pp-row"><button onClick={() => go({ page: 'read', resultId: job.resultId!, title: job.title, from: 'jobs', job })}>납품 결과 보기</button></div>}
        {job.state === 'failed' && actor.role === 'admin' && <div className="pp-row"><button onClick={() => act(job, 'retry', '대기 목록으로 되돌렸습니다.')} disabled={busy}>재배정</button></div>}
      </article>)}
      <Pager stack={stack} update={update} next={data.nextCursor} />
    </>}</Data>
  </>;
}
