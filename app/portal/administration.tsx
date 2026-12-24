import { useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import type { Policy } from '@/app/lib/portal/store';
import { AdminDialog } from './admin-dialog';
import { Examiners } from './admin-examiners';
import { IntakeOverview, Limits } from './intake';
import { ModelOverview } from './model-overview';
import { NoticePanel } from './notice';
import { BureauPicker, call, Heading, modelText, problem, useData, usePortal } from './common';
import { PromptVersions } from './prompt-versions';
import { OperationsSummary } from './statistics';
import type { Progress } from './statistics-report';
import type { Actor, Go } from './types';

const sections = { examiners: '심사관 관리', models: 'AI 모델과 프롬프트', admin: '운영 관리' } as const;
type Section = keyof typeof sections;
type PolicyProps = { policy: Policy; save: (next: Policy) => Promise<Policy>; target: string };
type Model = { name: string; active: boolean };

function ModelEditor({ policy, save, target, original, close }: PolicyProps & {
  original?: Model; close: () => void;
}) {
  const { busy } = usePortal();
  const initial = original ? modelText(original.name) : '';
  const [text, setText] = useState(initial);
  const [active, setActive] = useState(original?.active ?? true);
  const changed = text.trim() !== initial || active !== (original?.active ?? true);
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
    const prompts = remove ? policy.prompts?.filter(p => p.model !== original?.name)
      : policy.prompts?.map(p => p.model === original?.name ? { ...p, model: name } : p);
    return save({ ...policy, models: list(policy.models, true), inactiveModels: list(inactive, false), prompts });
  }
  return <AdminDialog title={target + ' · ' + (original ? initial + ' 수정' : 'AI 모델 추가')} close={close} changed={changed}
    action={{
      label: original ? '변경 저장' : 'AI 모델 추가', disabled: !changed || !name || !!error,
      submit: () => update(false), success: target + ' AI 모델을 저장했습니다.',
    }}
    secondary={original && !last ? {
      label: 'AI 모델 삭제', danger: true, submit: () => update(true), success: 'AI 모델을 삭제했습니다.',
      confirm: target + ' · ' + initial + '\nAI와 등록된 프롬프트 버전을 삭제할까요? 기존 의뢰와 보고서, 평가는 유지됩니다.',
    } : undefined}>
    <div className="pp-model-fields">
      <label>AI 모델 이름
        <input required data-initial="" maxLength={40} autoComplete="off" value={text} disabled={busy}
          placeholder="예) Gemini" onChange={e => setText(e.target.value)} />
      </label>
      <label>활성 상태
        <select value={active ? 'active' : 'inactive'} disabled={busy} onChange={e => setActive(e.target.value === 'active')}>
          <option value="active">활성</option><option value="inactive">비활성</option>
        </select>
      </label>
    </div>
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
      <h2>{target} AI 모델 종류 <small>활성 {policy.models.length} / 전체 {entries.length}개</small></h2>
      <button className="pp-small" disabled={busy} aria-haspopup="dialog" onClick={() => edit('new')}>
        <AppIcon name="plus" size={19} />AI 모델 추가
      </button>
    </header>
    <div className="pp-admin-models">
      {entries.map(item => {
        const label = modelText(item.name);
        return <article className="pp-admin-model" key={item.name} data-active={item.active} aria-label={label}>
          <button className="pp-model-edit" disabled={busy} aria-haspopup="dialog" aria-label={label + ' 수정'} onClick={() => edit(item)}>
            <span className="pp-row"><strong>{label}</strong>
              <span className="pp-admin-badge" data-role={item.active ? 'active' : 'inactive'}>{item.active ? '활성' : '비활성'}</span>
              <span>수정</span>
            </span>
          </button>
        </article>;
      })}
    </div>
    {editing && <ModelEditor {...props} original={editing === 'new' ? undefined : editing} close={() => edit(undefined)} />}
  </section>;
}

function PolicyPanel({ target, section, used }: { target: string; section: Section; used?: number }) {
  const { revision, refresh } = usePortal();
  const [filter, setFilter] = useState('');
  const path = '/admin/bureaus/' + encodeURIComponent(target) + '/policy';
  const { data, error } = useData<Policy>(target, path, revision);
  if (error) return <div role="alert" className="pp-hint pp-alert">{problem(error)} <button onClick={refresh}>다시 시도</button></div>;
  if (!data) return <div className="pp-wait" role="status">불러오는 중</div>;
  const save = (next: Policy) => call<Policy>(target, path, 'PUT', next);
  if (section !== 'models') return <Limits policy={data} target={target} used={used} />;
  return <>
    <Models policy={data} target={target} save={save} />
    <PromptVersions policy={data} target={target} filter={filter} setFilter={setFilter}
      save={prompts => call(target, path, 'PUT', { version: data.version, prompts })} />
  </>;
}

export function Administration({ actor, go, section }: { actor: Actor; go: Go; section: Section }) {
  const { bureau: target, bureaus, revision, refresh, busy } = usePortal();
  const overview = section === 'admin' && actor.role === 'admin';
  const showModels = section === 'models' && actor.role === 'admin';
  const summary = useData<Progress>(target, section === 'admin' ? '/stats/monthly?summary=1' : '', revision);
  return <>
    <Heading title={sections[section]}>
      <div className="pp-row">
        {actor.role !== 'admin' && <BureauPicker label="적용 심사국" />}
        <button type="button" className="pp-small" disabled={busy} onClick={refresh}>
          <AppIcon name="refresh" size={18} />새로고침
        </button>
      </div>
    </Heading>
    {showModels && <>
      <ModelOverview />
      {bureaus.length > 1 && <div className="pp-row pp-intake-picker">
        <h2>심사국별 모델과 프롬프트 설정</h2>
        <BureauPicker label="모델과 프롬프트를 설정할 심사국" />
      </div>}
    </>}
    {section === 'examiners'
      ? <Examiners actor={actor} />
      : overview ? <IntakeOverview /> : <PolicyPanel section={section} target={target} used={summary.data?.requests} />}
    {overview && bureaus.length > 1 && <div className="pp-row pp-intake-picker">
      <h2>심사국별 공지와 운영 현황</h2>
      <BureauPicker label="공지와 운영 현황을 볼 심사국" />
    </div>}
    {section === 'admin' && <NoticePanel manage />}
    {section === 'admin' && <OperationsSummary go={go} data={summary.data} error={summary.error} />}
  </>;
}
