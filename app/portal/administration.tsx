import { useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { activePrompt, koreaDate, type ModelPrompt } from '@/app/lib/portal/prompts';
import { maxBureauLimit, maxExaminerLimit } from '@/app/lib/portal/quota';
import type { Policy } from '@/app/lib/portal/store';
import { AdminDialog } from './admin-dialog';
import { Examiners } from './admin-examiners';
import { NoticePanel } from './notice';
import { BureauPicker, call, Heading, modelText, problem, useData, usePortal } from './common';
import { historyFor, PromptVersions } from './prompt-versions';
import { OperationsSummary } from './statistics';
import type { Progress } from './statistics-report';
import type { Actor, Go } from './types';

const sections = { examiners: '심사관 관리', models: 'AI 모델과 프롬프트 버전 관리', admin: '운영 관리' } as const;
type Section = keyof typeof sections;
type PolicyProps = { policy: Policy; save: (next: Policy) => Promise<Policy>; target: string };
type Model = { name: string; active: boolean };

function PromptSummary({ entries, model }: { entries: ModelPrompt[]; model: Model }) {
  const today = koreaDate();
  const current = activePrompt(entries, model.name, today);
  const upcoming = !current?.selected && entries.filter(p => p.effectiveDate > today).at(-1);
  if (!entries.length) return <small className="pp-prompt-summary">프롬프트 미등록</small>;
  return <span className="pp-prompt-summary">
    {current && <>
      <b>{current.modelVersion} · {current.version}</b>
      <small>{current.selected ? '직접 선택' : '자동 적용 · ' + current.effectiveDate}</small>
    </>}
    {!current && !upcoming && <small>선택한 버전 없음</small>}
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
  const history = historyFor(policy, original?.name);
  const selected = history.find(p => p.selected)?.version ?? '';
  const [version, setVersion] = useState(selected);
  const changed = text.trim() !== initial || active !== (original?.active ?? true) || version !== selected;
  // The default labels are capitalized for display. A status change must keep the API model value.
  const name = original && text.trim() === initial ? original.name : text.trim();
  const inactive = policy.inactiveModels ?? [];
  const last = original?.active && policy.models.length === 1;
  const duplicate = [...policy.models, ...inactive].some(m => m !== original?.name && m.toLowerCase() === name.toLowerCase());
  const invalid = name && !/^[\p{L}\p{N}][\p{L}\p{N}_. -]{0,39}$/u.test(name);
  const error = duplicate ? '이미 등록된 AI 이름입니다.'
    : invalid ? '이름은 문자나 숫자로 시작하고 공백, 점, 밑줄, 하이픈만 함께 쓸 수 있습니다.'
    : last && !active ? '활성 AI가 한 개 이상 필요합니다.'
    : !original?.active && active && policy.models.length >= 8 ? 'AI는 최대 8개까지 활성화할 수 있습니다.' : '';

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
      prompts: remove ? remaining : [...remaining, ...history.map(p => ({ ...p, model: name, selected: p.version === version }))] });
  }
  return <AdminDialog title={target + ' · ' + (original ? initial + ' 수정' : 'AI 종류 추가')} close={close} changed={changed}
    action={{
      label: original ? '변경 저장' : 'AI 종류 추가', disabled: !changed || !name || !!error,
      submit: () => update(false), success: target + ' AI 종류를 저장했습니다.',
    }}
    secondary={original && !last ? {
      label: 'AI 종류 삭제', danger: true, submit: () => update(true), success: 'AI 종류를 삭제했습니다.',
      confirm: target + ' · ' + initial + '\nAI와 등록된 프롬프트 버전을 삭제할까요? 기존 의뢰와 보고서, 평가는 유지됩니다.',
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
    <label>프롬프트 버전
      <select value={version} disabled={busy || !history.length} onChange={e => setVersion(e.target.value)}>
        <option value="">{history.length ? '자동 선택 (적용일 기준)' : '등록된 버전 없음'}</option>
        {history.map(p => <option key={p.version} value={p.version}>{p.version} · {p.modelVersion}</option>)}
      </select>
    </label>
    {error ? <p role="alert" className="pp-admin-warning">{error}</p>
      : original && initial !== text.trim() && active ? <p>새 의뢰부터 작업과 API의 모델 이름이 변경됩니다.</p>
      : !active && <p>새 의뢰에서 제외되며 기존 작업과 보고서는 유지됩니다.</p>}
  </AdminDialog>;
}

function Models({ go, ...props }: PolicyProps & { go: Go }) {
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
        const label = modelText(item.name);
        return <article className="pp-admin-model" key={item.name} data-active={item.active} aria-label={label}>
          <button className="pp-model-edit" disabled={busy} aria-haspopup="dialog" aria-label={label + ' 수정'} onClick={() => edit(item)}>
            <span className="pp-row"><strong>{label}</strong>
              <span className="pp-admin-badge" data-role={item.active ? 'active' : 'inactive'}>{item.active ? '활성' : '비활성'}</span>
              <span>수정</span>
            </span>
            <PromptSummary model={item} entries={prompts} />
          </button>
          <button className="pp-model-manage" disabled={busy} aria-label={label + ' 프롬프트 관리'}
            onClick={() => go({ page: 'models', promptModel: item.name })}>
            프롬프트 관리 <small>{prompts.length}개</small><AppIcon name="arrow-right" size={19} />
          </button>
        </article>;
      })}
    </div>
    {editing && <ModelEditor {...props} original={editing === 'new' ? undefined : editing} close={() => edit(undefined)} />}
  </section>;
}

function Limits({ policy, save, target, used }: PolicyProps & { used?: number }) {
  const { busy, run, refresh } = usePortal();
  const [editing, edit] = useState(false);
  const [limit, setLimit] = useState(String(policy.limit));
  const [total, setTotal] = useState(String(policy.bureauLimit ?? ''));
  const bureauLimit = total === '' ? null : Number(total);
  const changed = Number(limit) !== policy.limit || bureauLimit !== policy.bureauLimit;
  const paused = policy.requestsPaused;
  const full = policy.bureauLimit !== null && used !== undefined && used >= policy.bureauLimit;
  const count = (n: number) => n.toLocaleString('ko-KR') + '건';
  function toggleIntake() {
    run(async () => {
      await save({ ...policy, requestsPaused: !paused });
      refresh();
    }, target + (paused ? ' 의뢰 접수 중지를 해제했습니다.' : ' 신규 의뢰 접수를 중지했습니다.'));
  }
  return <section className="pp-admin-panel pp-admin-limits">
    <header className="pp-head">
      <div className="pp-row">
        <h2>{target} 조사 운영 기준</h2>
        <span role="status" className="pp-status" data-state={paused ? 'failed' : full ? 'pending' : 'complete'}>
          {paused ? '접수 중지' : full ? '심사국 한도 도달' : '접수 중'}
        </span>
      </div>
      <div className="pp-row">
        <button disabled={busy} className="pp-small" aria-haspopup="dialog" onClick={() => edit(true)}>한도 수정</button>
        <button disabled={busy} className={'pp-small ' + (paused ? 'pp-primary' : 'pp-danger')} onClick={toggleIntake}>
          {paused ? '의뢰 재개' : '의뢰 중지'}
        </button>
      </div>
    </header>
    <dl className="pp-meta">
      <div><dt>심사관별 의뢰 한도</dt><dd>{count(policy.limit)}</dd></div>
      <div><dt>심사국 전체 의뢰 한도</dt><dd>{policy.bureauLimit === null ? '제한 없음' : count(policy.bureauLimit)}</dd></div>
      <div><dt>심사국 누적 의뢰</dt><dd>{used === undefined ? '—' : count(used)}
        {policy.bureauLimit !== null && used !== undefined &&
          <small> · {count(Math.max(0, policy.bureauLimit - used))} 남음</small>}
      </dd></div>
    </dl>
    <p>취소한 의뢰는 한도에서 제외합니다. 접수를 중지해도 기존 의뢰는 계속 처리할 수 있습니다.</p>
    {editing && <AdminDialog title={target + ' 의뢰 한도 수정'} changed={changed}
      close={() => {
        setLimit(String(policy.limit)); setTotal(String(policy.bureauLimit ?? '')); edit(false);
      }}
      action={{
        label: '변경 저장', disabled: !changed,
        submit: () => save({ ...policy, limit: Number(limit), bureauLimit }),
        success: target + ' 의뢰 한도를 저장했습니다.',
      }}>
      <label>심사관별 의뢰 한도 (건)
        <input data-initial="" required disabled={busy} type="number" min={1} max={maxExaminerLimit} value={limit} onChange={e => setLimit(e.target.value)} />
      </label>
      <label>심사국 전체 의뢰 한도 (건)
        <input disabled={busy} type="number" min={1} max={maxBureauLimit} value={total}
          placeholder="제한 없음" onChange={e => setTotal(e.target.value)} />
        <small>비워 두면 심사국 전체 한도를 적용하지 않습니다.</small>
      </label>
      {bureauLimit !== null && used !== undefined && bureauLimit <= used &&
        <p className="pp-admin-warning" role="status">이미 {count(used)}을 접수해 이 한도에서는 새 의뢰를 받을 수 없습니다.</p>}
    </AdminDialog>}
  </section>;
}

function PolicyPanel({ target, section, go, promptModel, used }: { target: string; section: Section; go: Go; promptModel?: string; used?: number }) {
  const { revision, refresh } = usePortal();
  const path = '/admin/bureaus/' + encodeURIComponent(target) + '/policy';
  const { data, error } = useData<Policy>(target, path, revision);
  if (error) return <div role="alert" className="pp-hint pp-alert">{problem(error)} <button onClick={refresh}>다시 시도</button></div>;
  if (!data) return <div className="pp-wait" role="status">불러오는 중</div>;
  const save = (next: Policy) => call<Policy>(target, path, 'PUT', next);
  if (promptModel) {
    if (!data.models.includes(promptModel) && !data.inactiveModels?.includes(promptModel)) return <p role="alert">등록되지 않은 AI입니다.</p>;
    return <PromptVersions model={promptModel} policy={data} save={save} />;
  }
  return section === 'models' ? <Models go={go} policy={data} target={target} save={save} />
    : <Limits policy={data} target={target} save={save} used={used} />;
}

export function Administration({ actor, go, section, promptModel }: { actor: Actor; go: Go; section: Section; promptModel?: string }) {
  const { bureau: target, revision, refresh, busy, discard } = usePortal();
  const summary = useData<Progress>(target, section === 'admin' ? '/stats/monthly?summary=1' : '', revision);
  if (promptModel) return <>
    <Heading title={modelText(promptModel) + ' 프롬프트 관리'} info={target}>
      <div className="pp-row">
        <button className="pp-small" disabled={busy} onClick={() => go({ page: 'models' })}>
          <AppIcon name="arrow-left" size={18} />AI 목록
        </button>
        <button className="pp-small" disabled={busy} onClick={() => { if (discard()) refresh(); }}>
          <AppIcon name="refresh" size={18} />새로고침
        </button>
      </div>
    </Heading>
    <PolicyPanel key={promptModel} section="models" go={go} target={target} promptModel={promptModel} />
  </>;
  return <>
    <Heading title={sections[section]}>
      <div className="pp-row">
        {(section !== 'examiners' || actor.role !== 'admin') && <BureauPicker label="적용 심사국" />}
        <button type="button" className="pp-small" disabled={busy} onClick={refresh}>
          <AppIcon name="refresh" size={18} />새로고침
        </button>
      </div>
    </Heading>
    {section === 'examiners'
      ? <Examiners actor={actor} />
      : <PolicyPanel section={section} go={go} target={target} used={summary.data?.requests} />}
    {section === 'admin' && <NoticePanel manage />}
    {section === 'admin' && <OperationsSummary go={go} data={summary.data} error={summary.error} />}
  </>;
}
