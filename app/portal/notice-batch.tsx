import { useEffect, useRef, useState } from 'react';
import { examples } from '@/app/lib/portal/assessment-sample';
import type { NoticeOutcome, NoticePage, NoticeTarget } from '@/app/lib/portal/notice-checks';
import { ApiError, call, numberText, problem, usePortal } from './common';
import type { Stats } from './statistics-report';

type BatchMode = boolean | 'family';
type Progress = {
  scope:string; phase:'loading'|'running'|'done'|'stopped';
  total:number; done:number; skipped:number; failed:number;
  errors:string[];
  retrying:boolean;
  family:boolean; changed:number; reviewCount:number;
  retry?:{review:BatchMode; targets:NoticeTarget[]};
};

// Keep the result above Report so it survives the statistics reload.
export function useNoticeBatch(filter:string) {
  const {bureau,run,refresh,busy} = usePortal();
  const scope = JSON.stringify([bureau,filter]);
  const [progress,setProgress] = useState<Progress>();
  const [stopping,setStopping] = useState(false);
  const [example,setExample] = useState('sequence');
  const stop = useRef<AbortController | null>(null);
  useEffect(()=>()=>stop.current?.abort(),[scope]);

  function start(review:BatchMode=false, retryTargets?:NoticeTarget[]) {
    const family=review==='family';
    const retry=family?'family':review?'review':'';
    run(async ()=>{
      const controller = new AbortController();
      stop.current=controller;
      setStopping(false);
      const p:Progress = {scope,phase:'loading',total:0,done:0,skipped:0,failed:0,errors:[],retrying:!!retryTargets,
        family,changed:0,reviewCount:0};
      const update = () => setProgress({...p,errors:[...p.errors]});
      const targets = retryTargets ?? [];
      const failures:NoticeTarget[] = [];
      let next=0;
      // The server schedules individual KIPRIS calls. Bound browser work and allow in-flight saves to finish.
      async function worker() {
        while (!controller.signal.aborted && next<targets.length) {
          const item=targets[next++];
          const path=(item.demo ? '/admin/deliveries' : '') + '/requests/' + encodeURIComponent(item.requestId)
            + '/utilization?mode='+(item.mode ?? 'after')+'&batch=1' + (retry ? '&retry='+retry : '');
          try {
            const {outcome,changed,review:check} = await call<{outcome:NoticeOutcome;changed?:boolean;review?:boolean}>(item.bureau,path,'POST',{
              lastChecked:item.lastChecked,...(!family && (item.demo || bureau==='샘플') && {example}),
            });
            if (outcome==='skipped') p.skipped++;
            if (changed) p.changed++;
            if (check) p.reviewCount++;
          } catch (error) {
            failures.push(item);
            p.failed=failures.length;
            if (p.errors.length<5) p.errors.push(numberText(item.applicationNumber) + ' · ' + problem(error));
            if (error instanceof ApiError && [401,403,429,503].includes(error.status)) controller.abort();
          }
          p.done++;
          update();
        }
      }
      update();
      try {
        // A retry keeps the original targets and lastChecked values for the server's atomic check.
        if (!retryTargets) {
          const params = new URLSearchParams(filter);
          params.set('detail','notice-targets');
          if (retry) params.set('retry',retry);
          do {
            const page=await call<NoticePage>(bureau,'/stats/monthly?' + params);
            if (controller.signal.aborted) return;
            targets.push(...page.items);
            if (!page.cursor) break;
            params.set('cursor',page.cursor);
          } while (!controller.signal.aborted);
        }
        p.total=targets.length;
        p.phase='running';
        update();
        await Promise.all(Array.from({length:Math.min(2,targets.length)},worker));
      } catch (error) {
        p.errors.push(problem(error));
        controller.abort();
      } finally {
        p.phase=controller.signal.aborted ? 'stopped' : 'done';
        // On an interrupted retry, untouched items still belong to the original failure list.
        const remaining=retryTargets ? failures.concat(targets.slice(next)) : failures;
        if (remaining.length) p.retry={review,targets:remaining};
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

  return {start,cancel,busy,stopping,example,setExample,sample:bureau==='샘플',
    progress:progress?.scope===scope ? progress : undefined};
}

type BatchProps = {stats:Stats['noticeStats']; batch:ReturnType<typeof useNoticeBatch>};
export function pendingNotices(stats:Stats['noticeStats']) {
  return stats.targets;
}

function batchInfo({stats,batch}:BatchProps) {
  const count=pendingNotices(stats);
  const p=batch.progress;
  const running=p?.phase==='running' || p?.phase==='loading';
  return {count,p,running};
}

function progressLabel(p:Progress) {
  if (p.phase==='loading') return '대상 확인 중';
  const action=p.family ? '패밀리 재판정' : p.retrying ? '실패 건 재조회' : '조회';
  return action + (p.phase==='running' ? ' 중' : p.phase==='done' ? ' 완료' : ' 중지');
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
  const retry=p?.retry;
  const actions = (batch.sample && count > 0) || stats.retryable > 0 || stats.familyTargets>0 || !!retry;
  const showResult = p && (p.family || running || p.retrying || p.phase === 'stopped' || p.skipped > 0 || p.errors.length > 0);
  if (!actions && !showResult) return null;
  return <div className="pp-notice-batch">
    {actions && <div className="pp-stat-notice-summary">
      {retry && <button type="button" className="pp-small" disabled={batch.busy}
        onClick={()=>batch.start(retry.review,retry.targets)}>실패 {retry.targets.length}건만 재조회</button>}
      {stats.retryable>0 && <button type="button" className="pp-small" disabled={running || batch.busy}
        onClick={()=>batch.start(true)}>조회 오류 {stats.retryable}건 재조회</button>}
      {stats.familyTargets>0 && <button type="button" className="pp-small" disabled={running || batch.busy}
        title="현재 조건의 일부활용·미활용 중 직권 판정과 패밀리 확인 완료 건은 제외합니다."
        onClick={()=>batch.start('family')}>패밀리 반영 재판정 {stats.familyTargets}건</button>}
      {batch.sample && (count>0 || stats.retryable>0) && <label>가상 심사이력
        <select value={batch.example} disabled={batch.busy} onChange={e=>batch.setExample(e.target.value)}>
          {Object.entries(examples).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select>
      </label>}
    </div>}
    {showResult && <div className="pp-batch-progress" role="status">
      <b>{progressLabel(p)}</b>
      {p.total>0 && <> {p.done} / {p.total}건</>}
      {p.family && <> · 등급 변경 {p.changed}건</>}
      {p.reviewCount>0 && <> · 추가 검증 {p.reviewCount}건</>}
      {p.phase==='stopped' && p.done<p.total && <> · 미조회 {p.total-p.done}건</>}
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
