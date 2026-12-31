import { useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { passwordError } from '@/app/lib/portal/accounts';
import { AdminDialog } from './admin-dialog';
import { BureauPicker, call, Data, Heading, timeText, usePortal } from './common';
import { ApiGuide, downloadPcKit } from './api-guide';
import type { Actor } from './types';

type Key = { id: string; label: string; createdAt: string };
type Issued = Pick<Key, 'id' | 'label'> & { key: string };

export function Accounts() {
  const { bureau, busy, run, refresh, setDirty } = usePortal();
  const [issued, setIssued] = useState<Issued>();
  const [saved, setSaved] = useState('');
  function close() { setIssued(undefined); setSaved(''); setDirty(false); }
  async function getKey() {
    if (issued) return issued.key;
    const next = await call<Issued>(bureau, '/me/api-keys', 'POST', {});
    setIssued(next); setDirty(true); refresh();
    return next.key;
  }
  function download() {
    run(async () => {
      const message = await downloadPcKit(bureau, getKey);
      if (message) {
        setSaved(message);
        setDirty(false);
      }
    });
  }
  return <>
    <Heading title="자동화 API 키" />
    <ApiGuide bureau={bureau}>
      <p><strong>{bureau}</strong> 업무 공간의 주소와 심사국을 자동으로 설정합니다. PC마다 별도 키를 사용하세요.
        <strong> ZIP과 <code>pc-settings.json</code>에 키가 평문으로 저장됩니다. 다른 사람과 공유하거나 AI에 첨부하지 마세요.</strong></p>
      <div className="pp-row">
        <button type="button" className="pp-primary" disabled={busy} onClick={download}>
          <AppIcon name="document-download" size={20} />{issued ? '같은 키로 ZIP 다시 받기' : '새 API 키 발급 및 ZIP 받기'}
        </button>
      </div>
      {issued && <div className="pp-hint pp-issued-key">
        <div className="pp-head">
          <strong>새 API 키 <small>{issued.label}</small></strong>
          <div className="pp-row">
            <button type="button" className="pp-small" disabled={busy} onClick={() => run(async () => {
              try { await navigator.clipboard.writeText(issued.key); } catch { throw new Error('키를 선택해 직접 복사하세요.'); }
            }, 'API 키를 복사했습니다.')}><AppIcon name="copy" size={17} />키 복사</button>
            <button type="button" className="pp-small" disabled={busy} onClick={close}>확인 후 닫기</button>
          </div>
        </div>
        <textarea readOnly aria-label="새 API 키" value={issued.key} onFocus={e => e.target.select()}
          rows={3} spellCheck={false} autoComplete="off" />
        <p>이 키는 ZIP에 자동으로 포함됩니다. 이 화면을 닫으면 포털에서 키 원문을 다시 볼 수 없습니다.</p>
        {saved && <p role="status">{saved}</p>}
      </div>}
    </ApiGuide>
    <section className="pp-card pp-stack">
      <Data<{items: Key[]}> path="/me/api-keys">{({ items }) => <>
        <div className="pp-head"><h2>사용 중인 키 <small>{items.length} / 10</small></h2>
          <div className="pp-row"><small>{bureau} 전용</small><BureauPicker /></div>
        </div>
        {items.map(key => <div key={key.id} className="pp-line">
          <strong>{key.label}</strong><small>{timeText(key.createdAt)} 발급</small>
          <button disabled={busy} className="pp-small pp-danger" aria-label={key.label + ' 폐기'} onClick={() => {
            if (confirm(key.label + '\n\n이 키를 폐기할까요? 연결된 프로그램은 더 이상 접근할 수 없습니다. 진행 중인 작업은 자동 반납되지 않습니다.')) run(async () => {
              await call(bureau, '/me/api-keys/' + key.id, 'DELETE');
              if (issued?.id === key.id) close();
              refresh();
            }, '키를 폐기했습니다.');
          }}>폐기</button>
        </div>)}
      </>}</Data>
    </section>
  </>;
}

function PasswordDialog({ loginId, close }: { loginId: string; close: (saved: boolean) => void }) {
  const { bureau, busy } = usePortal();
  const [password, setPassword] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const issue = next && passwordError(next);
  const confirmationIssue = !issue && confirm && (passwordError(confirm) || (next !== confirm ? '새 비밀번호가 서로 다릅니다.' : ''));
  return <AdminDialog title="비밀번호 변경" changed={!!(password || next || confirm)} close={close} action={{
    label: '비밀번호 변경', success: '비밀번호를 변경했습니다. 새 비밀번호로 로그인하세요.',
    disabled: !password || !next || !confirm || !!issue || !!confirmationIssue,
    submit: () => call(bureau, '/me/password', 'PUT', { password, newPassword: next }),
  }}>
    <input type="hidden" name="loginId" value={loginId} autoComplete="username" />
    <label>현재 비밀번호<input type="password" autoComplete="current-password" data-initial=""
      required disabled={busy} maxLength={128} value={password} onChange={e => setPassword(e.target.value)} /></label>
    <label>새 비밀번호<input type="password" autoComplete="new-password" required disabled={busy}
      value={next} onChange={e => setNext(e.target.value)} aria-invalid={!!issue} aria-describedby={issue ? 'pp-next-error' : undefined} /></label>
    {issue && <small id="pp-next-error" className="pp-admin-warning" role="alert">{issue}</small>}
    <label>새 비밀번호 확인<input type="password" autoComplete="new-password" required disabled={busy}
      value={confirm} onChange={e => setConfirm(e.target.value)} aria-invalid={!!confirmationIssue}
      aria-describedby={confirmationIssue ? 'pp-confirm-error' : undefined} /></label>
    {confirmationIssue && <small id="pp-confirm-error" className="pp-admin-warning" role="alert">{confirmationIssue}</small>}
    <p>변경하면 모든 기기에서 로그아웃됩니다.</p>
  </AdminDialog>;
}

export function Profile({ actor, onSignedOut }: { actor: Actor; onSignedOut: () => void }) {
  const { bureau, bureaus, busy } = usePortal();
  const [editing, setEditing] = useState(false);
  const others = [...new Set([actor.bureau, ...bureaus])].filter(name => name !== bureau);
  return <>
    <Heading title="내 정보" info={actor.loginId ? '아이디 · ' + actor.loginId : '사용자 번호 · ' + actor.id} />
    <section className="pp-card pp-stack">
      <h2>소속</h2>
      <p>{actor.bureau} · {actor.division}</p>
      {actor.role !== 'admin' && <small>소속 변경은 담당 AI 프론티어 또는 총괄 관리자에게 요청하세요.</small>}
      {actor.loginId && actor.role !== 'admin' && <div className="pp-row">
        <button disabled={busy} onClick={() => setEditing(true)} aria-haspopup="dialog">
          <AppIcon name="key" size={18} />비밀번호 변경
        </button>
        {editing && <PasswordDialog loginId={actor.loginId} close={saved => {
          setEditing(false);
          if (saved) onSignedOut();
        }} />}
      </div>}
      {others.length > 0 && <>
        <h3>다른 심사국으로 이동</h3>
        <div className="pp-row">
          {others.map(name => <a key={name} className="pp-text"
            href={'/' + encodeURIComponent(name) + '/portal'}>{name}</a>)}
        </div>
      </>}
    </section>
  </>;
}
