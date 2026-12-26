import { useEffect, useId, useRef, useState } from 'react';
import type { NoticeCases } from '@/app/lib/portal/notice-stats';
import { call, Data, modelText, numberText, usePortal } from './common';
import { detailPages, Pager } from './pager';
import { classified, percent, unknownBasis, type Row, type Stats, type Table } from './statistics-report';
import { NoticeEvidence } from './utilization';

const grades = {full:'전부활용',partial:'일부활용',none:'미활용',unresolved:'미판정'};
type Grade = keyof typeof grades;
type Selection = {model:string; reason:Grade|'basis'; total:number};

function Cases({selection,filter,close}:{selection:Selection;filter:string;close:()=>void}) {
  const {bureau,dataPrefix,busy,run,refresh}=usePortal();
  const [page,setPage]=useState(1);
  const [checking,setChecking]=useState<string>();
  const [evidence,setEvidence]=useState<string>();
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{
    heading.current?.focus({preventScroll:true});
    heading.current?.scrollIntoView({block:'nearest'});
  },[]);
  function checkBasis(item:NoticeCases['items'][number]) {
    const {requestId,checked}=item;
    if (!requestId || !checked) return;
    run(async()=>{
      setChecking(requestId);
      try {
        const path=(item.demo ? '/admin/deliveries' : '')+'/requests/'+encodeURIComponent(requestId)+'/utilization?mode=after&basis=1';
        await call(item.demo ? bureau : item.bureau,path,'POST',{checked});
        refresh();
      } finally { setChecking(undefined); }
    },'첫 통지서의 진보성 여부를 통계에 반영했습니다. 기존 활용 등급은 유지했습니다.');
  }
  const params=new URLSearchParams(filter);
  params.set('detail','notice-cases');
  params.set('reason',selection.reason);
  params.set('page',String(page));
  if (selection.model) params.set('noticeModel',selection.model);
  const label=selection.reason==='basis' ? '전부활용 세부 구분 미확인'
    : selection.reason==='unresolved' ? '미판정 사유' : grades[selection.reason]+' 판정 근거';
  const model = selection.model || params.get('model');
  return <section className="pp-notice-cases" aria-label={label}>
    <div className="pp-head">
      <h3 ref={heading} tabIndex={-1}>{model ? modelText(model) : 'AI 전체'} · {label}</h3>
      <button type="button" className="pp-small" onClick={close}>닫기</button>
    </div>
    <Data<NoticeCases> path={dataPrefix+'/stats/monthly?'+params}>{result=><>
      {result.items.length ? <ul>{result.items.map((item,i)=><li key={i}>
        <div><b>{numberText(item.applicationNumber)}</b> <small>{item.bureau} · 의뢰 {item.requested}</small></div>
        <div><small>{item.dispatch}</small><p>{item.reason}</p>
          {selection.reason==='basis' && item.requestId && item.checked &&
            <button type="button" className="pp-small" disabled={busy} onClick={()=>checkBasis(item)}>
              {checking===item.requestId ? '확인 중…' : '진보성 확인'}
            </button>}
          {selection.reason!=='basis' && item.requestId && <button type="button" className="pp-small"
            aria-expanded={evidence===item.requestId} onClick={()=>setEvidence(evidence===item.requestId ? undefined : item.requestId ?? undefined)}>
            {evidence===item.requestId ? '인용문헌 대조 접기' : '인용문헌 대조'}
          </button>}
        </div>
        {evidence && item.requestId===evidence && <NoticeEvidence item={{...item,requestId:evidence}} />}
      </li>)}</ul> : <p>현재 조건에 해당하는 건이 없습니다.</p>}
      <Pager label={label} page={page} pages={detailPages(selection.total,result)} onChange={setPage} />
    </>}</Data>
  </section>;
}

export function NoticeTable({table,stats,filter}:{
  table:Table; stats:Stats['noticeStats']; filter:string;
}) {
  const [selection,setSelection]=useState<Selection>();
  const region=useId();
  const decided=classified(stats.total);
  function toggle(model:string,reason:Selection['reason'],total:number) {
    const expanded=selection?.model===model && selection.reason===reason;
    return {
      'aria-expanded': expanded, 'aria-controls': region,
      onClick:()=>setSelection(expanded ? undefined : {model,reason,total}),
    };
  }
  const row=(values:Row,index:number)=>{
    const item=stats.models[index];
    const model=item?.model || '';
    const counts=item ?? stats.total;
    const unknown=unknownBasis(counts);
    function link(reason:Selection['reason'],label:string) {
      const description=reason==='basis' ? '전부활용 세부 '+label : grades[reason]+' '+counts[reason]+'건';
      return <button className="pp-case-link" type="button" aria-label={values[0]+' '+description}
        {...toggle(model,reason,reason==='basis' ? unknown : counts[reason])}>{label}</button>;
    }
    return <tr key={model}>
      <th scope="row">{values[0]}</th>
      {values.slice(1).map((cell,i)=>{
        const summary=i===1;
        const grade=summary ? 'full' : i===5 ? 'partial' : i===6 ? 'none' : i===values.length-2 ? 'unresolved' : undefined;
        const [rate,count]=String(cell).split(' ');
        const text=grade==='unresolved' ? cell+'건' : rate;
        return <td key={i} data-label={summary ? '전부활용률' : table.columns[i+1]}
          className={summary ? 'pp-full-total' : cell==='—' ? 'pp-stat-none' : undefined}>
          {grade && counts[grade]>0 ? <>{link(grade,text)}<span className="pp-stat-print">{text}</span></> : text}
          {count && <small> {count}</small>}
          {summary && unknown>0 && link('basis','구분 미확인 '+unknown+'건')}
        </td>;
      })}
    </tr>;
  };
  const heading=(name:string)=><th key={name} scope="col" rowSpan={2}>{name}</th>;
  return <>
    <div className="pp-stat-metrics" role="group" aria-label="활용 판정별 점검">
      {(Object.keys(grades) as Grade[]).map(key=>{
        const value=stats.total[key];
        return <button key={key} type="button" disabled={!value} {...toggle('',key,value)}
          title={value ? grades[key]+(key==='unresolved' ? ' 사유 확인' : ' 판정 근거 확인') : undefined}>
          <span>{grades[key]}</span>
          <strong>{value.toLocaleString('ko-KR')}건</strong>
          {key!=='unresolved' && decided>0 && <small>{percent(value,decided)}</small>}
          {key==='unresolved' && value>0 && <small>사유 확인</small>}
        </button>;
      })}
    </div>
    <div id={region}>
      {selection && <Cases key={selection.model+':'+selection.reason} filter={filter}
        selection={selection} close={()=>setSelection(undefined)} />}
    </div>
    <div className="pp-table pp-notice-table" role="region" aria-label={table.name} tabIndex={0}>
      <table>
        <thead>
          <tr>{table.columns.slice(0,2).map(heading)}
            <th scope="colgroup" colSpan={4}>전부활용률</th>
            {table.columns.slice(6).map(heading)}</tr>
          <tr>{table.columns.slice(2,6).map(name=><th key={name} scope="col">{name}</th>)}</tr>
        </thead>
        <tbody>{table.rows.map((values,i) => row(values,i))}</tbody>
        {table.total && <tfoot>{row(table.total,-1)}</tfoot>}
      </table>
    </div>
  </>;
}
