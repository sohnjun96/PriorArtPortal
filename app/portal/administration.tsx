import { useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { call, Data, Heading, problem, useData, usePortal } from './common';
import { OperationsSummary } from './statistics';
import type { Actor, Go, Organization } from './types';

type Policy = { models: string[]; limit: number; maxCitations: number; version: number };
const roles = { admin: '관리자', frontier: 'AI 프론티어', examiner: '심사관' };
const constraints = [
  { key: 'limit', label: '심사관별 의뢰 한도', unit: '건', max: 10000 },
  { key: 'maxCitations', label: '모델별 최대 문헌 수', unit: '건', max: 10 },
] as const;

function PolicyEditor({ policy, path }: { policy: Policy; path: string }) {
  const { bureau, run, busy, refresh, setDirty } = usePortal();
  const [changed, setChanged] = useState(false);
  function dirty(next: boolean) {
    setChanged(next);
    setDirty(next);
  }
  return <form className="pp-admin-panel" onChange={e => {
    const fields = new FormData(e.currentTarget);
    dirty(fields.get('models') !== policy.models.join(', ') ||
      constraints.some(({ key }) => Number(fields.get(key)) !== policy[key]));
  }} onReset={() => dirty(false)} onSubmit={e => {
    e.preventDefault();
    if (!changed) return;
    const fields = new FormData(e.currentTarget);
    run(async () => {
      await call(bureau, path, 'PUT', {
        version: policy.version, models: String(fields.get('models')).split(',').map(m => m.trim()).filter(Boolean),
        limit: Number(fields.get('limit')), maxCitations: Number(fields.get('maxCitations')),
      });
      dirty(false);
      refresh();
    }, '운영 기준을 저장했습니다. 다음 의뢰부터 적용됩니다.');
  }}>
    <div className="pp-admin-heading">
      <h2>조사 운영 기준</h2>
    </div>
    <div className="pp-admin-fields">
      <label className="pp-admin-models">AI 모델 (쉼표로 구분)
        <input required name="models" disabled={busy} defaultValue={policy.models.join(', ')} />
      </label>
      {constraints.map(({ key, label, unit, max }) => <label key={key}>{label} ({unit})
        <input type="number" name={key} disabled={busy} required min={1} max={max} defaultValue={policy[key]} />
      </label>)}
    </div>
    <div className="pp-admin-actions">
      {changed && <small>저장하지 않은 변경 사항이 있습니다.</small>}
      <button type="reset" disabled={busy || !changed}>변경 취소</button>
      <button className="pp-primary" disabled={busy || !changed}>운영 기준 저장</button>
    </div>
  </form>;
}

function RoleBadge({ role }: Pick<Actor, 'role'>) {
  return <span className="pp-admin-badge" data-role={role}>{roles[role]}</span>;
}

function Permissions({ user, orgs }: { user: Actor; orgs: Organization[] }) {
  const { run, bureau, refresh, busy, setDirty } = usePortal();
  const path = '/admin/users/' + user.id;
  const name = user.loginId || user.id;
  const [grants, setGrants] = useState(user.frontierBureaus);
  const removed = user.frontierBureaus.filter(b => !grants.includes(b));
  const changed = removed.length > 0 || grants.length !== user.frontierBureaus.length;
  function update(next: string[]) {
    setGrants(next);
    setDirty(next.length !== user.frontierBureaus.length || next.some(b => !user.frontierBureaus.includes(b)));
  }
  const saved = () => { setDirty(false); refresh(); };
  return <section className="pp-admin-panel" aria-label="사용자 권한 편집">
    <div className="pp-admin-heading">
      <div><h2>{name}</h2><small>{user.bureau} · {user.division}</small></div>
      <RoleBadge role={user.role} />
    </div>
    {user.role === 'admin' || user.id.startsWith('sample-') ?
      <p className="pp-admin-note">기본 계정의 권한은 이곳에서 변경할 수 없습니다.</p> :
      <form onSubmit={e => {
        e.preventDefault();
        if (!changed) return;
        if (removed.length && !confirm(name + ' 계정에서 ' + removed.join(', ') + ' 담당 권한을 회수하고 해당 심사국의 API 키도 폐기할까요?')) return;
        run(async () => {
          await call(bureau, path + '/frontier', grants.length ? 'PUT' : 'DELETE', { bureaus: grants });
          saved();
        }, '담당 심사국을 변경했습니다.');
      }}>
        <div className="pp-admin-grants">
          <fieldset disabled={busy}>
            <legend>AI 프론티어 담당 심사국</legend>
            <div className="pp-admin-options">
              {orgs.map(({ bureau: b }) => <label className="pp-check" key={b}>
                <input type="checkbox" name="grant" value={b} checked={grants.includes(b)}
                  onChange={e => update(e.target.checked ? [...grants, b] : grants.filter(v => v !== b))} />{b}
              </label>)}
            </div>
          </fieldset>
          {removed.length > 0 && <p role="status">담당에서 제외한 심사국의 API 키도 폐기됩니다.</p>}
        </div>
        <div className="pp-admin-actions">
          <button disabled={busy} type="button" className="pp-danger pp-small" onClick={() => {
            if (confirm(name + ' 계정을 중지하고 모든 세션과 API 키를 폐기할까요?')) run(async () => {
              await call(bureau, path, 'DELETE');
              saved();
            }, '사용자 접근 권한을 회수했습니다.');
          }}>사용자 중지</button>
          {changed && <button type="button" disabled={busy} onClick={() => update(user.frontierBureaus)}>변경 취소</button>}
          <button className="pp-primary" disabled={busy || !changed}>권한 저장</button>
        </div>
      </form>}
  </section>;
}

type Selection = { keyword: string; role: string; id: string };

function UserPanel({ users, orgs, selection, select }: {
  users: Actor[]; orgs: Organization[]; selection: Selection; select: (next: Selection) => void;
}) {
  const { busy, discard } = usePortal();
  const matches = ({ keyword, role }: Selection) => users.filter(user => (!role || role === user.role) &&
    [user.loginId || user.id, user.bureau, user.division].some(text => text.toLowerCase().includes(keyword.trim().toLowerCase())));
  const filtered = matches(selection);
  const selected = filtered.find(user => user.id === selection.id) ?? filtered[0];
  function filter(fields: Partial<Selection>) {
    const next = { ...selection, ...fields, id: selected?.id ?? '' };
    if (!selected || matches(next).includes(selected) || discard()) select(next);
  }
  return <div className="pp-admin-split">
    <section className="pp-admin-panel">
      <div className="pp-admin-heading">
        <h2>사용자 목록 <small aria-live="polite">{filtered.length}명</small></h2>
        <select aria-label="역할 필터" disabled={busy} value={selection.role} onChange={e => filter({ role: e.target.value })}>
          <option value="">전체 역할</option>
          {Object.entries(roles).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
        </select>
        <input type="search" aria-label="사용자 검색" placeholder="아이디, 심사국, 심사과 검색" disabled={busy} value={selection.keyword}
          onChange={e => filter({ keyword: e.target.value })} />
      </div>
      <div className="pp-admin-list">
        {filtered.map(user => <button type="button" key={user.id} disabled={busy}
          aria-pressed={selected?.id === user.id}
          onClick={() => { if (selected?.id !== user.id && discard()) select({ ...selection, id: user.id }); }}>
          <span><strong>{user.loginId || user.id}</strong><small>{user.bureau} · {user.division}</small></span>
          <RoleBadge role={user.role} />
        </button>)}
        {!selected && <p className="pp-admin-note">조건에 맞는 사용자가 없습니다.</p>}
      </div>
    </section>
    {selected && <Permissions key={selected.id} user={selected} orgs={orgs} />}
  </div>;
}

export function Administration({ go }: { go: Go }) {
  const { bureau, refresh, busy, discard, revision } = usePortal();
  const [showUsers, setShowUsers] = useState(false);
  const [selection, select] = useState<Selection>({ keyword: '', role: '', id: '' });
  const { data, error } = useData<{ items: Actor[] }>(bureau, '/admin/users', revision);
  const path = '/admin/bureaus/' + encodeURIComponent(bureau) + '/policy';
  return <>
    <Heading title="운영 관리">
      <button type="button" className="pp-small" disabled={busy} onClick={() => { if (discard()) refresh(); }}>
        <AppIcon name="refresh" size={18} />새로고침
      </button>
    </Heading>
    <OperationsSummary go={go} />
    <div className="pp-admin-menu" role="group" aria-label="운영 관리 항목">
      <button type="button" disabled={busy} aria-pressed={!showUsers} onClick={() => { if (showUsers && discard()) setShowUsers(false); }}>
        <AppIcon name="clipboard-list" size={20} />조사 운영 기준
      </button>
      <button type="button" disabled={busy} aria-pressed={showUsers} onClick={() => { if (!showUsers && discard()) setShowUsers(true); }}>
        <AppIcon name="users" size={20} />사용자 권한 {data && <span>{data.items.length}</span>}
      </button>
    </div>
    {!showUsers ? <Data<Policy> path={path}>{policy => <PolicyEditor policy={policy} path={path} />}</Data>
      : error ? <div role="alert" className="pp-hint pp-alert">{problem(error)} <button onClick={refresh}>다시 시도</button></div>
      : !data ? <div className="pp-wait" role="status">사용자를 불러오고 있습니다.</div>
      : <Data<{ items: Organization[] }> path="/organizations">{({ items }) =>
        <UserPanel users={data.items} orgs={items} selection={selection} select={select} />}</Data>}
  </>;
}
