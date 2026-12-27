import { Fragment, useEffect, useId, useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import type { NoticeCases, NoticeReason } from '@/app/lib/portal/notice-stats';
import { call, modelText, numberText, problem, useData, usePortal } from './common';
import { detailPages, Pager } from './pager';
import { classified, countText, noticeLabels, percent, rateParts, unknownBasis, type Row, type Stats, type Table } from './statistics-report';
import { NoticeEvidence } from './utilization';

const grades = ['full','partial','none','unresolved'] as const;
type Grade = typeof grades[number];
type Selection = {model:string; reason:Grade|'basis'; total:number};

function UsageCaseTable({ items, model, expanded, toggle }: {
  items: NoticeCases['items']; model?: string; expanded?: string; toggle: (id: string) => void;
}) {
  return <table aria-label="의뢰별 활용 판정">
    <thead><tr>
      {['출원번호', '의뢰일', '판정 유형', '발송일 · 문서명'].map(label => <th key={label} scope="col">{label}</th>)}
    </tr></thead>
    <tbody>{items.map((item, i) => {
      const partial = item.category === 'partial';
      const id = partial || item.category === 'fullMatch' ? item.requestId : null;
      const open = !!id && expanded === id;
      return <Fragment key={id ?? i}>
        <tr>
          <th scope="row">{numberText(item.applicationNumber)}</th>
          <td>{item.requested}</td>
          <td>{noticeLabels[item.category]}</td>
          <td><div className="pp-usage-dispatch">
            {item.dispatch || '—'}
            {id && <button type="button" aria-expanded={open} onClick={() => toggle(id)}>
              인용문헌 대조<AppIcon name="arrow-down2" size={14} />
            </button>}
          </div></td>
        </tr>
        {open && <tr><td colSpan={4} className="pp-usage-evidence">
          <NoticeEvidence item={{ requestId: id, bureau: item.bureau, demo: item.demo, manual: partial ? item.manual : undefined }}
            partial={partial} model={model} />
        </td></tr>}
      </Fragment>;
    })}</tbody>
  </table>;
}

function Cases({selection,filter,close}:{selection:Selection;filter:string;close:()=>void}) {
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{
    heading.current?.focus({preventScroll:true});
    heading.current?.scrollIntoView({block:'nearest'});
  },[]);
  const label=selection.reason==='basis' ? '전부활용 세부 구분 미확인'
    : selection.reason==='unresolved' ? '미판정 사유' : noticeLabels[selection.reason]+' 판정 근거';
  const model = selection.model || new URLSearchParams(filter).get('model');
  return <section className="pp-notice-cases" aria-label={label}>
    <div className="pp-head">
      <h3 ref={heading} tabIndex={-1}>{model ? modelText(model) : 'AI 전체'} · {label}</h3>
      <button type="button" className="pp-small" onClick={close}>닫기</button>
    </div>
    <NoticeCaseList {...selection} filter={filter} inspect />
  </section>;
}

export function NoticeCaseList({reason,model,total,filter,inspect=false}:{
  reason:NoticeReason; model?:string; total:number; filter:string; inspect?:boolean;
}) {
  const {bureau,busy,run,refresh,revision}=usePortal();
  const [page,setPage]=useState(1);
  const [retry,setRetry]=useState(0);
  const [checking,setChecking]=useState<string>();
  const [evidence,setEvidence]=useState<string>();
  const toggleEvidence=(id:string)=>setEvidence(current=>current===id ? undefined : id);
  const list=useRef<HTMLDivElement>(null);
  const manual=inspect && reason==='basis';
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
  params.set('reason',reason);
  params.set('page',String(page));
  if (model) params.set('noticeModel',model);
  const {data:result,error}=useData<NoticeCases>(bureau,'/stats/monthly?'+params,revision+retry);
  function changePage(next:number) {
    setEvidence(undefined);
    setPage(next);
    list.current?.focus({preventScroll:true});
    if (inspect) list.current?.scrollIntoView({block:'start'});
    else list.current?.scrollTo(0,0);
  }
  function inspectionRow(item: NoticeCases['items'][number], index: number) {
    const { requestId } = item;
    const selectedCitations = item.category === 'partial' ? item.manual : undefined;
    const open = !!requestId && requestId === evidence;
    return <li key={index}>
      <div>
        <b>{numberText(item.applicationNumber)}</b>
        <small>{item.bureau} · 의뢰 {item.requested}</small>
      </div>
      <div>
        <small>{item.dispatch}</small><p>{item.reason}</p>
        {manual && requestId && item.checked &&
          <button type="button" className="pp-small" disabled={busy} onClick={()=>checkBasis(item)}>
            {checking===requestId ? '확인 중…' : '진보성 확인'}
          </button>}
        {!manual && requestId && <button type="button" className="pp-small"
          aria-expanded={open} onClick={()=>toggleEvidence(requestId)}>
          {selectedCitations ? (open ? '인용발명 접기' : '인용발명 보기')
            : (open ? '인용문헌 대조 접기' : '인용문헌 대조')}
        </button>}
      </div>
      {open && <NoticeEvidence item={{...item, requestId, manual: selectedCitations}} />}
    </li>;
  }
  return <div ref={list} className={inspect ? undefined : 'pp-stat-results pp-usage-list'}
    tabIndex={inspect ? -1 : 0} role="region" aria-label={noticeLabels[reason]+' 의뢰 목록'}>
    {error ? <div role="alert" className="pp-hint pp-alert">{problem(error)}
      <button type="button" onClick={()=>setRetry(retry+1)}>다시 시도</button>
    </div> : !result ? <div className="pp-wait" role="status">불러오는 중</div> : <>
      {!result.items.length ? <p>현재 조건에 해당하는 건이 없습니다.</p>
        : !inspect ? <UsageCaseTable items={result.items} model={model || params.get('model') || undefined}
            expanded={evidence} toggle={toggleEvidence} />
        : <ul>{result.items.map(inspectionRow)}</ul>}
      <Pager label={noticeLabels[reason]} page={page} pages={detailPages(total,result)} onChange={changePage} />
    </>}
  </div>;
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
      const description=reason==='basis' ? '전부활용 세부 '+label : noticeLabels[reason]+' '+counts[reason]+'건';
      return <button className="pp-case-link" type="button" aria-label={values[0]+' '+description}
        {...toggle(model,reason,reason==='basis' ? unknown : counts[reason])}>{label}</button>;
    }
    return <tr key={model}>
      <th scope="row">{values[0]}</th>
      {values.slice(1).map((cell,i)=>{
        const summary=i===1;
        const grade=summary ? 'full' : i===5 ? 'partial' : i===6 ? 'none' : i===values.length-2 ? 'unresolved' : undefined;
        const parts=rateParts(cell);
        const text=grade==='unresolved' ? cell+'건' : parts?.value ?? String(cell);
        return <td key={i} data-label={summary ? '전부활용률' : table.columns[i+1]}
          className={summary ? 'pp-full-total' : cell==='—' ? 'pp-stat-none' : undefined}>
          {grade && counts[grade]>0 ? <>{link(grade,text)}<span className="pp-stat-print">{text}</span></> : text}
          {parts && <small> ({parts.sample})</small>}
          {summary && unknown>0 && link('basis','구분 미확인 '+unknown+'건')}
        </td>;
      })}
    </tr>;
  };
  const heading=(name:string)=><th key={name} scope="col" rowSpan={2}>{name}</th>;
  return <>
    <div className="pp-stat-metrics" role="group" aria-label="활용 판정별 점검">
      {grades.map(key=>{
        const value=stats.total[key];
        return <button key={key} type="button" disabled={!value} {...toggle('',key,value)}
          title={value ? noticeLabels[key]+(key==='unresolved' ? ' 사유 확인' : ' 판정 근거 확인') : undefined}>
          <span>{noticeLabels[key]}</span>
          {key==='unresolved' ? <strong>{countText(value)}</strong> : <>
            <strong>{percent(value,decided)}</strong>
            {decided>0 && <small>({countText(value)})</small>}
          </>}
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
