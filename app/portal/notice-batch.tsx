import { useEffect, useRef, useState } from 'react';
import { examples } from '@/app/lib/portal/assessment-sample';
import type { NoticeOutcome, NoticePage, NoticeTarget } from '@/app/lib/portal/notice-checks';
import { ApiError, call, numberText, problem, usePortal } from './common';
import type { Stats } from './statistics-report';

type Progress = {
  scope:string; retry:boolean; phase:'loading'|'running'|'done'|'stopped';
  total:number; done:number; graded:number; review:number; awaiting:number; waiting:number; skipped:number; failed:number;
  errors:string[];
};

// Keep the result above Report so it survives the statistics reload.
export function useNoticeBatch(filter:string) {
  const {bureau,dataPrefix,run,refresh,busy} = usePortal();
  const scope = JSON.stringify([bureau,dataPrefix,filter]);
  const [progress,setProgress] = useState<Progress>();
  const [stopping,setStopping] = useState(false);
  const [example,setExample] = useState('sequence');
  const stop = useRef<AbortController | null>(null);
  useEffect(()=>()=>stop.current?.abort(),[scope]);

  function start(retry=false) {
    run(async ()=>{
      const controller = new AbortController();
      stop.current=controller;
      setStopping(false);
      const p:Progress = {scope,retry,phase:'loading',total:0,done:0,graded:0,review:0,awaiting:0,waiting:0,skipped:0,failed:0,errors:[]};
      const update = () => setProgress({...p,errors:[...p.errors]});
      const targets:NoticeTarget[] = [];
      let next=0;
      // The server schedules individual KIPRIS calls. Bound browser work and allow in-flight saves to finish.
      async function worker() {
        while (!controller.signal.aborted && next<targets.length) {
          const item=targets[next++];
          const path=(item.demo ? '/admin/deliveries' : '') + '/requests/' + encodeURIComponent(item.requestId)
            + '/utilization?mode=after&batch=1' + (retry ? '&retry=review' : '');
          try {
            const {outcome} = await call<{outcome:NoticeOutcome}>(item.bureau,path,'POST',{
              lastChecked:item.lastChecked,...((item.demo || bureau==='샘플') && {example}),
            });
            if (outcome==='waiting' || outcome==='skipped' || outcome==='review' || outcome==='awaiting') p[outcome]++;
            else p.graded++;
          } catch (error) {
            p.failed++;
            if (p.errors.length<5) p.errors.push(numberText(item.applicationNumber) + ' · ' + problem(error));
            if (error instanceof ApiError && [401,403,429,503].includes(error.status)) controller.abort();
          }
          p.done++;
          update();
        }
      }
      update();
      try {
        const params = new URLSearchParams(filter);
        params.set('detail','notice-targets');
        if (retry) params.set('retry','review');
        do {
          const page=await call<NoticePage>(bureau,dataPrefix + '/stats/monthly?' + params);
          if (controller.signal.aborted) return;
          targets.push(...page.items);
          if (!page.cursor) break;
          params.set('cursor',page.cursor);
        } while (!controller.signal.aborted);
        p.total=targets.length;
        p.phase='running';
        update();
        await Promise.all(Array.from({length:Math.min(6,targets.length)},worker));
      } catch (error) {
        p.errors.push(problem(error));
        controller.abort();
      } finally {
        p.phase=controller.signal.aborted ? 'stopped' : 'done';
        stop.current=null;
        update();
        refresh();
      }
    });
  }

  function cancel() {
    stop.current?.abort();
    setStopping(true);
  }

  return {start,cancel,busy,stopping,example,setExample,sample:bureau==='샘플' || !!dataPrefix,
    progress:progress?.scope===scope ? progress : undefined};
}

type BatchProps = {stats:Stats['noticeStats']; batch:ReturnType<typeof useNoticeBatch>};
function batchInfo({stats,batch}:BatchProps) {
  const {total,waiting}=stats;
  const unchecked=total.delivered-total.checked;
  const count=unchecked+waiting;
  const p=batch.progress;
  const running=p?.phase==='running' || p?.phase==='loading';
  return {total,waiting,unchecked,count,p,running};
}

export function NoticeBatchButton({stats,batch}:BatchProps) {
  const {running,count}=batchInfo({stats,batch});
  return running
    ? <button type="button" className="pp-small" disabled={batch.stopping} onClick={batch.cancel}>
        {batch.stopping ? '중지 중…' : '조회 중지'}</button>
    : <button type="button" className="pp-primary pp-small" onClick={()=>batch.start()} disabled={!count || batch.busy}
        aria-label="심사이력 일괄 조회"><span>심사이력</span>일괄 조회</button>;
}

export function NoticeBatch({stats,batch}:BatchProps) {
  const {total,waiting,unchecked,count,p,running}=batchInfo({stats,batch});
  if (!total.delivered) return null;
  return <div className="pp-notice-batch">
    <div className="pp-stat-notice-summary">
      <strong>조회 대상 {count}건</strong>
      {count>0 && <span>미확인 {unchecked}건 · 미착수 {waiting}건</span>}
      {stats.retryable>0 && <button type="button" className="pp-small" disabled={running || batch.busy}
        onClick={()=>batch.start(true)}>{stats.awaiting===stats.retryable ? '원문 대기 '+stats.awaiting+'건 재조회'
          : (stats.awaiting ? '미판정 ' : '확인 필요 ')+stats.retryable+'건 재평가'}</button>}
      {stats.awaiting>0 && stats.awaiting<stats.retryable && <span>원문 대기 {stats.awaiting}건 포함</span>}
      {batch.sample && (count>0 || stats.retryable>0) && <label>가상 심사이력
        <select value={batch.example} disabled={batch.busy} onChange={e=>batch.setExample(e.target.value)}>
          {Object.entries(examples).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select>
      </label>}
      <details>
        <summary>집계 기준</summary>
        <p>의뢰일 다음 날부터 통지서·거절결정서·등록결정서가 발송된 의뢰를 한 번씩 셉니다.
          각 비율은 미판정을 포함한 착수 건수 기준입니다. AI 전체는 모델별 납품 문헌을 합쳐 평가합니다.</p>
        <p>전부활용률은 착수등록, 진보성 거절이유가 없는 첫 통지, 진보성 거절이유가 있고 인용문헌이 모두 일치한 첫 통지로 나눕니다.
          진보성 기록이 없는 과거 판정은 합계에만 포함합니다.</p>
        <p>첫 통지에서 AI 문헌으로 신규성을 부정하면 ‘신규성 부정’과 ‘주인용발명’에 모두 포함합니다.
          진보성을 부정할 때는 ‘인용발명 1’이 AI 문헌이면 주인용발명으로 셉니다. 두 조건이 겹쳐도 한 건입니다.</p>
        <p>미판정 건수를 누르면 사유가 열립니다. 첫 통지서의 원문을 기다리거나 문헌 대조를 마치지 못한 건은 따로 재평가할 수 있습니다.</p>
        <p>일괄 조회는 미확인·미착수 건만 평가합니다. 확정 건은 의뢰 목록에서 직접 다시 평가할 수 있습니다.
          {batch.sample ? ' 가상 이력만 사용합니다.' : ' 필요하면 거절이유·조문·첨부 목록을 OpenAI로 보냅니다.'}</p>
      </details>
    </div>
    {p && <div className="pp-batch-progress" role="status">
      {running && <progress max={p.total || 1} value={p.phase==='loading' ? undefined : p.done} aria-label="심사이력 조회 진행률" />}
      <b>{p.phase==='loading' ? '대상 확인 중' : running ? '조회 중' : p.phase==='done' ? '조회 완료' : '조회 중지'}</b>
      {p.phase!=='loading' && <> {p.done} / {p.total}건 · {p.retry ? '판정 완료 '+p.graded : '신규 착수 '+(p.graded+p.review+p.awaiting)}건
        {p.awaiting>0 && <> · 원문 대기 {p.awaiting}건</>}
        {p.review>0 && <> (확인 필요 {p.review}건)</>}
        {p.waiting>0 && <> · 미착수 {p.waiting}건</>}
        {p.skipped>0 && <> · 건너뜀 {p.skipped}건</>}
        {p.failed>0 && <> · 실패 {p.failed}건</>}</>}
      {p.errors.length>0 && <details open>
        <summary>조회 오류{p.failed>5 && ' (처음 5건)'}</summary>
        {p.errors.map((message,i)=><div key={i}>{message}</div>)}
      </details>}
    </div>}
    {running && <small>화면을 벗어나면 진행 중인 건까지만 저장합니다.</small>}
  </div>;
}
