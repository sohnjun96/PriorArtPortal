import { useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { activePrompt, koreaDate, promptConflict, type ModelPrompt } from '@/app/lib/portal/prompts';
import type { Policy } from '@/app/lib/portal/store';
import { AdminDialog } from './admin-dialog';
import { Examiners } from './admin-examiners';
import { call, Heading, modelText, problem, useData, usePortal } from './common';
import { OperationsSummary } from './statistics';
import type { Go, Organization } from './types';

const sections = [
  { id: 'examiners', label: '심사관 관리', icon: 'users' },
  { id: 'models', label: 'AI 종류', icon: 'cpu' },
  { id: 'limits', label: '운영 기준', icon: 'clipboard-list' },
] as const;
type Section = typeof sections[number]['id'];
type PolicyProps = { policy: Policy; save: (next: Policy) => Promise<unknown>; target: string };
type Model = { name: string; active: boolean };

function historyFor(policy: Policy, model?: string) {
  return (policy.prompts ?? []).filter(p => p.model === model).sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate));
}

function PromptSummary({ entries, model }: { entries: ModelPrompt[]; model: Model }) {
  const today = koreaDate();
  const current = activePrompt(entries, model.name, today);
  const upcoming = entries.filter(p => p.effectiveDate > today).at(-1);
  if (!entries.length) return <small className="pp-prompt-summary">프롬프트 미등록</small>;
  return <span className="pp-prompt-summary">
    {current && <>
      <b>{current.modelVersion} · {current.version}</b>
      <small>적용일 {current.effectiveDate}</small>
      {current.description && <span>{current.description}</span>}
    </>}
    {upcoming && <small>예정 · {upcoming.modelVersion} · {upcoming.version} · {upcoming.effectiveDate}</small>}
  </span>;
}

function ModelEditor({ policy, save, target, original, close }: PolicyProps & {
  original?: Model; close: () => void;
}) {
  const { busy } = usePortal();
  const initial = original ? modelText(original.name) : '';
  const [text, setText] = useState(initial);
  const [active, setActive] = useState(original?.active ?? true);
  const [history] = useState(() => historyFor(policy, original?.name));
  const [rows, setRows] = useState(() => history.map(item => ({ key: item.version, item })));
  const prompts = rows.map(row => row.item);
  const changed = text.trim() !== initial || active !== (original?.active ?? true) || JSON.stringify(prompts) !== JSON.stringify(history);
  // The default labels are capitalized for display. A status change must keep the API model value.
  const name = original && text.trim() === initial ? original.name : text.trim();
  const inactive = policy.inactiveModels ?? [];
  const last = original?.active && policy.models.length === 1;
  const duplicate = [...policy.models, ...inactive].some(m => m !== original?.name && m.toLowerCase() === name.toLowerCase());
  const invalid = name && !/^[\p{L}\p{N}][\p{L}\p{N}_. -]{0,39}$/u.test(name);
  const error = duplicate ? '이미 등록된 AI 이름입니다.'
    : invalid ? '이름은 문자나 숫자로 시작하고 공백, 점, 밑줄, 하이픈만 함께 쓸 수 있습니다.'
    : last && !active ? '활성 AI가 한 개 이상 필요합니다.'
    : !original?.active && active && policy.models.length >= 8 ? 'AI는 최대 8개까지 활성화할 수 있습니다.' : promptConflict(prompts);

  function addPrompt() {
    const today = koreaDate();
    const effectiveDate = prompts.some(p => p.effectiveDate === today) ? '' : today;
    const item = { model: original?.name ?? '', modelVersion: prompts[0]?.modelVersion ?? '', version: '', description: '', effectiveDate };
    setRows([{ key: crypto.randomUUID(), item }, ...rows]);
  }
  function changePrompt(index: number, changes: Partial<ModelPrompt>) {
    setRows(rows.map((row, i) => i === index ? { ...row, item: { ...row.item, ...changes } } : row));
  }

  function update(remove: boolean) {
    const list = (items: string[], enabled: boolean) => {
      const next = items.filter(item => item !== original?.name);
      if (!remove && enabled === active) {
        const position = original ? items.indexOf(original.name) : -1;
        next.splice(position === -1 ? next.length : position, 0, name);
      }
      return next;
    };
    const remaining = (policy.prompts ?? []).filter(p => p.model !== original?.name);
    return save({ ...policy, models: list(policy.models, true), inactiveModels: list(inactive, false),
      prompts: remove ? remaining : [...remaining, ...prompts.map(p => ({ ...p, model: name }))] });
  }
  return <AdminDialog wide title={target + ' · ' + (original ? initial + ' 수정' : 'AI 종류 추가')} close={close} changed={changed}
    action={{
      label: original ? '변경 저장' : 'AI 종류 추가', disabled: !changed || !name || !!error,
      submit: () => update(false), success: target + ' AI 종류를 저장했습니다.',
    }}
    secondary={original && !last ? {
      label: 'AI 종류 삭제', danger: true, submit: () => update(true), success: 'AI 종류를 삭제했습니다.',
      confirm: target + ' · ' + initial + '\n목록에서 삭제할까요? 기존 의뢰와 보고서, 평가는 유지됩니다.',
    } : undefined}>
    <div className="pp-model-fields">
      <label>AI 종류 이름
        <input required data-initial="" maxLength={40} autoComplete="off" value={text} disabled={busy}
          placeholder="예) Gemini" onChange={e => setText(e.target.value)} />
      </label>
      <label>활성 상태
        <select value={active ? 'active' : 'inactive'} disabled={busy} onChange={e => setActive(e.target.value === 'active')}>
          <option value="active">활성</option><option value="inactive">비활성</option>
        </select>
      </label>
    </div>
    <div className="pp-prompt-header">
      <h3>프롬프트 버전 <small>{rows.length}개</small></h3>
      <button type="button" className="pp-small" disabled={busy} onClick={addPrompt}>
        <AppIcon name="plus" size={17} />버전 추가
      </button>
    </div>
    {rows.map(({ key, item }, index) => <div className="pp-prompt-row" role="group" aria-label={'프롬프트 ' + (index + 1)} key={key}>
      <label>모델 버전
        <input required maxLength={120} disabled={busy} value={item.modelVersion} placeholder="예) GPT-5.2"
          onChange={e => changePrompt(index, { modelVersion: e.target.value })} />
      </label>
      <label>프롬프트 버전
        <input required maxLength={80} disabled={busy} value={item.version} placeholder="예) v1.0"
          onChange={e => changePrompt(index, { version: e.target.value })} />
      </label>
      <label>적용일
        <input type="date" required disabled={busy} value={item.effectiveDate}
          onChange={e => changePrompt(index, { effectiveDate: e.target.value })} />
      </label>
      <label>설명
        <textarea rows={2} maxLength={1000} disabled={busy} value={item.description}
          onChange={e => changePrompt(index, { description: e.target.value })} />
      </label>
      <button type="button" className="pp-small pp-danger" disabled={busy} aria-label={(item.version || '새 버전') + ' 삭제'}
        onClick={() => {
          if (history.some(p => p.version === key) && !confirm(key + ' 버전을 목록에서 삭제할까요?')) return;
          setRows(rows.filter(row => row.key !== key));
        }}>삭제</button>
    </div>)}
    {error ? <p role="alert" className="pp-admin-warning">{error}</p>
      : original && initial !== text.trim() && active ? <p>새 의뢰부터 작업과 API의 모델 이름이 변경됩니다.</p>
      : !active && <p>새 의뢰에서 제외되며 기존 작업과 보고서는 유지됩니다.</p>}
  </AdminDialog>;
}

function Models(props: PolicyProps) {
  const { policy, target } = props;
  const { busy } = usePortal();
  const [editing, edit] = useState<Model | 'new'>();
  const entries = [
    ...policy.models.map(name => ({ name, active: true })),
    ...(policy.inactiveModels ?? []).map(name => ({ name, active: false })),
  ];
  return <section className="pp-admin-catalog">
    <header className="pp-head">
      <h2>{target} AI 종류 <small>활성 {policy.models.length} / 전체 {entries.length}개</small></h2>
      <button className="pp-primary" disabled={busy} aria-haspopup="dialog" onClick={() => edit('new')}>
        <AppIcon name="plus" size={19} />AI 종류 추가
      </button>
    </header>
    <div className="pp-admin-models">
      {entries.map(item => {
        const prompts = historyFor(policy, item.name);
        return <button className="pp-admin-model" key={item.name} disabled={busy}
          data-active={item.active} aria-haspopup="dialog" onClick={() => edit(item)}>
          <span><strong>{modelText(item.name)}</strong>
            <span className="pp-admin-badge" data-role={item.active ? 'active' : 'inactive'}>{item.active ? '활성' : '비활성'}</span>
          </span>
          <PromptSummary model={item} entries={prompts} />
          <span>{prompts.length ? '버전 ' + prompts.length + '개 · 수정' : '수정하기'} <AppIcon name="arrow-right" size={19} /></span>
        </button>;
      })}
    </div>
    {editing && <ModelEditor {...props} original={editing === 'new' ? undefined : editing} close={() => edit(undefined)} />}
  </section>;
}

function Limits({ policy, save, target }: PolicyProps) {
  const { busy } = usePortal();
  const [editing, edit] = useState(false);
  const [limit, setLimit] = useState(String(policy.limit));
  const [maxCitations, setMaxCitations] = useState(String(policy.maxCitations));
  const changed = Number(limit) !== policy.limit || Number(maxCitations) !== policy.maxCitations;
  return <section className="pp-admin-panel pp-admin-limits">
    <header className="pp-head">
      <h2>{target} 조사 운영 기준</h2>
      <button disabled={busy} className="pp-small" aria-haspopup="dialog" onClick={() => edit(true)}>기준 수정</button>
    </header>
    <dl className="pp-meta">
      <div><dt>심사관별 의뢰 한도</dt><dd>{policy.limit}건</dd></div>
      <div><dt>AI별 최대 인용문헌 수</dt><dd>{policy.maxCitations}건</dd></div>
    </dl>
    {editing && <AdminDialog title={target + ' 운영 기준 수정'} changed={changed}
      close={() => {
        setLimit(String(policy.limit)); setMaxCitations(String(policy.maxCitations)); edit(false);
      }}
      action={{
        label: '변경 저장', disabled: !changed,
        submit: () => save({ ...policy, limit: Number(limit), maxCitations: Number(maxCitations) }),
        success: '운영 기준을 저장했습니다. 다음 의뢰부터 적용됩니다.',
      }}>
      <label>심사관별 의뢰 한도 (건)
        <input data-initial="" required disabled={busy} type="number" min={1} max={10000} value={limit} onChange={e => setLimit(e.target.value)} />
      </label>
      <label>AI별 최대 인용문헌 수 (건)
        <input required disabled={busy} type="number" min={1} max={10} value={maxCitations} onChange={e => setMaxCitations(e.target.value)} />
      </label>
    </AdminDialog>}
  </section>;
}

function PolicyPanel({ target, section }: { target: string; section: Section }) {
  const { revision, refresh } = usePortal();
  const path = '/admin/bureaus/' + encodeURIComponent(target) + '/policy';
  const { data, error } = useData<Policy>(target, path, revision);
  if (error) return <div role="alert" className="pp-hint pp-alert">{problem(error)} <button onClick={refresh}>다시 시도</button></div>;
  if (!data) return <div className="pp-wait" role="status">불러오는 중</div>;
  const Panel = section === 'models' ? Models : Limits;
  return <Panel policy={data} target={target} save={next => call(target, path, 'PUT', next)} />;
}

export function Administration({ go }: { go: Go }) {
  const { bureau, refresh, busy } = usePortal();
  const [section, setSection] = useState<Section>('examiners');
  const [target, setTarget] = useState(bureau);
  const [attempt, retry] = useState(0);
  const { data, error } = useData<{ items: Organization[] }>(bureau, '/organizations', attempt);
  const reload = () => error ? retry(n => n + 1) : refresh();
  return <>
    <Heading title="운영 관리">
      <button type="button" className="pp-small" disabled={busy} onClick={reload}>
        <AppIcon name="refresh" size={18} />새로고침
      </button>
    </Heading>
    <div className="pp-admin-menu">
      <div className="pp-admin-tabs" role="tablist" aria-label="운영 관리 항목">
        {sections.map(({ id, icon, label }, index) => <button type="button" role="tab" key={id} id={'tab-' + id}
          disabled={busy} aria-selected={section === id} tabIndex={section === id ? 0 : -1} aria-controls={'panel-' + id}
          onKeyDown={e => {
            const count = sections.length;
            const next = e.key === 'ArrowRight' ? (index + 1) % count : e.key === 'ArrowLeft' ? (index + count - 1) % count
              : e.key === 'Home' ? 0 : e.key === 'End' ? count - 1 : -1;
            if (next < 0) return;
            e.preventDefault();
            setSection(sections[next].id);
            e.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
          }}
          onClick={() => setSection(id)}><AppIcon name={icon} size={20} />{label}</button>)}
      </div>
      {section !== 'examiners' && data && data.items.length > 1 &&
        <select aria-label="적용 심사국" value={target} disabled={busy} onChange={e => setTarget(e.target.value)}>
          {data.items.map(o => <option key={o.bureau}>{o.bureau}</option>)}
        </select>}
    </div>
    {sections.map(({ id }) => <div key={id} role="tabpanel" id={'panel-' + id} aria-labelledby={'tab-' + id} hidden={id !== section}>
      {id === section && <>
        {error ? <div role="alert" className="pp-hint pp-alert">{problem(error)} <button onClick={reload}>다시 시도</button></div>
          : !data ? <div className="pp-wait" role="status">불러오는 중</div>
          : section === 'examiners' ? <Examiners orgs={data.items} /> : <PolicyPanel section={section} target={target} />}
        {section === 'limits' && <OperationsSummary go={go} bureau={target} />}
      </>}
    </div>)}
  </>;
}
