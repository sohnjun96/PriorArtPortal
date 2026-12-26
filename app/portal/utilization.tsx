import { useId, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { examples } from '@/app/lib/portal/assessment-sample';
import type { Assessment, AssessmentMode, AssessmentSummary, Grade } from '@/app/lib/portal/utilization';
import { call, modelText, problem, timeText, useData, usePortal } from './common';

type Item = { requestId:string; bureau:string; demo?:boolean };
type ResponseData = { assessment:Assessment | null; stale:boolean };
const grades = {full:'전부활용', partial:'일부활용', none:'미활용', review:'확인 필요', pending:'발송 대기', awaiting:'원문 대기'};
const modes = {after:'의뢰 후 첫 통지', latest:'최근 통지'};
const methods = {rules:'규칙 분석', openai:'ChatGPT 분석', unavailable:'분석 보류'};

export function UtilizationSummary({items}:{items?:AssessmentSummary[]}) {
  if (!items?.length) return null;
  return <div className="pp-util-list" aria-label="AI 활용 자동평가">
    {items.map(item => <span key={item.mode}>{modes[item.mode]} <Badge grade={item.grade} stale={item.stale} />
      {!item.stale && item.novelty && ' · 신규성 일치'}
      {item.reason && <span className="pp-util-reason">{item.reason}</span>}
    </span>)}
  </div>;
}

function Badge({grade,stale}:{grade:Grade; stale?:boolean}) {
  return <strong className="pp-util-grade" data-grade={stale ? 'review' : grade}>
    {stale ? '재평가 필요' : grades[grade]}
  </strong>;
}

function Novelty({hit,grade}:{hit:boolean | null; grade:Grade}) {
  if (grade==='pending' || grade==='awaiting' || (grade==='review' && hit===null)) return null;
  return <span className="pp-util-novelty" data-hit={hit}>
    {hit && <span className="pp-tick" aria-hidden="true" />}
    신규성 {hit === null ? '확인 필요' : hit ? '일치' : '일치 없음'}
  </span>;
}

function Notice({notice}:{notice:Assessment['notices'][number]}) {
  return <div className="pp-util-notice">
    <small>발송번호 {notice.event.sendNumber} · {notice.source==='pdf' && '통지서 PDF · '}{methods[notice.method]}
      {notice.kind==='cited' && notice.inventiveStep!=null && (notice.inventiveStep ? ' · 진보성 통지' : ' · 진보성 미통지')}
    </small>
    {notice.findings.map((ref,i) => <div key={i} className="pp-util-ref">
      <div>
        <b>{ref.label || '인용문헌 ' + (i+1)}</b>
        {ref.novelty === true && <span>제29조 제1항</span>}
        {ref.novelty === null && <span>신규성 확인 필요</span>}
      </div>
      <div>{ref.name}</div>
      {ref.matches.length ? ref.matches.map(m => <strong key={m.model + '/' + m.rank}>
        {modelText(m.model)} {m.rank}위 일치{m.name !== ref.name && ' · ' + m.name}
      </strong>) : <small>AI 제공 목록에 없음</small>}
      <details>
        <summary>통지서 근거</summary>
        <blockquote>{ref.evidence}{ref.noveltyEvidence && <><br />{ref.noveltyEvidence}</>}</blockquote>
      </details>
    </div>)}
  </div>;
}

export function NoticeEvidence({ item }: { item: Item }) {
  const { bureau, revision } = usePortal();
  const path = (item.demo ? '/admin/deliveries' : '') + '/requests/' + encodeURIComponent(item.requestId) + '/utilization?mode=after';
  const { data, error } = useData<ResponseData>(item.demo ? bureau : item.bureau, path, revision);
  if (error) return <p role="alert">{problem(error)}</p>;
  if (!data) return <p role="status">판정 근거 불러오는 중</p>;
  const first = data.assessment?.notices[0];
  if (!first || data.stale) return <p>판정 자료가 변경되었습니다. 통계를 새로고침해 주세요.</p>;
  return <Notice notice={first} />;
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
    <small>평가 시각 {timeText(data.checked)} · 신규성은 제29조 제1항 기준</small>
  </div>;
}

function AssessmentForm({bureau,path,mode,sample,change}:{
  bureau:string; path:string; mode:AssessmentMode; sample:boolean; change:(mode:AssessmentMode)=>void;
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
    <div className="pp-util-run">
      {!sample && <small>필요 시 통지서의 거절이유·조문·첨부 목록을 OpenAI로 전송합니다.</small>}
      <button type="button" className="pp-primary pp-small" aria-live="polite" onClick={run} disabled={loading || (!current && !saved.error)}>
        {loading ? '분석 중…' : visible ? data.grade==='awaiting' ? '원문 다시 조회' : '다시 평가' : '자동평가 실행'}
      </button>
    </div>
    {current?.stale && <p role="status">납품본이 변경됐습니다. 최신 문헌으로 다시 평가해 주세요.</p>}
    {(error || (!response && !!saved.error)) && <p className="pp-alert pp-hint" role="alert">
      {error || problem(saved.error)}
      {visible && <><br />{timeText(data.checked)}에 저장한 평가를 유지했습니다.</>}
    </p>}
    <div aria-live="polite">{visible && !loading && <Outcome key={data.checked} data={data} />}</div>
  </div>;
}

export function Utilization({item}:{item:Item}) {
  const portal = usePortal();
  const [open,setOpen] = useState(false);
  const [mode,setMode] = useState<AssessmentMode>('after');
  const id = useId();
  const bureau = item.demo ? portal.bureau : item.bureau;
  const path = (item.demo ? '/admin/deliveries' : '') + '/requests/' + item.requestId + '/utilization?mode=' + mode;
  return <section className="pp-util" aria-label="AI 활용 자동평가">
    <button className="pp-util-toggle" type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
      <AppIcon name="receipt-search" size={20} />AI 활용 자동평가
      <span className="pp-chevron" aria-hidden="true" />
    </button>
    <div id={id} hidden={!open}>
      {open && <AssessmentForm key={bureau + path} bureau={bureau} path={path} mode={mode} change={setMode}
        sample={!!item.demo || bureau === '샘플'} />}
    </div>
  </section>;
}
