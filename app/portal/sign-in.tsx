import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import AppIcon from '@/app/components/app-icon';
import { SAMPLE_BUREAU } from '@/app/lib/bureaus';
import { call, usePortal } from './common';
import type { Actor, Organization } from './types';

export const roles = {
  examiner: { label: '심사관', icon: 'user' },
  frontier: { label: 'AI 프론티어', icon: 'search' },
  admin: { label: '총괄 관리자', icon: 'shield-user' },
} as const;

type Registration = { needsRegistration: true; loginId: string; organizations: Organization[] };

function Register({ registration, onBack, onSubmit }: {
  registration: Registration;
  onBack: () => void;
  onSubmit: (fields: { bureau: string; division: string; legacyCode?: string }) => void;
}) {
  const { busy } = usePortal();
  const [bureau, setBureau] = useState('');
  const [division, setDivision] = useState('');
  const [linkAccount, setLinkAccount] = useState(false);
  const org = registration.organizations.find(item => item.bureau === bureau);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => { heading.current?.focus(); }, []);

  return <form className="fieldset" autoComplete="off" onSubmit={event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    onSubmit({ bureau, division, legacyCode: linkAccount ? String(fields.get('legacyCode') || '').trim() : undefined });
  }}>
    <h2 tabIndex={-1} ref={heading}>처음 등록</h2>
    <div className="pp-account"><span>아이디</span><strong>{registration.loginId}</strong></div>
    <label>심사국
      <select className={'krds-form-select large' + (bureau ? ' completed' : '')} name="bureau" value={bureau} required disabled={busy} onChange={event => {
        setBureau(event.target.value);
        setDivision('');
      }}>
        <option value="">심사국 선택</option>
        {registration.organizations.map(item => <option key={item.bureau} value={item.bureau}>{item.bureau}</option>)}
      </select>
    </label>
    <label>심사과
      <select className={'krds-form-select large' + (division ? ' completed' : '')} name="division" value={division} required disabled={!org || busy} onChange={event => setDivision(event.target.value)}>
        <option value="">심사과 선택</option>
        {org?.divisions.map(name => <option key={name} value={name}>{name}</option>)}
      </select>
    </label>
    <details onToggle={event => setLinkAccount(event.currentTarget.open)}>
      <summary>기존 계정 연결</summary>
      {linkAccount && <label>기존 개인 접속코드
        <input className="krds-input large" name="legacyCode" type="password" autoComplete="off" maxLength={256} required disabled={busy} pattern=".*\S.*" />
      </label>}
    </details>
    <div className="pp-auth-buttons">
      <button type="button" className="krds-btn large tertiary" onClick={onBack} disabled={busy}><AppIcon name="arrow-left" />이전</button>
      <button type="submit" className="krds-btn large primary" disabled={busy || !bureau || !division}>
        {linkAccount ? '연결 후 로그인' : '등록 후 로그인'}<AppIcon name="arrow-right" />
      </button>
    </div>
  </form>;
}

export default function SignIn({ onAuthenticated, clearNotice }: { onAuthenticated: (me: Actor) => void; clearNotice: () => void }) {
  const { bureau, run, busy } = usePortal();
  const sample = bureau === SAMPLE_BUREAU;
  const [sharedCode, setSharedCode] = useState('');
  const [showCode, setShowCode] = useState(false);
  const [loginId, setLoginId] = useState('');
  const [registration, setRegistration] = useState<Registration>();
  const identifier = useRef<HTMLInputElement>(null);
  const login = (role?: Actor['role']) => run(async () => {
    setShowCode(false);
    const body = role ? { sampleRole: role } : { sharedCode: sharedCode.trim(), loginId: loginId.trim() };
    const response = await call<Actor | Registration>(bureau, '/auth/login', 'POST', body);
    if ('needsRegistration' in response) setRegistration(response);
    else onAuthenticated(response);
  });

  return <div className="pp-welcome">
    <h1 className="pp-service"><span className="pp-brand-mark"><AppIcon name="receipt-search" size={30} /></span>AI 선행기술조사 포털</h1>
    <section className="pp-login pp-stack">
      {registration ? <Register registration={registration} onBack={() => {
        clearNotice();
        setRegistration(undefined);
        requestAnimationFrame(() => identifier.current?.focus());
      }} onSubmit={fields => run(async () => {
        const user = await call<Actor>(bureau, '/auth/register', 'POST', {
          sharedCode: sharedCode.trim(), loginId: registration.loginId, ...fields,
        });
        onAuthenticated(user);
      })} /> : <>
        <div className="pp-head">
          <h2>{sample ? '샘플 로그인' : '로그인'}</h2>
          {sample && <Link className="pp-text" href="/" prefetch={false}><AppIcon name="home" size={18} />포털 홈</Link>}
        </div>
        {sample && <p className="pp-sample"><AppIcon name="info-circle" size={18} />실제 업무 자료와 개인정보를 입력하지 마세요.</p>}
        <form className="fieldset" autoComplete="off" onSubmit={event => { event.preventDefault(); login(); }}>
          <div className="form-group">
            <div className="form-tit pp-code">
              <label htmlFor="pp-shared-code">공유코드</label>
              {sample && <small id="pp-code-hint">샘플용 코드 <code>sample</code></small>}
            </div>
            <div className="form-conts btn-ico-wrap">
              <input id="pp-shared-code" className="krds-input large" type={showCode ? 'text' : 'password'} value={sharedCode}
                required pattern=".*\S.*" disabled={busy} maxLength={256} placeholder="공유코드 입력" spellCheck={false} autoCapitalize="none"
                aria-describedby={sample ? 'pp-code-hint' : undefined} autoComplete="off" onChange={event => setSharedCode(event.target.value)} />
              <button type="button" className="krds-btn medium icon pp-reveal" aria-label={showCode ? '공유코드 숨기기' : '공유코드 보기'}
                disabled={busy} onClick={() => setShowCode(!showCode)}>
                <AppIcon name={showCode ? 'eye-off' : 'eye'} size={24} />
              </button>
            </div>
          </div>
          <div className="form-group">
            <div className="form-tit"><label htmlFor="pp-login-id">아이디</label></div>
            <input id="pp-login-id" className="krds-input large" ref={identifier} value={loginId} onChange={event => setLoginId(event.target.value)}
              required minLength={2} maxLength={32} pattern=".*\S.*" disabled={busy} autoComplete="off" autoCapitalize="none" spellCheck={false}
              placeholder="한글·영문·숫자 등 2~32자" />
          </div>
          <button type="submit" disabled={busy} className="krds-btn large primary">로그인<AppIcon name="arrow-right" size={22} /></button>
        </form>
        {sample && <div className="pp-shortcuts" role="group" aria-labelledby="pp-trial">
          <h3 id="pp-trial">역할별 체험</h3>
          {(Object.keys(roles) as Actor['role'][]).map(role => (
            <button type="button" className="krds-btn medium tertiary pp-role" key={role} disabled={busy} onClick={() => login(role)}>
              <AppIcon name={roles[role].icon} size={22} />{roles[role].label}
            </button>
          ))}
        </div>}
      </>}
    </section>
  </div>;
}
