import { useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { SAMPLE_BUREAU } from '@/app/lib/bureaus';
import { passwordError } from '@/app/lib/portal/accounts';
import { call, usePortal } from './common';
import LoginBackground from './login-background';
import type { Actor } from './types';

export const roles = {
  examiner: { label: '심사관', icon: 'user' },
  frontier: { label: 'AI 프론티어', icon: 'search' },
  admin: { label: '총괄 관리자', icon: 'shield-user' },
} as const;

type Credentials = { loginId: string; password: string };

export default function SignIn({ onAuthenticated, clearNotice }: { onAuthenticated: (me: Actor) => void; clearNotice: () => void }) {
  const { bureau, run, busy } = usePortal();
  const sample = bureau === SAMPLE_BUREAU;
  const [initial, setInitial] = useState<Credentials>();
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');

  function clearError() {
    clearNotice();
    setError('');
  }

  function submit(form: HTMLFormElement) {
    if (busy) return;
    const data = new FormData(form);
    const credentials = initial ?? { loginId: String(data.get('loginId')).trim(), password: String(data.get('password')) };
    const newPassword = initial ? String(data.get('newPassword')) : undefined;
    if (initial) {
      const issue = passwordError(newPassword);
      if (issue) return setError(issue);
      if (newPassword !== data.get('confirmPassword')) return setError('새 비밀번호가 서로 다릅니다.');
    }
    clearError();
    setShow(false);
    run(async () => {
      const result = await call<Actor | { mustChangePassword: true }>(bureau, '/auth/login', 'POST', { ...credentials, newPassword });
      if ('mustChangePassword' in result) setInitial(credentials);
      else onAuthenticated(result);
    }, undefined, setError);
  }

  return <div className="pp-welcome">
    <h1 className="pp-service"><span className="pp-brand-mark"><AppIcon name="receipt-search" size={30} /></span>AI 선행기술조사 포털</h1>
    <section className="pp-login pp-stack">
      <div className="pp-head">
        <h2>{initial ? '새 비밀번호 설정' : sample ? '샘플 로그인' : '로그인'}</h2>
        {initial && <button type="button" className="pp-text" disabled={busy} onClick={() => {
          setInitial(undefined); setShow(false); clearError();
        }}>로그인으로 돌아가기</button>}
      </div>
      {sample && !initial && <p className="pp-sample"><AppIcon name="info-circle" size={18} />실제 업무 자료와 개인정보를 입력하지 마세요.</p>}
      <form key={initial ? 'change' : 'login'} className="fieldset" onChange={event => {
        clearError();
        if (initial) {
          const fields = new FormData(event.currentTarget);
          const password = fields.get('newPassword');
          const confirm = fields.get('confirmPassword');
          setError((password && passwordError(password)) || (confirm && passwordError(confirm)) || '');
        }
      }}
        onSubmit={event => { event.preventDefault(); submit(event.currentTarget); }}>
        {initial ? <>
          <input type="hidden" name="loginId" autoComplete="username" value={initial.loginId} />
          <p><strong>{initial.loginId}</strong>님, 임시 비밀번호를 개인 비밀번호로 바꿔 주세요.</p>
        </> : <div className="form-group">
          <div className="form-tit"><label htmlFor="pp-login-id">아이디</label></div>
          <input id="pp-login-id" name="loginId" className="krds-input large" required maxLength={32} pattern=".*\S.*"
            disabled={busy} autoComplete="username" autoCapitalize="none" spellCheck={false} enterKeyHint="next" />
        </div>}
        <div className="form-group">
          <div className="form-tit"><label htmlFor="pp-login-password">{initial ? '새 비밀번호' : '비밀번호'}</label></div>
          <div className="form-conts btn-ico-wrap">
            <input id="pp-login-password" className="krds-input large" name={initial ? 'newPassword' : 'password'}
              type={show ? 'text' : 'password'} required disabled={busy} maxLength={initial ? undefined : 256}
              spellCheck={false} autoCapitalize="none" autoComplete={initial ? 'new-password' : 'current-password'}
              aria-describedby={error ? 'pp-login-error' : undefined} />
            <button type="button" className="krds-btn medium icon pp-reveal" aria-label={show ? '비밀번호 숨기기' : '비밀번호 보기'}
              disabled={busy} onClick={() => setShow(!show)}>
              <AppIcon name={show ? 'eye-off' : 'eye'} size={23} />
            </button>
          </div>
        </div>
        {initial && <div className="form-group">
          <div className="form-tit"><label htmlFor="pp-confirm-password">새 비밀번호 확인</label></div>
          <input id="pp-confirm-password" type="password" className="krds-input large" required name="confirmPassword"
            autoComplete="new-password" disabled={busy} aria-describedby={error ? 'pp-login-error' : undefined} />
        </div>}
        {error && <div id="pp-login-error" className="pp-hint pp-alert" role="alert">{error}</div>}
        <button type="submit" disabled={busy} className="krds-btn large primary">
          {initial ? '변경 후 로그인' : '로그인'}<AppIcon name="arrow-right" size={22} />
        </button>
      </form>
      {!initial && <small className="pp-login-help">계정 발급과 비밀번호 초기화는 AI 프론티어 또는 관리자에게 요청하세요.</small>}
      {sample && !initial && <div className="pp-shortcuts" role="group" aria-labelledby="pp-trial">
        <h3 id="pp-trial">역할별 체험</h3>
        {(Object.keys(roles) as Actor['role'][]).map(role => (
          <button type="button" className="krds-btn medium tertiary pp-role" key={role} disabled={busy}
            onClick={() => run(async () => onAuthenticated(await call<Actor>(bureau, '/auth/login', 'POST', { sampleRole: role })))}>
            <AppIcon name={roles[role].icon} size={22} />{roles[role].label}
          </button>
        ))}
      </div>}
    </section>
    <LoginBackground />
  </div>;
}
