import { useEffect, useId, useRef, useState } from 'react';
import type { NoticeCases, NoticeCounts } from '@/app/lib/portal/notice-stats';
import { call, Data, modelText, numberText, usePortal } from './common';
import { percent, unknownBasis, type Row, type Stats, type Table } from './statistics-report';

type Selection = {model:string; reason:'unresolved'|'basis'};

function Cases({selection,filter,close}:{selection:Selection;filter:string;close:()=>void}) {
  const {bureau,dataPrefix,busy,run,refresh}=usePortal();
  const [page,setPage]=useState(1);
  const [checking,setChecking]=useState<string>();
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
  const label=selection.reason==='basis' ? '전부활용 세부 구분 미확인' : '미판정 사유';
  return <section className="pp-notice-cases" aria-label={label}>
    <div className="pp-head">
      <h3>{selection.model ? modelText(selection.model) : 'AI 전체'} · {label}</h3>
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
        </div>
      </li>)}</ul> : <p>현재 조건에 해당하는 건이 없습니다.</p>}
      {(page>1 || result.hasMore) && <div className="pp-row pp-pager">
        <button type="button" disabled={page===1} onClick={()=>setPage(page-1)}>이전</button>
        {page}
        <button type="button" disabled={!result.hasMore} onClick={()=>setPage(page+1)}>다음</button>
      </div>}
    </>}</Data>
  </section>;
}

const outcomes = [
  ['full', '전부활용'], ['partial', '일부활용'], ['none', '미활용'], ['unresolved', '미판정'],
] as const;

function Distribution({ item }: { item: NoticeCounts }) {
  const stack = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState<string[]>([]);
  const segments = outcomes.map(([key, label]) => ({
    key, label, value: item[key], rate: percent(item[key], item.started),
    count: item[key].toLocaleString('ko-KR') + '건',
  }));
  const visible = segments.filter(s => s.value > 0);
  const below = visible.filter(s => narrow.includes(s.key));

  // Measure the labels at their actual font size. Keep narrow segments proportional.
  useEffect(() => {
    if (!stack.current) return;
    const slices = Array.from(stack.current.children);
    const observer = new ResizeObserver(() => {
      const keys = slices.flatMap(slice => {
        const label = slice.firstElementChild;
        return label && label.scrollWidth > slice.clientWidth ? [slice.getAttribute('data-outcome')!] : [];
      });
      setNarrow(previous => previous.join() === keys.join() ? previous : keys);
    });
    for (const slice of slices) {
      observer.observe(slice);
      if (slice.firstElementChild) observer.observe(slice.firstElementChild);
    }
    return () => observer.disconnect();
  }, [item]);

  const description = item.started
    ? segments.map(s => s.label + ' ' + s.rate + ' ' + s.count).join(', ')
    : '착수 0건';
  return <div role="img" aria-label={description}>
    <div className="pp-notice-stack" ref={stack}>
      {visible.map(({ key, label, value, rate, count }) =>
        <span key={key} data-outcome={key} style={{ flexGrow: value }} title={label + ' ' + rate + ' ' + count}>
          <span className="pp-notice-value" data-narrow={narrow.includes(key)}>
            <span>{label}</span><strong>{rate}</strong><span>{count}</span>
          </span>
        </span>)}
    </div>
    {below.length > 0 && <div className="pp-notice-overflow">
      {below.map(({ key, label, rate, count }) =>
        <span key={key} data-outcome={key}>{label} <strong>{rate}</strong> {count}</span>)}
    </div>}
  </div>;
}

export function NoticeTable({table,stats,filter,details}:{
  table:Table; stats:Stats['noticeStats']; filter:string; details:boolean;
}) {
  const [selection,setSelection]=useState<Selection>();
  const region=useId();
  const row=(values:Row,index:number,compact:boolean)=>{
    const item=stats.models[index];
    const model=item?.model || '';
    const counts=item ?? stats.total;
    const unknown=unknownBasis(counts);
    function link(reason:Selection['reason'],label:string) {
      const expanded=selection?.model===model && selection.reason===reason;
      const description=reason==='basis' ? '전부활용 세부 '+label : '미판정 사유 ' + counts.unresolved + '건';
      return <button className="pp-case-link" type="button" aria-label={values[0]+' '+description}
        aria-expanded={expanded} aria-controls={region}
        onClick={()=>setSelection(expanded ? undefined : {model,reason})}>{label}</button>;
    }
    if (compact) return <tr key={model}>
      <th scope="row">{values[0]}</th>
      <td data-label="착수">{counts.started.toLocaleString('ko-KR')}건</td>
      <td>
        <Distribution item={counts} />
        {(unknown > 0 || counts.unresolved > 0) && <div className="pp-notice-links">
          {unknown > 0 && link('basis', '구분 미확인 ' + unknown + '건')}
          {counts.unresolved > 0 && link('unresolved', '미판정 사유')}
        </div>}
      </td>
    </tr>;
    return <tr key={model}>
      <th scope="row">{values[0]}</th>
      {values.slice(1).map((cell,i)=>{
        const summary=i===1;
        const last=i===values.length-2;
        const [rate,count]=String(cell).split(' ');
        return <td key={i} data-label={summary ? '전부활용률' : table.columns[i+1]}
          className={summary ? 'pp-full-total' : cell==='—' ? 'pp-stat-none' : undefined}>
          {last && Number(cell)>0 ? <>{link('unresolved',cell+'건')}<span className="pp-stat-print">{cell}건</span></>
            : <>{rate}{count && <small> {count}</small>}</>}
          {summary && unknown>0 && link('basis','구분 미확인 '+unknown+'건')}
        </td>;
      })}
    </tr>;
  };
  const heading=(name:string)=><th key={name} scope="col" rowSpan={2}>{name}</th>;
  return <>
    {!details && <div className="pp-table pp-notice-overview" role="region" aria-label={table.name} tabIndex={0}>
      <table>
        <thead><tr>
          <th scope="col">AI 모델</th><th scope="col">착수 건수</th>
          <th scope="col">
            <div className="pp-notice-heading">
              <span>활용 분포</span>
              <div className="pp-notice-legend" aria-hidden="true">
                {outcomes.map(([key,label]) => <span key={key} data-outcome={key}>{label}</span>)}
              </div>
            </div>
          </th>
        </tr></thead>
        <tbody>{table.rows.map((values,i) => row(values,i,true))}</tbody>
        {table.total && <tfoot>{row(table.total,-1,true)}</tfoot>}
      </table>
    </div>}
    <div className={'pp-table pp-notice-table' + (details ? '' : ' pp-notice-print')} role="region" aria-label={table.name} tabIndex={0}>
      <table>
        <thead>
          <tr>{table.columns.slice(0,2).map(heading)}
            <th scope="colgroup" colSpan={4}>전부활용률</th>
            {table.columns.slice(6).map(heading)}</tr>
          <tr>{table.columns.slice(2,6).map(name=><th key={name} scope="col">{name}</th>)}</tr>
        </thead>
        <tbody>{table.rows.map((values,i) => row(values,i,false))}</tbody>
        {table.total && <tfoot>{row(table.total,-1,false)}</tfoot>}
      </table>
    </div>
    <div id={region}>
      {selection && <Cases key={selection.model+':'+selection.reason} filter={filter}
        selection={selection} close={()=>setSelection(undefined)} />}
    </div>
  </>;
}
