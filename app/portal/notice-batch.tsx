import { useEffect, useRef, useState } from 'react';
import { examples } from '@/app/lib/portal/assessment-sample';
import type { NoticeOutcome, NoticePage, NoticeTarget } from '@/app/lib/portal/notice-checks';
import { ApiError, call, numberText, problem, usePortal } from './common';
import type { Stats } from './statistics-report';

type Progress = {
  scope:string; phase:'loading'|'running'|'done'|'stopped';
  total:number; done:number; graded:number; review:number; waiting:number; skipped:number; failed:number;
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

  function start() {
    run(async ()=>{
      const controller = new AbortController();
      stop.current=controller;
      setStopping(false);
      const p:Progress = {scope,phase:'loading',total:0,done:0,graded:0,review:0,waiting:0,skipped:0,failed:0,errors:[]};
      const update = () => setProgress({...p,errors:[...p.errors]});
      const targets:NoticeTarget[] = [];
      let next=0;
      // The server schedules individual KIPRIS calls. Bound browser work and allow in-flight saves to finish.
      async function worker() {
        while (!controller.signal.aborted && next<targets.length) {
          const item=targets[next++];
          const path=(item.demo ? '/admin/deliveries' : '') + '/requests/' + encodeURIComponent(item.requestId)
            + '/utilization?mode=after&batch=1';
          try {
            const {outcome} = await call<{outcome:NoticeOutcome}>(item.bureau,path,'POST',{
              lastChecked:item.lastChecked,...((item.demo || bureau==='샘플') && {example}),
            });
            if (outcome==='waiting' || outcome==='skipped' || outcome==='review') p[outcome]++;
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

export function NoticeBatch({stats,batch}:{stats:Stats['noticeStats'];batch:ReturnType<typeof useNoticeBatch>}) {
  const {total,waiting}=stats;
  const unchecked=total.delivered-total.checked;
  const count=unchecked+waiting;
  const p=batch.progress;
  const running=p?.phase==='running' || p?.phase==='loading';
  if (!total.delivered) return null;
  return <div className="pp-notice-batch">
    <div className="pp-head">
      <div>
        <strong>조회 대상 {count}건</strong>
        <span>미확인 {unchecked}건 · 미착수 {waiting}건</span>
      </div>
      <div className="pp-row">
        {batch.sample && count>0 && <label>가상 심사이력
          <select value={batch.example} disabled={batch.busy} onChange={e=>batch.setExample(e.target.value)}>
            {Object.entries(examples).map(([key,label])=><option key={key} value={key}>{label}</option>)}
          </select>
        </label>}
        {running ? <button type="button" className="pp-small" disabled={batch.stopping} onClick={batch.cancel}>
          {batch.stopping ? '중지 중…' : '조회 중지'}</button>
          : <button type="button" className="pp-primary pp-small" onClick={batch.start} disabled={!count || batch.busy}>
            심사이력 일괄 조회</button>}
      </div>
    </div>
    {p && <div className="pp-batch-progress" role="status">
      {running && <progress max={p.total || 1} value={p.phase==='loading' ? undefined : p.done} aria-label="심사이력 조회 진행률" />}
      <b>{p.phase==='loading' ? '대상 확인 중' : running ? '조회 중' : p.phase==='done' ? '조회 완료' : '조회 중지'}</b>
      {p.phase!=='loading' && <> {p.done} / {p.total}건 · 신규 착수 {p.graded+p.review}건
        (판정 완료 {p.graded}건, 확인 필요 {p.review}건) · 미착수 {p.waiting}건
        {p.skipped>0 && <> · 건너뜀 {p.skipped}건</>}
        {p.failed>0 && <> · 실패 {p.failed}건</>}</>}
      {p.errors.length>0 && <details open>
        <summary>조회 오류{p.failed>5 && ' (처음 5건)'}</summary>
        {p.errors.map((message,i)=><div key={i}>{message}</div>)}
      </details>}
    </div>}
    <small>{running ? '화면을 벗어나거나 중지하면 진행 중인 건까지만 저장합니다.' : <>
      새로 착수한 건만 자동평가합니다. 확정된 건은 개별 화면에서만 다시 평가할 수 있습니다.
      {count>0 && (batch.sample ? ' 가상 이력으로만 연습합니다.' : ' 필요하면 통지서의 거절이유·조문·첨부 목록을 OpenAI로 보냅니다.')}
    </>}</small>
  </div>;
}
