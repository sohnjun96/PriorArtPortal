import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import AppIcon from '@/app/components/app-icon';
import { SAMPLE_BUREAU } from '@/app/lib/bureaus';
import { ApiError, call, problem, usePortal } from './common';
import type { Actor, Organization } from './types';

export const roles = {
  examiner: { label: '심사관', icon: 'user' },
  frontier: { label: 'AI 프론티어', icon: 'search' },
  admin: { label: '총괄 관리자', icon: 'shield-user' },
} as const;

type CodeCheck = { organizations: Organization[] };
type Registration = { needsRegistration: true; loginId: string };

export default function SignIn({ onAuthenticated, clearNotice }: { onAuthenticated: (me: Actor) => void; clearNotice: () => void }) {
  const { bureau, run, busy } = usePortal();
  const sample = bureau === SAMPLE_BUREAU;
  const [sharedCode, setSharedCode] = useState('');
  const [showCode, setShowCode] = useState(false);
  const [checking, setChecking] = useState(false);
  const [codeError, setCodeError] = useState('');
  const [organizations, setOrganizations] = useState<Organization[]>();
  const [selectedBureau, setSelectedBureau] = useState('');
  const [division, setDivision] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loginId, setLoginId] = useState('');
  const [registering, setRegistering] = useState(false);
  const [linkAccount, setLinkAccount] = useState(false);
  const pending = useRef<Promise<CodeCheck> | null>(null);
  const codeField = useRef<HTMLInputElement>(null);
  const bureauField = useRef<HTMLSelectElement>(null);
  const identifier = useRef<HTMLInputElement>(null);
  const code = sharedCode.trim();
  const step = !organizations ? 0 : division ? 2 : 1;
  const org = organizations?.find(item => item.bureau === selectedBureau);

  const checkCode = useCallback(async () => {
    if (!code || pending.current) return;
    const request = call<CodeCheck>(bureau, '/auth/check-code', 'POST', { sharedCode: code });
    pending.current = request;
    setChecking(true);
    try {
      const result = await request;
      if (pending.current !== request) return;
      setShowCode(false);
      setCodeError('');
      setOrganizations(result.organizations);
    } catch (error) {
      if (pending.current !== request) return;
      setCodeError(error instanceof ApiError && error.status === 401 ? '공유코드를 확인해 주세요.' : problem(error));
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setChecking(false);
      }
    }
  }, [bureau, code]);

  useEffect(() => {
    if (busy || organizations || codeError || code.length < 6) return;
    const timer = window.setTimeout(checkCode, 700);
    return () => window.clearTimeout(timer);
  }, [busy, organizations, codeError, code, checkCode]);

  useEffect(() => { if (organizations) bureauField.current?.focus(); }, [organizations]);
  useEffect(() => { if (division) identifier.current?.focus(); }, [division]);

  function editId(value: string) {
    clearNotice();
    setLoginError('');
    setLoginId(value);
    setRegistering(false);
    setLinkAccount(false);
  }

  function editCode(value: string) {
    setSharedCode(value);
    if (value.trim() === code) return;
    // A response for an earlier value must never reveal the next fields.
    pending.current = null;
    setChecking(false);
    setCodeError('');
    clearNotice();
  }

  function resetCode() {
    editCode('');
    setOrganizations(undefined);
    setSelectedBureau('');
    setDivision('');
    editId('');
    requestAnimationFrame(() => codeField.current?.focus());
  }

  function submit(form: HTMLFormElement) {
    if (busy) return;
    if (!organizations) return checkCode();
    if (!org || !division) return;
    const body = { sharedCode: code, bureau: org.bureau, division, loginId: loginId.trim() };
    const legacyCode = linkAccount ? String(new FormData(form).get('legacyCode') || '').trim() : undefined;
    setLoginError('');
    run(async () => {
      if (registering) {
        try {
          onAuthenticated(await call<Actor>(bureau, '/auth/register', 'POST', { ...body, legacyCode }));
        } catch (error) {
          if (error instanceof ApiError && error.status === 409) editId(loginId);
          throw error;
        }
        return;
      }
      const response = await call<Actor | Registration>(bureau, '/auth/login', 'POST', body);
      if ('needsRegistration' in response) {
        setLoginId(response.loginId);
        setRegistering(true);
      } else onAuthenticated(response);
    }, undefined, setLoginError);
  }

  return <div className="pp-welcome">
    <h1 className="pp-service"><span className="pp-brand-mark"><AppIcon name="receipt-search" size={30} /></span>AI 선행기술조사 포털</h1>
    <section className="pp-login pp-stack">
      <div className="pp-head">
        <h2>{sample ? '샘플 로그인' : '로그인'}</h2>
        {sample && <Link className="pp-text" href="/" prefetch={false}><AppIcon name="home" size={18} />포털 홈</Link>}
      </div>
      {sample && <p className="pp-sample"><AppIcon name="info-circle" size={18} />실제 업무 자료와 개인정보를 입력하지 마세요.</p>}
      <ol className="pp-login-steps" aria-label="로그인 단계">
        {['공유코드', '소속 선택', '아이디'].map((label, i) =>
          <li key={label} aria-current={i === step ? 'step' : undefined} data-done={step > i}>
            <span aria-hidden="true">{i < step ? <span className="pp-tick" /> : i + 1}</span>{label}
          </li>)}
      </ol>
      <form className="fieldset" autoComplete="off" onSubmit={event => { event.preventDefault(); submit(event.currentTarget); }}>
        {!organizations ? <>
          <div className="form-group">
            <div className="form-tit pp-code">
              <label htmlFor="pp-shared-code">공유코드</label>
              {sample && <small id="pp-code-hint">샘플용 코드 <code>sample</code></small>}
            </div>
            <div className="form-conts btn-ico-wrap">
              <input id="pp-shared-code" className="krds-input large" ref={codeField} type={showCode ? 'text' : 'password'} value={sharedCode}
                required pattern=".*\S.*" disabled={busy} maxLength={256} spellCheck={false} autoCapitalize="none"
                aria-invalid={!!codeError} aria-describedby={codeError ? 'pp-code-error' : sample ? 'pp-code-hint' : undefined}
                autoComplete="off" enterKeyHint="next" onChange={event => editCode(event.target.value)} />
              <button type="button" className="krds-btn medium icon pp-reveal" aria-label={showCode ? '공유코드 숨기기' : '공유코드 보기'}
                disabled={busy} onClick={() => setShowCode(!showCode)}>
                <AppIcon name={showCode ? 'eye-off' : 'eye'} size={24} />
              </button>
            </div>
            {codeError && <span id="pp-code-error" role="alert">{codeError}</span>}
          </div>
          <button type="submit" className="krds-btn large primary" disabled={busy || checking || !code}>
            {checking ? '확인 중' : '다음'}<AppIcon name="arrow-right" size={22} />
          </button>
        </> : <>
          <div className="pp-verified-code">
            <strong role="status">공유코드 확인 완료</strong>
            <button type="button" className="krds-btn small tertiary" disabled={busy} aria-label="공유코드 변경" onClick={resetCode}>변경</button>
          </div>
          <div className="pp-login-org">
            <label>심사국
              <select className={'krds-form-select large' + (org ? ' completed' : '')} name="bureau" ref={bureauField}
                value={selectedBureau} required disabled={busy} onChange={event => {
                  setSelectedBureau(event.target.value);
                  setDivision('');
                  editId('');
                }}>
                <option value="">선택</option>
                {organizations.map(item => <option key={item.bureau} value={item.bureau}>{item.bureau}</option>)}
              </select>
            </label>
            <label>심사과
              <select className={'krds-form-select large' + (division ? ' completed' : '')} name="division"
                value={division} required disabled={!org || busy} onChange={event => { setDivision(event.target.value); editId(''); }}>
                <option value="">선택</option>
                {org?.divisions.map(name => <option key={name} value={name}>{name}</option>)}
              </select>
            </label>
          </div>
          {org && division && <>
            <div className="form-group">
              <div className="form-tit pp-code">
                <label htmlFor="pp-login-id">아이디</label>
                {registering && <strong role="status">새 아이디</strong>}
              </div>
              <input id="pp-login-id" className="krds-input large" ref={identifier} value={loginId} onChange={event => editId(event.target.value)}
                required minLength={2} maxLength={32} pattern=".*\S.*" disabled={busy} autoComplete="off" autoCapitalize="none" spellCheck={false}
                placeholder="2~32자" aria-describedby={loginError ? 'pp-id-error' : undefined} />
            </div>
            {registering && <div className="pp-login-link">
              <label className="pp-check">
                <input type="checkbox" checked={linkAccount} disabled={busy} onChange={event => {
                  clearNotice();
                  setLoginError('');
                  setLinkAccount(event.target.checked);
                }} />기존 계정 연결
              </label>
              {linkAccount && <label>기존 개인 접속코드
                <input className="krds-input large" name="legacyCode" type="password" autoComplete="off"
                  maxLength={256} required disabled={busy} pattern=".*\S.*" onChange={() => { setLoginError(''); clearNotice(); }} />
              </label>}
            </div>}
            {loginError && <div id="pp-id-error" className="pp-hint pp-alert" role="alert">{loginError}</div>}
            <button type="submit" disabled={busy || !loginId.trim()} className="krds-btn large primary">
              {registering ? (linkAccount ? '연결 후 로그인' : '등록 후 로그인') : '로그인'}<AppIcon name="arrow-right" size={22} />
            </button>
          </>}
        </>}
      </form>
      {sample && <div className="pp-shortcuts" role="group" aria-labelledby="pp-trial">
        <h3 id="pp-trial">역할별 체험</h3>
        {(Object.keys(roles) as Actor['role'][]).map(role => (
          <button type="button" className="krds-btn medium tertiary pp-role" key={role} disabled={busy}
            onClick={() => run(async () => onAuthenticated(await call<Actor>(bureau, '/auth/login', 'POST', { sampleRole: role })))}>
            <AppIcon name={roles[role].icon} size={22} />{roles[role].label}
          </button>
        ))}
      </div>}
    </section>
  </div>;
}
