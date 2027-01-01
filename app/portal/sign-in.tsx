import { useLayoutEffect, useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { SAMPLE_BUREAU } from '@/app/lib/bureaus';
import { passwordError } from '@/app/lib/portal/accounts';
import { call, usePortal, type Run } from './common';
import LoginBackground from './login-background';
import type { Actor } from './types';

export const roles = {
  examiner: { label: '심사관', icon: 'user' },
  frontier: { label: 'AI 프론티어', icon: 'search' },
  admin: { label: '총괄 관리자', icon: 'shield-user' },
} as const;

type Credentials = { loginId: string; password: string };

type Resume = { actor: Actor; bureau: string; run: Run; busy: boolean; exit: () => void };

export default function SignIn({ onAuthenticated, clearNotice, resume }: {
  onAuthenticated: (me: Actor) => void | Promise<void>; clearNotice: () => void; resume?: Resume;
}) {
  const portal = usePortal();
  const { bureau, run, busy } = resume ?? portal;
  const sample = bureau === SAMPLE_BUREAU;
  const [initial, setInitial] = useState<Credentials>();
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [confirmError, setConfirmError] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  useLayoutEffect(() => {
    if (busy || !formRef.current) return;
    if (document.activeElement !== document.body && document.activeElement !== formRef.current.closest('main')) return;
    if (!initial && !error && (resume || !window.matchMedia('(pointer: fine)').matches)) return;
    const input = formRef.current.elements.namedItem(initial ? 'newPassword' : error ? 'password' : 'loginId');
    if (input instanceof HTMLInputElement) {
      input.focus();
      if (error) input.select();
    }
  }, [initial, busy, error, resume]);

  function clearError() {
    clearNotice();
    setConfirmError(false);
    setError('');
  }

  function submit(form: HTMLFormElement) {
    if (busy) return;
    const data = new FormData(form);
    const credentials = initial ?? { loginId: String(data.get('loginId')).trim(), password: String(data.get('password')) };
    const newPassword = initial ? String(data.get('newPassword')) : undefined;
    if (initial) {
      const issue = passwordError(newPassword);
      const confirmation = data.get('confirmPassword');
      const mismatch = passwordError(confirmation) || (newPassword !== confirmation ? '새 비밀번호가 일치하지 않습니다.' : '');
      if (issue || mismatch) {
        setConfirmError(!issue);
        setError(issue || mismatch);
        const input = form.elements.namedItem(issue ? 'newPassword' : 'confirmPassword');
        if (input instanceof HTMLInputElement) { input.focus(); input.select(); }
        return;
      }
    }
    clearError();
    setShow(false);
    run(async () => {
      const result = await call<Actor | { mustChangePassword: true }>(bureau, '/auth/login', 'POST', { ...credentials, newPassword });
      if ('mustChangePassword' in result) setInitial(credentials);
      else return onAuthenticated(result);
    }, undefined, setError);
  }

  const sampleRole = sample && resume && !resume.actor.loginId ? resume.actor.role : undefined;
  const form = <section className="pp-login pp-stack">
      {!resume && <h1 className="pp-service">
        <span className="pp-brand-mark"><AppIcon name="receipt-search" /></span>
        AI 선행기술조사 포털
      </h1>}
      {(initial || resume) && <div className="pp-head">
        <h2>{initial ? '새 비밀번호 설정' : '다시 로그인'}</h2>
        {initial && <button type="button" className="pp-text" disabled={busy} onClick={() => {
          setInitial(undefined); setShow(false); clearError();
        }}>로그인으로 돌아가기</button>}
      </div>}
      {resume && <p>같은 계정으로 다시 로그인하면 작성 중인 내용을 이어갈 수 있습니다.</p>}
      {sample && !resume && !initial && <p className="pp-sample"><AppIcon name="info-circle" size={18} />샘플 화면에 실제 업무 자료와 개인정보를 입력하지 마세요.</p>}
      {sampleRole ? <>
        {error && <div className="pp-hint pp-alert" role="alert">{error}</div>}
        <button type="button" className="krds-btn large primary" disabled={busy} onClick={() => {
          clearError();
          run(async () => onAuthenticated(await call<Actor>(bureau, '/auth/login', 'POST', { sampleRole })), undefined, setError);
        }}>{roles[sampleRole].label}로 다시 로그인</button>
      </> : <form ref={formRef} key={initial ? 'change' : 'login'} className="fieldset" onChange={event => {
        clearError();
        if (initial) {
          const fields = new FormData(event.currentTarget);
          const password = fields.get('newPassword');
          const confirm = fields.get('confirmPassword');
          const issue = password && passwordError(password);
          const confirmation = confirm && passwordError(confirm);
          setConfirmError(!issue && !!confirmation);
          setError(issue || confirmation || '');
        }
      }}
        onSubmit={event => { event.preventDefault(); submit(event.currentTarget); }}>
        {initial ? <>
          <input type="hidden" name="loginId" autoComplete="username" value={initial.loginId} />
          <p>아이디 <strong>{initial.loginId}</strong></p>
        </> : <div className="form-group">
          <div className="form-tit"><label htmlFor="pp-login-id">아이디</label></div>
          <input id="pp-login-id" name="loginId" className="krds-input large" required maxLength={32} pattern=".*\S.*"
            defaultValue={resume?.actor.loginId} readOnly={!!resume} disabled={busy} autoComplete="username" autoCapitalize="none" spellCheck={false} enterKeyHint="next" />
        </div>}
        <div className="form-group">
          <div className="form-tit"><label htmlFor="pp-login-password">{initial ? '새 비밀번호' : '비밀번호'}</label></div>
          <div className="form-conts btn-ico-wrap">
            <input id="pp-login-password" className="krds-input large" name={initial ? 'newPassword' : 'password'}
              type={show ? 'text' : 'password'} required disabled={busy} maxLength={initial ? undefined : 256}
              spellCheck={false} autoCapitalize="none" autoComplete={initial ? 'new-password' : 'current-password'}
              aria-invalid={!!error && !confirmError} aria-describedby={error && !confirmError ? 'pp-login-error' : undefined} />
            <button type="button" className="krds-btn medium icon pp-reveal" aria-label={show ? '비밀번호 숨기기' : '비밀번호 보기'}
              disabled={busy} onClick={() => setShow(!show)}>
              <AppIcon name={show ? 'eye-off' : 'eye'} size={23} />
            </button>
          </div>
        </div>
        {initial && <div className="form-group">
          <div className="form-tit"><label htmlFor="pp-confirm-password">새 비밀번호 확인</label></div>
          <input id="pp-confirm-password" type="password" className="krds-input large" required name="confirmPassword"
            autoComplete="new-password" disabled={busy} aria-invalid={confirmError}
            aria-describedby={confirmError ? 'pp-login-error' : undefined} />
        </div>}
        {error && <div id="pp-login-error" className="pp-hint pp-alert" role="alert">{error}</div>}
        <button type="submit" disabled={busy} className="krds-btn large primary">
          {initial ? '변경 후 로그인' : '로그인'}<AppIcon name="arrow-right" size={22} />
        </button>
      </form>}
      {!resume && !initial && <small className="pp-login-help">계정 발급·비밀번호 초기화 문의 <strong>AI 프론티어 또는 관리자</strong></small>}
      {sample && !resume && !initial && <div className="pp-shortcuts" role="group" aria-labelledby="pp-trial">
        <h2 id="pp-trial">역할별 체험</h2>
        {(Object.keys(roles) as Actor['role'][]).map(role => (
          <button type="button" className="krds-btn medium tertiary pp-role" key={role} disabled={busy}
            onClick={() => run(async () => onAuthenticated(await call<Actor>(bureau, '/auth/login', 'POST', { sampleRole: role })))}>
            <AppIcon name={roles[role].icon} size={22} />{roles[role].label}
          </button>
        ))}
      </div>}
      {resume && <button type="button" disabled={busy} className="pp-text" onClick={resume.exit}>작업 종료</button>}
    </section>;
  if (resume) return form;
  return <div className="pp-welcome">
    {form}
    <LoginBackground />
  </div>;
}
