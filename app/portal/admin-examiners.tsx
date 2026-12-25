import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { AdminDialog } from './admin-dialog';
import { call, Data, problem, timeText, useData, usePortal } from './common';
import { roles } from './sign-in';
import type { Actor, Organization } from './types';

type Account = Actor & { disabledAt?: string };
const accountName = (user: Account) => user.loginId || user.id;
const accountLabel = (user: Account) => accountName(user) + ' (' + user.bureau + ' · ' + user.division + ')';

type AccountDialogProps = {
  user: Account; orgs: Organization[]; admin: boolean; close: (saved: boolean) => void;
};

function OrganizationDialog({ user, orgs, admin, close }: AccountDialogProps) {
  const { bureau, busy } = usePortal();
  const [home, setHome] = useState(user.bureau);
  const [division, setDivision] = useState(user.division);
  const divisions = orgs.find(org => org.bureau === home)?.divisions ?? [];
  const changed = home !== user.bureau || division !== user.division;
  return <AdminDialog title="소속 수정" changed={changed} close={close} action={{
    label: '소속 저장', disabled: !changed || !divisions.includes(division),
    submit: () => call(bureau, '/admin/users/' + encodeURIComponent(user.id) + '/profile', 'PUT', { bureau: home, division }),
    success: accountName(user) + '의 새 소속은 ' + home + ' ' + division + '입니다.',
    confirm: home !== user.bureau ? accountLabel(user) + '의 소속을 변경할까요?\n새 소속 · ' + home + ' · ' + division : undefined,
  }}>
    <div className="pp-admin-identity"><strong>{accountName(user)}</strong><span>현재 소속 · {user.bureau} · {user.division}</span></div>
    {admin && <label>심사국<select data-initial="" disabled={busy} value={home} onChange={e => {
      setHome(e.target.value);
      setDivision(e.target.value === user.bureau ? user.division : '');
    }}>
      {orgs.map(org => <option key={org.bureau}>{org.bureau}</option>)}
    </select></label>}
    <label>심사과<select data-initial={admin ? undefined : ''} required disabled={busy} value={division}
      onChange={e => setDivision(e.target.value)}>
      <option value="">심사과 선택</option>
      {divisions.map(name => <option key={name}>{name}</option>)}
    </select></label>
    <small>다음 로그인부터 새 소속과 기존 아이디를 사용합니다.{user.role === 'frontier' && ' 담당 심사국은 유지됩니다.'}</small>
  </AdminDialog>;
}

function Permissions({ user, orgs, admin, close, editOrganization }: AccountDialogProps & { editOrganization: () => void }) {
  const { bureau, busy, discard } = usePortal();
  const path = '/admin/users/' + encodeURIComponent(user.id);
  const account = accountLabel(user);
  const [frontier, setFrontier] = useState(user.role === 'frontier');
  const [selected, setSelected] = useState(user.frontierBureaus.length ? user.frontierBureaus : [user.bureau]);
  const grants = frontier ? selected : [];
  const removed = user.frontierBureaus.filter(b => !grants.includes(b));
  const changed = removed.length > 0 || grants.length !== user.frontierBureaus.length || frontier !== (user.role === 'frontier');
  if (user.disabledAt) return <AdminDialog title="중지된 계정" changed={false} close={close}
    action={{ label: '계정 활성화', submit: () => call(bureau, path + '/restore', 'POST', { disabledAt: user.disabledAt }),
      success: '심사관 계정으로 활성화했습니다.' }}>
    <div className="pp-admin-identity"><strong>{account}</strong><small>중지일 {timeText(user.disabledAt)}</small></div>
    <p>심사관 권한으로 다시 로그인할 수 있습니다. 이전 AI 프론티어 권한과 API 키는 복구되지 않습니다.</p>
  </AdminDialog>;
  const suspend = {
    label: '계정 중지', danger: true, submit: () => call(bureau, path, 'DELETE'), success: '계정을 중지했습니다.',
  };
  const identity = <div className="pp-admin-identity">
    <strong>{accountName(user)}</strong><span>{user.bureau} · {user.division}</span>
    {user.loginId && <button type="button" className="pp-small" disabled={busy} aria-haspopup="dialog"
      onClick={() => { if (discard()) editOrganization(); }}>소속 수정</button>}
  </div>;
  if (!admin) return <AdminDialog title="심사관 계정 관리" changed={false} close={close} action={suspend}>
    {identity}
    <p>이 심사관의 계정을 중지할까요? 모든 기기에서 로그아웃되며 다시 활성화할 때까지 로그인할 수 없습니다.</p>
  </AdminDialog>;
  const warning = removed.length ? removed.join(', ') + ' 담당 권한이 회수되고 해당 심사국의 API 키가 폐기됩니다.' : '';
  return <AdminDialog wide title="심사관 권한 수정" changed={changed} close={close}
    action={{
      label: '권한 저장', disabled: !changed || (frontier && !grants.length),
      submit: () => call(bureau, path + '/frontier', frontier ? 'PUT' : 'DELETE', { bureaus: grants }),
      success: '심사관 권한을 저장했습니다.',
      confirm: warning ? account + '\n' + warning + ' 저장할까요?' : undefined,
    }}
    secondary={{
      ...suspend,
      confirm: account + '\n모든 기기에서 로그아웃되고 담당 권한과 API 키가 모두 폐기됩니다. 계정을 중지할까요?',
    }}>
    {identity}
    <fieldset disabled={busy}>
      <legend>권한</legend>
      <div className="pp-admin-roles">
        <button data-initial={!frontier ? '' : undefined} type="button" aria-pressed={!frontier} onClick={() => setFrontier(false)}>심사관</button>
        <button data-initial={frontier ? '' : undefined} type="button" aria-pressed={frontier} onClick={() => setFrontier(true)}>AI 프론티어</button>
      </div>
    </fieldset>
    {frontier && <fieldset disabled={busy}>
      <legend>담당 심사국 <small>{grants.length}개 선택</small></legend>
      <div className="pp-admin-options">
        {orgs.map(({ bureau: b }) => <label className="pp-check" key={b}>
          <input type="checkbox" name="grant" checked={selected.includes(b)}
            onChange={e => setSelected(e.target.checked ? [...selected, b] : selected.filter(v => v !== b))} />
          {b}{user.bureau === b && <small>소속</small>}
        </label>)}
      </div>
      {!grants.length && <p className="pp-admin-warning" role="status">담당 심사국을 한 곳 이상 선택하세요.</p>}
    </fieldset>}
    {warning && <p className="pp-admin-warning" role="status">{warning}</p>}
  </AdminDialog>;
}

type Position = { id: string; scrollTop: number };

function Directory({ accounts, orgs, actor, filter, remember, takePosition }: {
  accounts: Account[]; orgs: Organization[]; actor: Actor; filter: { keyword: string; role: string; home: string; status: string };
  remember: (value: Position) => void; takePosition: () => Position | null;
}) {
  const { busy } = usePortal();
  const admin = actor.role === 'admin';
  const [editing, edit] = useState<{ user: Account; organization: boolean }>();
  const Dialog = editing?.organization ? OrganizationDialog : Permissions;
  const list = useRef<HTMLDivElement>(null);
  // The refreshed directory remounts after saving. Keep the administrator on the edited row.
  useLayoutEffect(() => {
    const saved = takePosition();
    if (!saved || !list.current) return;
    list.current.scrollTop = saved.scrollTop;
    list.current.querySelector<HTMLButtonElement>('[data-account="' + CSS.escape(saved.id) + '"]')?.focus();
  }, [takePosition]);
  const keyword = filter.keyword.trim().toLowerCase();
  const filtered = accounts.filter(user => (!filter.role || user.role === filter.role) &&
    (!filter.home || (admin ? user.bureau : user.division) === filter.home) &&
    (!filter.status || filter.status === (user.disabledAt ? 'disabled' : 'active')) &&
    [accountName(user), user.bureau, user.division].some(text => text.toLowerCase().includes(keyword)));
  return <>
    <div className="pp-admin-count" aria-live="polite">{filtered.length === accounts.length ? '전체 ' : ''}
      <b>{filtered.length}</b>{filtered.length !== accounts.length && ' / ' + accounts.length}명
      {' · 아이디를 선택하면 계정을 관리할 수 있습니다.'}
      {!admin && ' 담당 심사국 내 심사관의 심사과를 변경할 수 있습니다.'}
      {accounts.some(user => user.id.startsWith('sample-')) && ' 기본 샘플 계정은 변경할 수 없습니다.'}
    </div>
    {filtered.length > 0 ? <div ref={list} className="pp-admin-directory">
      <table aria-label="심사관 목록">
        <thead><tr>
          <th scope="col">아이디</th><th scope="col">심사국</th><th scope="col">심사과</th>
          <th scope="col">권한</th><th scope="col">담당 심사국</th><th scope="col">상태</th>
        </tr></thead>
        <tbody>{filtered.map(user => {
          const locked = user.role === 'admin' || user.id.startsWith('sample-') || (user.disabledAt && !user.loginId) ||
            (!admin && (user.role !== 'examiner' || user.id === actor.id || !user.loginId));
          return <tr key={user.id}>
            <th scope="row">{locked ? accountName(user) :
              <button className="pp-text" aria-haspopup="dialog" disabled={busy} data-account={user.id}
                aria-label={accountLabel(user) + (!admin || user.disabledAt ? ' 계정 관리' : ' 권한 수정')}
                onClick={() => edit({ user, organization: false })}>{accountName(user)}</button>}</th>
            <td>{user.bureau}</td>
            <td>{locked || user.disabledAt || !user.loginId ? user.division :
              <button type="button" className="pp-admin-org" aria-haspopup="dialog" disabled={busy} data-account={'org:' + user.id}
                aria-label={accountLabel(user) + ' 소속 수정'} onClick={() => edit({ user, organization: true })}>
                <span>{user.division}</span><span className="pp-admin-org-action">소속 수정</span>
              </button>}</td>
            <td><span className="pp-admin-badge" data-role={user.role}>{roles[user.role].label}</span></td>
            <td>{user.role === 'admin' ? '전체 심사국' : user.frontierBureaus.length
              ? <span><span className="pp-admin-mobile">담당 </span>{user.frontierBureaus.join(', ')}</span>
              : <span className="pp-admin-desktop">—</span>}</td>
            <td><span className="pp-admin-badge" data-role={user.disabledAt ? 'inactive' : 'active'}>
              {user.disabledAt ? '중지' : '활성'}
            </span></td>
          </tr>;
        })}</tbody>
      </table>
    </div> : <p className="pp-admin-none">조건에 맞는 계정이 없습니다.</p>}
    {editing && <Dialog user={editing.user} orgs={orgs} admin={admin}
      editOrganization={() => edit({ user: editing.user, organization: true })} close={saved => {
      if (saved) remember({ id: (editing.organization ? 'org:' : '') + editing.user.id, scrollTop: list.current?.scrollTop ?? 0 });
      edit(undefined);
    }} />}
  </>;
}

export function Examiners({ actor }: { actor: Actor }) {
  const { bureau } = usePortal();
  const admin = actor.role === 'admin';
  const [attempt, retry] = useState(0);
  const { data, error } = useData<{ items: Organization[] }>(bureau, '/organizations', attempt);
  const position = useRef<Position | null>(null);
  const takePosition = useCallback(() => {
    const saved = position.current;
    position.current = null;
    return saved;
  }, []);
  const [keyword, setKeyword] = useState('');
  const [home, setHome] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  if (error) return <div role="alert" className="pp-hint pp-alert">{problem(error)} <button onClick={() => retry(n => n + 1)}>다시 시도</button></div>;
  if (!data) return <div className="pp-wait" role="status">불러오는 중</div>;
  const orgs = data.items;
  const homes = admin ? orgs.map(org => org.bureau) : orgs.find(org => org.bureau === bureau)?.divisions ?? [];
  const visibleRole = (value: string) => admin || value !== 'admin';
  return <section className="pp-admin-panel" aria-label="심사관 관리">
    <div className="pp-admin-filters">
      <input type="search" aria-label="심사관 검색" placeholder="아이디·심사국·심사과 검색" value={keyword}
        onChange={e => setKeyword(e.target.value)} />
      <select aria-label={admin ? '소속 심사국' : '소속 심사과'} value={home} onChange={e => setHome(e.target.value)}>
        <option value="">{admin ? '전체 심사국' : '전체 심사과'}</option>
        {homes.map(name => <option key={name}>{name}</option>)}
      </select>
      <select aria-label="권한 필터" value={role} onChange={e => setRole(e.target.value)}>
        <option value="">전체 권한</option>
        {Object.entries(roles).filter(([value]) => visibleRole(value))
          .map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}
      </select>
      <select aria-label="계정 상태" value={status} onChange={e => setStatus(e.target.value)}>
        <option value="">전체 상태</option><option value="active">활성</option><option value="disabled">중지</option>
      </select>
    </div>
    <Data<{ items: Account[] }> path="/admin/users?includeDisabled=1">{({ items }) =>
      <Directory accounts={items.filter(user => visibleRole(user.role))} orgs={orgs} actor={actor} filter={{ keyword, home, role, status }}
        remember={value => { position.current = value; }} takePosition={takePosition} />}</Data>
  </section>;
}
