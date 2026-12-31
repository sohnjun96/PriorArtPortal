import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { parseLoginId, participation, passwordError, passwordHint } from '@/app/lib/portal/accounts';
import { AdminDialog } from './admin-dialog';
import { AccountBatch, IssuedPasswords, randomPassword, type IssuedPassword } from './account-issuance';
import { call, Data, problem, timeText, useData, usePortal } from './common';
import { roles } from './sign-in';
import type { Actor, Organization } from './types';

type Account = Actor & { disabledAt?: string; passwordStatus?: 'missing' | 'duplicate' | 'temporary' };
const passwordStates = { missing: '비밀번호 미설정', duplicate: '아이디 중복', temporary: '첫 로그인 대기' };
const accountName = (user: Account) => user.loginId || user.id;
const accountLabel = (user: Account) => accountName(user) + ' (' + user.bureau + ' · ' + user.division + ')';

type AccountDialogProps = {
  user: Account; orgs: Organization[]; admin: boolean; close: (saved: boolean) => void;
  onIssued: (rows: IssuedPassword[]) => void;
};

function AccountDialog({ user, orgs, admin, close, onIssued }: AccountDialogProps) {
  const { bureau, busy } = usePortal();
  const path = '/admin/users/' + encodeURIComponent(user.id);
  const creating = !user.id;
  const account = accountLabel(user);
  const [reset, setReset] = useState(creating);
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [name, setName] = useState(user.loginId ?? '');
  const { loginId, error } = parseLoginId(name);
  const renamed = !creating && loginId !== (user.loginId ?? '');
  const nameError = name || user.loginId ? error || (!renamed && user.passwordStatus === 'duplicate' ? '다른 계정과 아이디가 겹칩니다. 새 아이디를 지정하세요.' : '') : '';
  const [home, setHome] = useState(user.bureau);
  const [division, setDivision] = useState(user.division);
  const divisions = orgs.find(org => org.bureau === home)?.divisions ?? [];
  const moved = home !== user.bureau || division !== user.division;
  const [frontier, setFrontier] = useState(user.role === 'frontier');
  const [selected, setSelected] = useState(user.frontierBureaus.length ? user.frontierBureaus : null);
  const grants = frontier ? selected ?? [home] : [];
  const removed = user.frontierBureaus.filter(b => !grants.includes(b));
  const permissionsChanged = admin && (removed.length > 0 || grants.length !== user.frontierBureaus.length || frontier !== (user.role === 'frontier'));
  const changed = (creating ? !!name : renamed || reset) || moved || permissionsChanged || !!password;
  if (user.disabledAt) return <AdminDialog title="중지된 계정" changed={false} close={close}
    action={{ label: '계정 활성화', submit: () => call(bureau, path + '/restore', 'POST', { disabledAt: user.disabledAt }),
      success: '심사관 계정으로 활성화했습니다.' }}>
    <div className="pp-admin-identity"><strong>{account}</strong><small>중지일 {timeText(user.disabledAt)}</small></div>
    <p>심사관 권한으로 다시 로그인할 수 있습니다. 이전 AI 프론티어 권한과 API 키는 복구되지 않습니다.</p>
  </AdminDialog>;
  const warning = removed.length ? removed.join(', ') + ' 담당 권한이 회수되고 해당 심사국의 API 키가 폐기됩니다.' : '';
  const review = [
    renamed && '새 로그인 아이디 · ' + loginId,
    moved && '새 소속 · ' + home + ' · ' + division,
    reset && '기존 비밀번호를 초기화하고 모든 기기에서 로그아웃합니다.',
    warning,
  ].filter(Boolean);
  async function save() {
    const info = { bureau: home, division, ...(reset && { password }), ...(permissionsChanged && { bureaus: grants }) };
    if (creating) {
      await call(bureau, '/admin/users', 'POST', { ...info, loginId });
    } else if (moved || renamed || reset) {
      await call(bureau, path + '/profile', 'PUT', {
        ...info, currentBureau: user.bureau, currentDivision: user.division,
        currentLoginId: user.loginId ?? null, ...(renamed && { newLoginId: loginId }),
      });
    } else {
      await call(bureau, path + '/frontier', frontier ? 'PUT' : 'DELETE', { bureaus: grants });
    }
    if (reset) onIssued([{ loginId, password, bureau: home, division }]);
  }
  return <AdminDialog wide={admin} title={creating ? '계정 만들기' : '심사관 정보 수정'} changed={changed} close={close}
    action={{
      label: creating ? '계정 만들기' : '변경 저장',
      disabled: !changed || !loginId || !!nameError || !divisions.includes(division) || (frontier && !grants.length) ||
        (reset && !!passwordError(password)),
      submit: save, success: creating ? undefined : loginId + ' 계정 정보를 저장했습니다.',
      confirm: !creating && review.length ? [account, ...review, '변경 내용을 저장할까요?'].join('\n') : undefined,
    }}
    secondary={creating ? undefined : {
      label: '계정 중지', danger: true, submit: () => call(bureau, path, 'DELETE'), success: '계정을 중지했습니다.',
      confirm: account + '\n모든 기기에서 로그아웃되고 담당 권한과 API 키가 모두 폐기됩니다. ' +
        (changed ? '수정 내용을 저장하지 않고 계정을 중지할까요?' : '계정을 중지할까요?'),
    }}>
    <div className="pp-admin-affiliation">
      <label className="pp-admin-name">아이디
        <input required data-initial="" disabled={busy} autoComplete="off" autoCapitalize="none" spellCheck={false}
          maxLength={32} value={name} onChange={e => setName(e.target.value)}
          aria-invalid={!!nameError} aria-describedby="pp-admin-name-hint" />
      </label>
      <small id="pp-admin-name-hint" className={nameError ? 'pp-admin-warning' : undefined} aria-live="polite">
        {nameError || (creating || !user.loginId ? '한글·영문·숫자로 시작하는 2~32자입니다. 영문 대소문자는 구분하지 않습니다.' :
          renamed ? '다음 로그인에 사용할 아이디 · ' + loginId : '아이디를 바꿔도 기존 의뢰와 평가는 유지됩니다.')}
      </small>
      {orgs.length > 1 ? <label>심사국<select disabled={busy} value={home} onChange={e => {
        setHome(e.target.value);
        setDivision(e.target.value === user.bureau ? user.division : '');
      }}>
        {orgs.map(org => <option key={org.bureau}>{org.bureau}</option>)}
      </select></label> : <label>심사국<input value={home} readOnly disabled /></label>}
      <label>심사과<select required disabled={busy} value={division}
        onChange={e => setDivision(e.target.value)}>
        <option value="">심사과 선택</option>
        {divisions.map(name => <option key={name}>{name}</option>)}
      </select></label>
      {moved && !creating && <small>다음 로그인부터 새 소속으로 자동 연결됩니다.</small>}
    </div>
    <div className="pp-admin-password">
      {!creating && <div className="pp-head">
        <strong>{user.passwordStatus === 'missing' || !user.loginId ? '비밀번호 미설정' : '비밀번호'}</strong>
        <button type="button" className="pp-small" disabled={busy} onClick={() => {
          setReset(!reset); setPassword(''); setShow(false);
        }}>{reset ? '설정 취소' : user.passwordStatus === 'missing' || !user.loginId ? '임시 비밀번호 설정' : '비밀번호 초기화'}</button>
      </div>}
      {reset && <>
        <div className="pp-head">
          <label htmlFor="pp-temporary">임시 비밀번호</label>
          <button type="button" className="pp-small" disabled={busy} onClick={() => {
            setPassword(randomPassword()); setShow(true);
          }}><AppIcon name="refresh" size={16} />자동 생성</button>
        </div>
        <div className="pp-password-field">
          <input type={show ? 'text' : 'password'} id="pp-temporary" required autoComplete="new-password" disabled={busy}
            value={password} onChange={e => setPassword(e.target.value)} maxLength={128} spellCheck={false} />
          <button type="button" aria-label={show ? '비밀번호 숨기기' : '비밀번호 보기'} disabled={busy}
            onClick={() => setShow(!show)}><AppIcon name={show ? 'eye-off' : 'eye'} size={19} /></button>
        </div>
        <small className={password && passwordError(password) ? 'pp-admin-warning' : ''}>{passwordHint} 첫 로그인 때 본인이 변경합니다.</small>
      </>}
    </div>
    {admin && <fieldset disabled={busy}>
      <legend>권한</legend>
      <div className="pp-admin-roles">
        <button type="button" aria-pressed={!frontier} onClick={() => setFrontier(false)}>심사관</button>
        <button type="button" aria-pressed={frontier} onClick={() => setFrontier(true)}>AI 프론티어</button>
      </div>
    </fieldset>}
    {admin && frontier && <fieldset disabled={busy}>
      <legend>담당 심사국 <small>{grants.length}개 선택</small></legend>
      <div className="pp-admin-options">
        {orgs.map(({ bureau: b }) => <label className="pp-check" key={b}>
          <input type="checkbox" name="grant" checked={grants.includes(b)}
            onChange={e => setSelected(e.target.checked ? [...grants, b] : grants.filter(v => v !== b))} />
          {b}{home === b && <small>소속</small>}
        </label>)}
      </div>
      {!grants.length && <p className="pp-admin-warning" role="status">담당 심사국을 한 곳 이상 선택하세요.</p>}
    </fieldset>}
    {warning && <p className="pp-admin-warning" role="status">{warning}</p>}
  </AdminDialog>;
}

type Position = { id: string; scrollTop: number };

function Participation({ accounts, groups, home, division, selectBureau, selectDivision }: {
  accounts: Account[]; groups: string[]; home: string; division: string;
  selectBureau?: (name: string) => void; selectDivision: (name: string) => void;
}) {
  const { busy } = usePortal();
  const heading = useRef<HTMLHeadingElement>(null);
  const { counts, total } = participation(accounts, groups, home ? 'division' : 'bureau');
  const column = home ? '심사과' : '심사국';
  function showBureau(name: string) {
    selectBureau?.(name);
    // The button that opened this level disappears when the table changes.
    requestAnimationFrame(() => heading.current?.focus());
  }
  return <section className="pp-admin-participation">
    <header className="pp-head">
      <div className="pp-row">
        <h2 ref={heading} tabIndex={-1}><AppIcon name="users" size={21} />{home || '전체 심사국'} 참여 인원 <strong>{total.toLocaleString('ko-KR')}명</strong></h2>
        {selectBureau && home && <button type="button" className="pp-small" disabled={busy} onClick={() => showBureau('')}>
          <AppIcon name="arrow-left" size={16} />전체 심사국
        </button>}
      </div>
      <small>활성 계정 기준 · AI 프론티어 포함{selectBureau && ' · 총괄 관리자 제외'}</small>
    </header>
    <table aria-label={column + '별 참여 인원'}>
      <thead><tr><th scope="col">{column}</th><th scope="col">참여 인원</th></tr></thead>
      <tbody>{Array.from(counts, ([group, count]) => {
        const selected = division === group;
        const select = () => home ? selectDivision(selected ? '' : group) : showBureau(group);
        return <tr key={group} onClick={busy ? undefined : select}>
          <th scope="row">
            <button type="button" disabled={busy} aria-pressed={home ? selected : undefined}>
              {group}
              {!home && <span aria-hidden="true" className="pp-chevron pp-chevron-right" />}
              {selected && <span aria-hidden="true" className="pp-tick" />}
            </button>
          </th>
          <td>{count.toLocaleString('ko-KR')}명</td>
        </tr>;
      })}</tbody>
    </table>
  </section>;
}

function Directory({ accounts, orgs, actor, filter, remember, takePosition, onIssued }: {
  onIssued: (rows: IssuedPassword[]) => void;
  accounts: Account[]; orgs: Organization[]; actor: Actor; filter: { keyword: string; role: string; division: string; status: string };
  remember: (value: Position) => void; takePosition: () => Position | null;
}) {
  const { busy } = usePortal();
  const admin = actor.role === 'admin';
  const [editing, edit] = useState<Account>();
  const [issuing, setIssuing] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  // The refreshed directory remounts after saving. Keep the administrator on the edited row.
  useLayoutEffect(() => {
    const saved = takePosition();
    if (!saved || !list.current) return;
    list.current.scrollTop = saved.scrollTop;
    list.current.querySelector<HTMLTableRowElement>('[data-account="' + CSS.escape(saved.id) + '"]')?.focus();
  }, [takePosition]);
  const keyword = filter.keyword.trim().toLowerCase();
  const filtered = accounts.filter(user => (!filter.role || user.role === filter.role) &&
    (!filter.division || user.division === filter.division) &&
    (!filter.status || filter.status === (user.disabledAt ? 'disabled' : 'active') ||
      (!user.disabledAt && user.passwordStatus === filter.status)) &&
    [accountName(user), user.bureau, user.division].some(text => text.toLowerCase().includes(keyword)));
  const locked = (user: Account) => user.id === actor.id || user.role === 'admin' || user.id.startsWith('sample-') ||
    (user.disabledAt && !user.loginId) || (!admin && (user.role !== 'examiner' || !user.loginId));
  const missing = filtered.flatMap(user =>
    user.passwordStatus === 'missing' && user.loginId && !user.disabledAt && !locked(user)
      ? [{ id: user.id, loginId: user.loginId, bureau: user.bureau, division: user.division }] : []);
  return <>
    <div className="pp-admin-count" aria-live="polite">{filtered.length === accounts.length ? '전체 계정 ' : '검색 결과 '}
      <b>{filtered.length}</b>{filtered.length !== accounts.length && ' / ' + accounts.length}개
      {' · 행을 선택하면 아이디와 소속을 수정하거나 비밀번호를 초기화할 수 있습니다.'}
      {accounts.some(user => user.id.startsWith('sample-')) && ' 기본 샘플 계정은 변경할 수 없습니다.'}
    </div>
    {missing.length > 0 && <div className="pp-admin-create pp-head">
      <strong>비밀번호 미설정 {missing.length}명</strong>
      <button type="button" disabled={busy} aria-haspopup="dialog" onClick={() => setIssuing(true)}>
        <AppIcon name="key" size={18} />임시 비밀번호 일괄 발급
      </button>
    </div>}
    {issuing && <AccountBatch orgs={orgs} existing={missing} close={() => setIssuing(false)} onIssued={onIssued} />}
    {filtered.length > 0 ? <div ref={list} className="pp-admin-directory">
      <table aria-label="심사관 목록">
        <thead><tr>
          <th scope="col">아이디</th><th scope="col">심사국</th><th scope="col">심사과</th>
          <th scope="col">권한</th><th scope="col">담당 심사국</th><th scope="col">상태</th>
        </tr></thead>
        <tbody>{filtered.map(user => {
          const readOnly = locked(user);
          const editable = !readOnly && !busy;
          return <tr key={user.id} data-account={readOnly ? undefined : user.id}
            tabIndex={editable ? 0 : undefined} aria-haspopup={editable ? 'dialog' : undefined}
            aria-label={editable ? accountLabel(user) + (user.disabledAt ? ' 계정 활성화' : ' 정보 수정') : undefined}
            onClick={editable ? event => {
              if (window.getSelection()?.type === 'Range') return;
              event.currentTarget.focus({ preventScroll: true });
              edit(user);
            } : undefined}
            onKeyDown={editable ? event => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              if (!event.repeat) edit(user);
            } : undefined}>
            <th scope="row">{accountName(user)}
              {!user.disabledAt && user.passwordStatus && <small className="pp-password-status" data-status={user.passwordStatus}>
                {passwordStates[user.passwordStatus]}
              </small>}
            </th>
            <td>{user.bureau}</td>
            <td>{user.division}</td>
            <td><span className="pp-admin-badge" data-role={user.role}>{roles[user.role].label}</span></td>
            <td>{user.role === 'admin' ? '전체 심사국' : user.frontierBureaus.length
              ? <span><span className="pp-admin-mobile">담당 </span>{user.frontierBureaus.join(', ')}</span>
              : <span className="pp-admin-desktop">—</span>}</td>
            <td><span className="pp-admin-badge" data-role={user.disabledAt ? 'inactive' : 'active'}>
              {user.disabledAt ? '중지' : '활성'}
            </span>{!readOnly && <span className="pp-chevron pp-chevron-right" aria-hidden="true" />}</td>
          </tr>;
        })}</tbody>
      </table>
    </div> : <p className="pp-admin-none">조건에 맞는 계정이 없습니다.</p>}
    {editing && <AccountDialog user={editing} orgs={orgs} admin={admin} onIssued={onIssued} close={saved => {
      if (saved) remember({ id: editing.id, scrollTop: list.current?.scrollTop ?? 0 });
      edit(undefined);
    }} />}
  </>;
}

export function Examiners({ actor }: { actor: Actor }) {
  const { bureau, busy } = usePortal();
  const [adding, setAdding] = useState<'single' | 'batch'>();
  const [issued, setIssued] = useState<IssuedPassword[]>([]);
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
  const [selectedBureau, setSelectedBureau] = useState('');
  const [division, setDivision] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  if (error) return <div role="alert" className="pp-hint pp-alert">{problem(error)} <button onClick={() => retry(n => n + 1)}>다시 시도</button></div>;
  if (!data) return <div className="pp-wait" role="status">불러오는 중</div>;
  const orgs = data.items.filter(org => admin || actor.frontierBureaus.includes(org.bureau));
  const createOrgs = admin ? orgs : orgs.filter(org => org.bureau === bureau);
  const home = admin ? selectedBureau : bureau;
  const bureaus = orgs.map(org => org.bureau);
  const divisions = orgs.find(org => org.bureau === home)?.divisions ?? [];
  function selectBureau(name: string) {
    setSelectedBureau(name);
    setDivision('');
  }
  const visibleRole = (value: string) => admin || value !== 'admin';
  const filters = (
    <div className="pp-admin-filters" data-drill={admin && !!home}>
      <input type="search" aria-label="심사관 검색" placeholder="아이디·심사국·심사과 검색" value={keyword}
        onChange={e => setKeyword(e.target.value)} />
      {admin && <select aria-label="소속 심사국" value={home} onChange={e => selectBureau(e.target.value)}>
        <option value="">전체 심사국</option>
        {bureaus.map(name => <option key={name}>{name}</option>)}
      </select>}
      {home && <select aria-label="소속 심사과" value={division} onChange={e => setDivision(e.target.value)}>
        <option value="">전체 심사과</option>
        {divisions.map(name => <option key={name}>{name}</option>)}
      </select>}
      <select aria-label="권한 필터" value={role} onChange={e => setRole(e.target.value)}>
        <option value="">전체 권한</option>
        {Object.entries(roles).filter(([value]) => visibleRole(value))
          .map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}
      </select>
      <select aria-label="계정 상태" value={status} onChange={e => setStatus(e.target.value)}>
        <option value="">전체 상태</option><option value="active">활성</option><option value="disabled">중지</option>
        {Object.entries(passwordStates).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
    </div>
  );
  const newAccount: Account = {
    id: '', bureau: home || bureau, division, role: 'examiner', frontierBureaus: [],
  };
  return <section className="pp-admin-panel" aria-label="심사관 관리">
    <div className="pp-admin-create pp-head">
      <h2>계정 관리</h2>
      <div className="pp-row">
        <button type="button" disabled={busy} aria-haspopup="dialog" onClick={() => setAdding('batch')}>
          <AppIcon name="users" size={18} />일괄 추가
        </button>
        <button type="button" disabled={busy} aria-haspopup="dialog" className="pp-primary" onClick={() => setAdding('single')}>
          <AppIcon name="plus" size={18} />계정 만들기
        </button>
      </div>
    </div>
    {adding === 'single' && <AccountDialog user={newAccount} orgs={createOrgs} admin={admin}
      close={() => setAdding(undefined)} onIssued={setIssued} />}
    {adding === 'batch' && <AccountBatch orgs={createOrgs} close={() => setAdding(undefined)} onIssued={setIssued} />}
    {issued.length > 0 && <IssuedPasswords rows={issued} close={() => setIssued([])} />}
    <Data<{ items: Account[] }> path="/admin/users?includeDisabled=1">{({ items }) => {
      const accounts = items.filter(user => visibleRole(user.role) && (!home || user.bureau === home));
      return <>
        <Participation accounts={accounts} groups={home ? divisions : bureaus} home={home} division={division}
          selectBureau={admin ? selectBureau : undefined} selectDivision={setDivision} />
        {filters}
        <Directory key={home + '/' + division} accounts={accounts} orgs={orgs} actor={actor} filter={{ keyword, division, role, status }}
          onIssued={setIssued} remember={value => { position.current = value; }} takePosition={takePosition} />
      </>;
    }}</Data>
  </section>;
}
