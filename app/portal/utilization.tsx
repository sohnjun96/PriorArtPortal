import { useId, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { examples } from '@/app/lib/portal/assessment-sample';
import { utilizationLabels as grades, type Assessment, type AssessmentMode, type AssessmentSummary, type FamilyLink, type Grade, type ManualGrade } from '@/app/lib/portal/utilization';
import { ManualEvidence, UtilizationPanel } from './manual-utilization';
import { call, modelText, problem, timeText, useData, usePortal } from './common';

type Item = { requestId:string; bureau:string; demo?:boolean; assessments?:AssessmentSummary[]; manualGrade?:ManualGrade };
const endpoint = (item:Item) => (item.demo ? '/admin/deliveries' : '') + '/requests/' + encodeURIComponent(item.requestId) + '/utilization';
type ResponseData = { assessment:Assessment | null; stale:boolean };
const modes = {after:'의뢰 후 첫 통지', latest:'최근 통지'};
const methods = {rules:'규칙 분석', openai:'ChatGPT 분석', unavailable:'분석 보류'};

function primaryAssessment(item: Item) {
  return item.assessments?.find(a => a.mode === 'after') ?? item.assessments?.[0];
}

export function UtilizationBadge({item,number,open}:{item:Item; number:string; open:()=>void}) {
  const summary = primaryAssessment(item);
  const grade = item.manualGrade ?? (summary?.stale ? 'stale' : summary?.grade ?? 'unchecked');
  const label = grades[grade];
  return <button type="button" className="pp-util-link" aria-haspopup="dialog"
    title={item.manualGrade ? '직권 판정' : undefined}
    aria-label={number + ' 활용여부 ' + label + (item.manualGrade ? ' 직권 판정' : '') + ' 상세 보기'} onClick={open}>
    <span data-grade={grade}>{label}<span className="pp-chevron pp-chevron-right" aria-hidden="true" /></span>
  </button>;
}

function Badge({grade}:{grade:Grade}) {
  return <strong className="pp-util-grade" data-grade={grade}>{grades[grade]}</strong>;
}

function Novelty({hit,grade}:{hit:boolean | null; grade:Grade}) {
  if (grade==='pending' || grade==='awaiting' || (grade==='review' && hit===null)) return null;
  return <span className="pp-util-novelty" data-hit={hit}>
    {hit && <span className="pp-tick" aria-hidden="true" />}
    신규성 {hit === null ? '미확인' : hit ? '일치' : '일치 없음'}
  </span>;
}

type AssessedNotice = Assessment['notices'][number];

const proofLabels={application:'동일 출원',simple:'동일 패밀리',technical:'인용 구성 일치',review:'추가 검증'};
type OpenProof = (link: FamilyLink, trigger: HTMLButtonElement) => void;

export function FamilyProof({link}:{link:FamilyLink}) {
  const proof=link.evidence;
  return <>
    <span>{link.source}</span>
    {link.date && <span>공보 발행일 <time>{link.date}</time></span>}
    {link.reason && <span>{link.reason}</span>}
    {proof && <><b>거절이유</b><span>{proof.notice}</span>
      <b>인용 공보</b><span>{proof.cited}</span>
      <b>납품 공보</b><span>{proof.supplied}</span></>}
  </>;
}

function LinkEvidence({link,openProof}:{link:FamilyLink;openProof?:OpenProof}) {
  const label = proofLabels[link.basis];
  if (openProof) return <button type="button" className="pp-proof-link" data-review={link.basis==='review'}
    onClick={event => openProof(link, event.currentTarget)}>{label}<AppIcon name="arrow-right2" size={14} /></button>;
  return <details className="pp-family-proof" data-review={link.basis==='review'}>
    <summary>{label}</summary>
    {link.basis==='review' && <span>{link.models.map(modelText).join(' · ')} {link.name}</span>}
    <FamilyProof link={link} />
  </details>;
}

function MatchSummary({ findings }: {findings:(AssessedNotice['findings'][number] & {reviews:FamilyLink[]})[]}) {
  // A repeated citation or a hit from several models still counts as one document.
  const keys = new Set(findings.map(ref => ref.key || ref.name));
  const matched = new Set(findings.filter(ref => ref.matches.length).map(ref => ref.key || ref.name));
  const review = new Set(findings.filter(ref=>ref.reviews.length && !matched.has(ref.key || ref.name)).map(ref=>ref.key || ref.name));
  return <div className="pp-match-summary">
    <span>일치 {matched.size}건</span>
    <span>불일치 {keys.size - matched.size - review.size}건</span>
    {review.size>0 && <span>추가 검증 {review.size}건</span>}
  </div>;
}

function Notice({ notice, model, showMatches = false, openProof }: {
  notice: AssessedNotice; model?: string; showMatches?: boolean; openProof?: OpenProof;
}) {
  const findings = notice.findings.map(ref => ({
    ...ref, matches: ref.matches.filter(match => !model || match.model === model),
    reviews: ref.links?.filter(link=>link.basis==='review' && (!model || link.models.includes(model))) ?? [],
  }));
  return <div className="pp-util-notice">
    <small>발송번호 {notice.event.sendNumber} · {notice.source==='pdf' && '통지서 PDF · '}{methods[notice.method]}
      {notice.kind==='cited' && notice.inventiveStep!=null && (notice.inventiveStep ? ' · 진보성 통지' : ' · 진보성 미통지')}
    </small>
    {showMatches && <MatchSummary findings={findings} />}
    {findings.length > 0 && <table className="pp-util-comparison" aria-label="인용문헌 대조">
      <thead><tr>
        <th scope="col">통지서 인용문헌</th>
        <th scope="col">신규성 부정</th>
        <th scope="col">AI 납품 문헌 대조</th>
      </tr></thead>
      <tbody>{findings.map((ref,i) => <tr key={i} className="pp-util-ref">
        <th scope="row"><div>
          <b>{ref.label || '인용문헌 ' + (i+1)}</b>
          <span>{ref.name}</span>
        </div></th>
        <td>{ref.novelty == null ? '미확인' : ref.novelty ? '해당' : '비해당'}</td>
        <td><div className="pp-util-matches">
          {showMatches && (!!ref.matches.length || !ref.reviews.length) &&
            <b data-matched={ref.matches.length > 0}>{ref.matches.length ? '일치' : '불일치'}</b>}
          {ref.matches.length ? <div>{ref.matches.map(m => <div key={m.model + '/' + m.rank}>
            <strong>{modelText(m.model)} {m.rank}위{!showMatches && ' 일치'}</strong>
            {m.name !== ref.name && <span>{m.name}</span>}
            {m.link!==undefined && ref.links?.[m.link] ? <LinkEvidence link={ref.links[m.link]} openProof={openProof} />
              : ref.kind==='patent' && (!showMatches || m.name !== ref.name) && <span>문헌번호 일치</span>}
          </div>)}</div> : !showMatches && !ref.reviews.length && '일치 없음'}
          {ref.reviews.map(link=><LinkEvidence key={link.key} link={link} openProof={openProof} />)}
        </div></td>
      </tr>)}</tbody>
    </table>}
  </div>;
}

export function NoticeEvidence({ item, model, partial = false, openProof }: {
  item: Item & {manual?:number}; model?: string; partial?: boolean; openProof?: OpenProof;
}) {
  const { bureau, revision } = usePortal();
  const scope = item.demo ? bureau : item.bureau;
  const path = endpoint(item);
  const { data, error } = useData<ResponseData>(scope, item.manual && !partial ? '' : path+'?mode=after', revision);
  const selected = item.manual ? <ManualEvidence bureau={scope} path={path+'/manual'} model={model} /> : null;
  if (selected && !partial) return selected;
  const first = data?.assessment?.notices[0];
  const comparison = error ? <p role="alert">{problem(error)}</p>
    : !data ? <p role="status">인용문헌 대조 결과를 불러오는 중</p>
    : data.stale ? <p>납품본이 변경되어 기존 대조 결과를 표시할 수 없습니다.</p>
    : !first?.findings.length ? <p>첫 통지서의 인용문헌 정보가 없어 대조할 수 없습니다.</p>
    : <Notice notice={first} model={model} showMatches openProof={openProof} />;
  if (!selected) return comparison;
  return <div className="pp-usage-manual">
    <b>직권 판정에서 선택한 문헌</b>
    {selected}
    <b>첫 통지서 자동 대조</b>
    {comparison}
  </div>;
}

function Outcome({data}:{data:Assessment}) {
  const focus = data.history.find(e => e.sendNumber === data.selected[0]);
  const [first,...rest] = data.notices;
  return <div className="pp-util-outcome">
    <div className="pp-util-summary">
      <div className="pp-row">
        <Badge grade={data.grade} />
        <Novelty hit={data.novelty} grade={data.grade} />
      </div>
      {focus && <b>{focus.date} {focus.title}</b>}
      <p>{data.reason}</p>
      {data.family?.pending ? <p>패밀리 조회 미완료 · 문헌번호 기준 판정입니다.</p>
        : data.family && data.family.before!==data.grade &&
          <p>패밀리 반영 · {grades[data.family.before]} → {grades[data.grade]}</p>}
      {data.outstanding > 0 && <small>아직 납품하지 않은 모델 {data.outstanding}개는 제외했습니다.</small>}
    </div>
    {data.grade!=='awaiting' && data.models.map(m => <div key={m.model} className="pp-util-model">
      <span title={timeText(m.delivered) + ' 납품'}>{modelText(m.model)} <small>v{m.version} · {m.documents}건 제공</small></span>
      <Novelty hit={m.novelty} grade={m.grade} />
      <Badge grade={m.grade} />
    </div>)}
    {first && <Notice notice={first} />}
    {rest.map(n => <details key={n.event.sendNumber} className="pp-util-more">
      <summary>{n.event.date} 후속 통지 · {grades[n.grade]} (대표 평가 제외)</summary>
      <p>{n.reason}</p><Novelty hit={n.novelty} grade={n.grade} />
      <Notice notice={n} />
    </details>)}
    <details className="pp-util-more">
      <summary>의뢰일 {data.requested} · 심사이력 {data.history.length}건</summary>
      {data.history.map(e => <div key={e.sendNumber} className="pp-util-event" data-focus={e === focus}>
        <span>{e.date} · {e.title}{e === focus ? ' (평가 기준)' : ''}</span>
        <small>{e.sendNumber}</small>
      </div>)}
    </details>
    <small>평가 시각 {timeText(data.checked)}</small>
  </div>;
}

function AssessmentForm({bureau,path,mode,sample,change,standalone}:{
  bureau:string; path:string; mode:AssessmentMode; sample:boolean; change:(mode:AssessmentMode)=>void; standalone:boolean;
}) {
  const { refresh } = usePortal();
  const saved = useData<ResponseData>(bureau,path);
  const [response,setResponse] = useState<ResponseData>();
  const [loading,setLoading] = useState(false);
  const [error,setError] = useState('');
  const [example,setExample] = useState<string>();
  const current = response || saved.data;
  const scenario = example ?? current?.assessment?.example ?? 'sequence';
  const data = current?.assessment;
  const visible = data && (!sample || data.example === scenario);
  async function run() {
    setError('');
    setLoading(true);
    try {
      setResponse(await call<ResponseData>(bureau,path,'POST',sample ? {example:scenario} : {}));
      refresh();
    } catch (e) { setError(problem(e)); }
    finally { setLoading(false); }
  }
  const actions = <div className="pp-util-run">
    <button type="button" className="pp-primary pp-small" aria-live="polite" onClick={run} disabled={loading || (!current && !saved.error)}>
      {loading ? '분석 중…' : visible ? data.grade==='awaiting' ? '원문 다시 조회' : '다시 평가' : '자동평가 실행'}
    </button>
  </div>;
  return <div className="pp-util-body">
    <div role="group" className="pp-util-switch" aria-label="평가 기준">
      {(['after','latest'] as const).map(key => <button type="button" key={key} disabled={loading}
        aria-pressed={mode === key} onClick={() => change(key)}>{modes[key]}</button>)}
    </div>
    {sample && <label className="pp-util-sample">가상 심사이력
      <select aria-label="가상 심사이력" value={scenario} disabled={loading}
        onChange={e => {setExample(e.target.value); setError('');}}>
        {Object.entries(examples).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </label>}
    {!standalone && actions}
    {standalone && !current && !saved.error && <p role="status">판정 불러오는 중</p>}
    {standalone && current && !current.stale && !visible && !loading && !error &&
      <p role="status">이 기준으로 저장된 평가가 없습니다.</p>}
    {current?.stale && <p role="status">납품본이 변경됐습니다. 최신 문헌으로 다시 평가해 주세요.</p>}
    {(error || (!response && !!saved.error)) && <p className="pp-alert pp-hint" role="alert">
      {error || problem(saved.error)}
      {visible && <><br />{timeText(data.checked)}에 저장한 평가를 유지했습니다.</>}
    </p>}
    <div aria-live="polite">{visible && !loading && <Outcome key={data.checked} data={data} />}</div>
    {standalone && actions}
  </div>;
}

export function Utilization({item,standalone=false}:{item:Item; standalone?:boolean}) {
  const portal = usePortal();
  const [open,setOpen] = useState(false);
  const [mode,setMode] = useState<AssessmentMode>(standalone ? primaryAssessment(item)?.mode ?? 'after' : 'after');
  const id = useId();
  const bureau = item.demo ? portal.bureau : item.bureau;
  const base = endpoint(item);
  const path = base + '?mode=' + mode;
  const form = <UtilizationPanel key={bureau + base} bureau={bureau} path={base+'/manual'}>
    <AssessmentForm key={path} bureau={bureau} path={path} mode={mode} change={setMode}
      sample={!!item.demo || bureau === '샘플'} standalone={standalone} />
  </UtilizationPanel>;
  if (standalone) return <section className="pp-util pp-util-detail" aria-label="AI 활용 평가">{form}</section>;
  return <section className="pp-util" aria-label="AI 활용 평가">
    <button className="pp-util-toggle" type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
      <AppIcon name="receipt-search" size={20} />AI 활용 평가
      <span className="pp-chevron" aria-hidden="true" />
    </button>
    <div id={id} hidden={!open}>
      {open && form}
    </div>
  </section>;
}
