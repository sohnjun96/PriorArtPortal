import { useEffect, useRef, useState } from 'react';
import { examples } from '@/app/lib/portal/assessment-sample';
import type { NoticeOutcome, NoticePage, NoticeTarget } from '@/app/lib/portal/notice-checks';
import { ApiError, call, numberText, problem, usePortal } from './common';
import type { Stats } from './statistics-report';

type Progress = {
  scope:string; phase:'loading'|'running'|'done'|'stopped';
  total:number; done:number; skipped:number; failed:number;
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
      const p:Progress = {scope,phase:'loading',total:0,done:0,skipped:0,failed:0,errors:[]};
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
            if (outcome==='skipped') p.skipped++;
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
export function pendingNotices(stats:Stats['noticeStats']) {
  return stats.total.delivered - stats.total.checked + stats.waiting;
}

function batchInfo({stats,batch}:BatchProps) {
  const count=pendingNotices(stats);
  const p=batch.progress;
  const running=p?.phase==='running' || p?.phase==='loading';
  return {count,p,running};
}

export function NoticeBatchButton({stats,batch}:BatchProps) {
  const {running,count}=batchInfo({stats,batch});
  if (!running && !count) return null;
  return running
    ? <button type="button" className="pp-small" disabled={batch.stopping} onClick={batch.cancel}>
        {batch.stopping ? '중지 중…' : '조회 중지'}</button>
    : <button type="button" className="pp-primary pp-small" onClick={()=>batch.start()} disabled={batch.busy}
        aria-label={'심사이력 일괄 조회 ' + count + '건'}><span>심사이력</span>일괄 조회 {count}건</button>;
}

export function NoticeBatch({stats,batch}:BatchProps) {
  const {count,p,running}=batchInfo({stats,batch});
  const actions = count > 0 || stats.retryable > 0;
  const showResult = p && (running || p.phase === 'stopped' || p.skipped > 0 || p.errors.length > 0);
  if (!actions && !showResult) return null;
  return <div className="pp-notice-batch">
    {actions && <div className="pp-stat-notice-summary">
      {stats.retryable>0 && <button type="button" className="pp-small" disabled={running || batch.busy}
        onClick={()=>batch.start(true)}>{stats.awaiting===stats.retryable ? '원문 대기 '+stats.awaiting+'건 재조회'
          : (stats.awaiting ? '미판정 ' : '확인 필요 ')+stats.retryable+'건 재평가'}</button>}
      {batch.sample ? <label>가상 심사이력
        <select value={batch.example} disabled={batch.busy} onChange={e=>batch.setExample(e.target.value)}>
          {Object.entries(examples).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select>
      </label> : <small>필요 시 통지서의 거절이유·조문·첨부 목록을 OpenAI로 전송합니다.</small>}
    </div>}
    {showResult && <div className="pp-batch-progress" role="status">
      <b>{p.phase==='loading' ? '대상 확인 중' : running ? '조회 중' : p.phase==='done' ? '조회 완료' : '조회 중지'}</b>
      {p.total>0 && <> {p.done} / {p.total}건</>}
      {p.skipped>0 && <> · 건너뜀 {p.skipped}건</>}
      {p.failed>0 && <> · 실패 {p.failed}건</>}
      {p.errors.length>0 && <details open>
        <summary>조회 오류{p.failed>5 && ' (처음 5건)'}</summary>
        {p.errors.map((message,i)=><div key={i}>{message}</div>)}
      </details>}
    </div>}
    {running && <small>화면을 닫거나 이동하면 조회가 중지됩니다.</small>}
  </div>;
}
