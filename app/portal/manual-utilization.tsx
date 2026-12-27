import { useId, useState, type ReactNode } from 'react';
import { manualReasons, utilizationLabels, type ManualDecision, type ManualGrade, type ManualReference,
  type ManualState } from '@/app/lib/portal/utilization';
import { call, modelText, problem, timeText, useData, usePortal } from './common';

type Source = { bureau:string; path:string };
type Choice = Pick<ManualDecision,'grade'|'basis'|'citationIds'>;

function Document({doc}:{doc:ManualReference}) {
  return <span className="pp-manual-doc">
    <b>{doc.documentNumber || doc.title}</b>
    {doc.documentNumber && doc.title && doc.title !== doc.documentNumber && <span>{doc.title}</span>}
    <small>{doc.sources.map(s=>modelText(s.model)+' '+s.rank+'위').join(' · ')}</small>
  </span>;
}

function Selections({data,model}:{data:ManualState;model?:string}) {
  const docs = new Map(data.documents.map(doc=>[doc.citationId,doc]));
  return <ol className="pp-manual-list">
    {data.decision?.citationIds.map((key,i)=>{
      const doc = docs.get(key);
      if (!doc) return null;
      const sources = model ? doc.sources.filter(s=>s.model===model) : doc.sources;
      if (!sources.length) return null;
      return <li key={key}>
        <span className="pp-manual-order">{i===0 ? '1 · 주인용발명' : i+1}</span>
        <Document doc={{...doc,sources}} />
      </li>;
    })}
  </ol>;
}

export function ManualEvidence({bureau,path,model}:Source & {model?:string}) {
  const {revision} = usePortal();
  const {data,error} = useData<ManualState>(bureau,path,revision);
  if (error) return <p role="alert">{problem(error)}</p>;
  if (!data) return <p role="status">인용발명 불러오는 중</p>;
  if (data.decision?.grade!=='partial') return <p>직권 판정이 변경되었습니다. 통계를 새로고침해 주세요.</p>;
  return <Selections data={data} model={model} />;
}

function Editor({data,busy,cancel,save}:{
  data:ManualState; busy:boolean; cancel:()=>void; save:(choice:Choice)=>void;
}) {
  const group=useId();
  const [grade,setGrade] = useState<ManualGrade|undefined>(data.decision?.grade);
  const [basis,setBasis] = useState<Choice['basis']>(data.decision?.basis ?? null);
  const [selected,setSelected] = useState(data.decision?.citationIds ?? []);
  const ready = grade==='none' || grade==='full' && basis || grade==='partial' && selected.length;
  function toggle(key:string, checked:boolean) {
    setSelected(previous=>checked ? [...previous,key] : previous.filter(id=>id!==key));
  }
  return <form className="pp-manual-editor" onSubmit={event=>{
    event.preventDefault();
    if (grade && ready && !busy) save({grade,basis:grade==='full' ? basis : null,citationIds:grade==='partial' ? selected : []});
  }}>
    <strong>직권 판정</strong>
    <div role="group" aria-label="직권 활용여부" className="pp-manual-grades">
      {(['full','partial','none'] as const).map(key=>
        <button key={key} type="button" disabled={busy} aria-pressed={key===grade}
          onClick={()=>setGrade(key)}>{utilizationLabels[key]}</button>)}
    </div>
    {grade==='full' && <fieldset disabled={busy}>
      <legend>전부활용 사유</legend>
      {(Object.keys(manualReasons) as (keyof typeof manualReasons)[]).map(key=>
        <label className="pp-manual-option" key={key}>
          <input name={group} type="radio" value={key} checked={basis===key} onChange={()=>setBasis(key)} />
          {manualReasons[key]}
        </label>)}
      <p>모든 납품 모델에 전부활용으로 적용합니다.</p>
    </fieldset>}
    {grade==='partial' && <fieldset disabled={busy}>
      <legend>AI 선행기술 목록 <span>{selected.length}건 선택</span></legend>
      <p>{data.documents.length ? '통지서에 인용된 문헌을 선택하세요. 첫 번째 문헌이 주인용발명입니다.' : '이 의뢰에 납품된 문헌이 없습니다.'}</p>
      <div className="pp-manual-choices">
        {data.documents.map(doc=>{
          const key=doc.citationId;
          const index=selected.indexOf(key);
          return <label key={key} className="pp-manual-option">
            <input type="checkbox" checked={index!==-1} onChange={event=>toggle(key,event.target.checked)} />
            <Document doc={doc} />
            {index>=0 && <span className="pp-manual-order">{index===0 ? '1 · 주인용' : index+1}</span>}
          </label>;
        })}
      </div>
    </fieldset>}
    {grade==='none' && <p>모든 납품 모델에 미활용으로 적용합니다.</p>}
    {!data.started && <p className="pp-manual-info">의뢰 후 발송 이력이 확인되면 착수 통계에 반영됩니다.</p>}
    <div className="pp-row pp-manual-actions">
      <button className="pp-small" type="button" disabled={busy} onClick={cancel}>취소</button>
      <button className="pp-small pp-primary" disabled={busy || !ready}>{busy ? '저장 중…' : '직권 판정 저장'}</button>
    </div>
  </form>;
}

export function UtilizationPanel({bureau,path,children}:Source & {children:ReactNode}) {
  const {refresh,revision} = usePortal();
  const [retry,reload] = useState(0);
  const {data:latest,previous,error} = useData<ManualState>(bureau,path,revision+retry);
  // Keep the open history and automatic result in place while refreshing the badge.
  const data = latest ?? previous;
  const [editing,edit] = useState<ManualState>();
  const [busy,setBusy] = useState(false);
  const [failure,fail] = useState('');
  const current = editing ?? data;
  async function save(choice:Choice|null) {
    if (!current || busy) return;
    const {deliveryRevision,revision} = current;
    setBusy(true);
    fail('');
    try {
      await call(bureau,path,choice ? 'PUT' : 'DELETE',{deliveryRevision,revision,...choice});
      edit(undefined);
      refresh();
    } catch (e) { fail(problem(e)); }
    finally { setBusy(false); }
  }
  const decision = data?.decision;
  return <>
    {(error || failure) && <div className="pp-manual pp-alert" role="alert">
      {failure || problem(error)} <button type="button" className="pp-small" onClick={()=>{
        edit(undefined); fail(''); reload(n=>n+1);
      }}>다시 불러오기</button>
    </div>}
    {editing ? <div className="pp-manual">
      <Editor data={editing} busy={busy} save={save} cancel={()=>{edit(undefined); fail('');}} />
    </div> : !data ? !error && <p role="status" className="pp-manual">판정 불러오는 중</p>
    : <>
      <div className="pp-manual" data-saved={!!decision}>
        <div className="pp-manual-head">
          <strong>{decision ? '직권 판정' : '심사이력 자동평가'}</strong>
          {decision && <span className="pp-util-grade" data-grade={decision.grade}>{utilizationLabels[decision.grade]}</span>}
          <button type="button" className="pp-small" disabled={busy || !latest} onClick={()=>{edit(data); fail('');}}>
            {decision ? '판정 수정' : '직권 판정'}
          </button>
        </div>
        {decision && <>
          {decision.basis && <p>{manualReasons[decision.basis]}</p>}
          {decision.grade==='partial' && <Selections data={data} />}
          <div className="pp-manual-models">{decision.models.map(m=>
            <span key={m.model}>{modelText(m.model)} <b>{utilizationLabels[m.grade]}</b></span>)}</div>
          {!data.started && <p className="pp-manual-info">의뢰 후 발송 이력이 없어 착수 통계에서 제외됩니다.</p>}
          <div className="pp-manual-head">
            <small>{data.updated && timeText(data.updated)}</small>
            <button type="button" className="pp-text" disabled={busy || !latest} onClick={()=>{
              if (confirm('직권 판정을 해제하고 기존 자동평가 결과를 적용할까요?')) save(null);
            }}>직권 판정 해제</button>
          </div>
        </>}
      </div>
      {decision ? <details className="pp-manual-history">
        <summary>자동평가·심사이력 보기</summary>
        <p>심사이력을 다시 조회해도 직권 판정이 유지됩니다.</p>
        {children}
      </details> : children}
    </>}
  </>;
}
