import { useEffect, useRef, useState } from 'react';
import { examples } from '@/app/lib/portal/assessment-sample';
import type { NoticeOutcome, NoticePage, NoticeTarget } from '@/app/lib/portal/notice-checks';
import { ApiError, call, numberText, problem, usePortal } from './common';
import type { Stats } from './statistics-report';

type NoticeStats = Stats['noticeStats'];
type Task = NoticeTarget & {retry:''|'review'|'family'};
type Resume = {targets:Task[]; onlyFailures:boolean};
type Progress = {
  scope:string; phase:'loading'|'running'|'done'|'stopped';
  total:number; done:number; skipped:number; failed:number;
  errors:string[];
  retrying:boolean;
  family:boolean; changed:number; reviewCount:number;
  resume?:Resume;
};

function groups(stats:NoticeStats) {
  return ([
    {retry:'',label:'미확인·미착수',count:stats.targets},
    {retry:'review',label:'조회 오류',count:stats.retryable},
    {retry:'family',label:'패밀리 재판정',count:stats.familyTargets},
  ] as const).filter(group=>group.count>0);
}

// Keep the result above Report so it survives the statistics reload.
export function useNoticeBatch(filter:string) {
  const {bureau,run,refresh,busy} = usePortal();
  const scope = JSON.stringify([bureau,filter]);
  const [progress,setProgress] = useState<Progress>();
  const [stopping,setStopping] = useState(false);
  const [example,setExample] = useState('sequence');
  const stop = useRef<AbortController | null>(null);
  useEffect(()=>()=>stop.current?.abort(),[scope]);

  function start(stats:NoticeStats, resume?:Resume) {
    run(async ()=>{
      const controller = new AbortController();
      stop.current=controller;
      setStopping(false);
      const p:Progress = {scope,phase:'loading',total:0,done:0,skipped:0,failed:0,errors:[],retrying:!!resume?.onlyFailures,
        family:false,changed:0,reviewCount:0};
      const update = () => setProgress({...p,errors:[...p.errors]});
      const targets = resume?.targets ?? [];
      const failures:Task[] = [];
      let next=0;
      // The server schedules individual KIPRIS calls. Bound browser work and allow in-flight saves to finish.
      async function worker() {
        while (!controller.signal.aborted && next<targets.length) {
          const item=targets[next++];
          const {retry}=item;
          const path=(item.demo ? '/admin/deliveries' : '') + '/requests/' + encodeURIComponent(item.requestId)
            + '/utilization?mode='+(item.mode ?? 'after')+'&batch=1' + (retry ? '&retry='+retry : '');
          try {
            const {outcome,changed,review:check} = await call<{outcome:NoticeOutcome;changed?:boolean;review?:boolean}>(item.bureau,path,'POST',{
              lastChecked:item.lastChecked,...(retry!=='family' && (item.demo || bureau==='샘플') && {example}),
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
        // Collect every list before writing so a newly evaluated case cannot be picked up again.
        if (!resume) {
          const seen=new Set<string>();
          for (const {retry} of groups(stats)) {
            const params = new URLSearchParams(filter);
            params.set('detail','notice-targets');
            if (retry) params.set('retry',retry);
            do {
              const page=await call<NoticePage>(bureau,'/stats/monthly?' + params);
              if (controller.signal.aborted) return;
              for (const item of page.items) {
                if (seen.has(item.requestId)) continue;
                seen.add(item.requestId);
                targets.push({...item,retry});
              }
              if (!page.cursor) break;
              params.set('cursor',page.cursor);
            } while (!controller.signal.aborted);
          }
        }
        p.total=targets.length;
        p.family=targets.some(t=>t.retry==='family');
        p.phase='running';
        update();
        await Promise.all(Array.from({length:Math.min(2,targets.length)},worker));
      } catch (error) {
        p.errors.push(problem(error));
        controller.abort();
      } finally {
        p.phase=controller.signal.aborted ? 'stopped' : 'done';
        // Keep the original mode and timestamp for each task. Never resume a partially loaded list.
        if (p.total && (failures.length || next<p.total)) {
          p.resume={targets:failures.concat(targets.slice(next)),onlyFailures:p.retrying || next===p.total};
        }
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

type BatchProps = {stats:NoticeStats; batch:ReturnType<typeof useNoticeBatch>};
function isRunning(p?:Progress) {
  return p?.phase==='running' || p?.phase==='loading';
}

function progressLabel(p:Progress) {
  if (p.phase==='loading') return '대상 확인 중';
  const action=p.retrying ? '실패 건 재조회' : '일괄 조회';
  return action + (p.phase==='running' ? ' 중' : p.phase==='done' ? ' 완료' : ' 중지');
}

export function NoticeBatchButton({stats,batch}:BatchProps) {
  if (isRunning(batch.progress)) return <button type="button" className="pp-small" disabled={batch.stopping} onClick={batch.cancel}>
    {batch.stopping ? '중지 중…' : '조회 중지'}</button>;
  const resume=batch.progress?.resume;
  const list=groups(stats);
  const count=resume?.targets.length ?? list.reduce((sum,group)=>sum+group.count,0);
  if (!count) return null;
  const title=resume ? undefined : list.map(g=>g.label+' '+g.count+'건').join(' · ');
  const label=resume?.onlyFailures ? '실패 '+count+'건만 재조회' : (resume ? '이어서 조회 ' : '일괄 조회 ')+count+'건';
  return <button type="button" className="pp-primary pp-small" onClick={()=>batch.start(stats,resume)}
    disabled={batch.busy} title={title}>{label}</button>;
}

export function NoticeBatch({stats,batch}:BatchProps) {
  const p=batch.progress;
  const running=isRunning(p);
  const showExample=batch.sample && (p?.resume ? p.resume.targets.some(t=>t.retry!=='family') : stats.targets>0 || stats.retryable>0);
  if (!showExample && !p) return null;
  return <div className="pp-notice-batch">
    {showExample && <div className="pp-stat-notice-summary">
      <label>가상 심사이력
        <select value={batch.example} disabled={batch.busy} onChange={e=>batch.setExample(e.target.value)}>
          {Object.entries(examples).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select>
      </label>
    </div>}
    {p && <div className="pp-batch-progress" role="status">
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
