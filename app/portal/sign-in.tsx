import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import AppIcon from '@/app/components/app-icon';
import { SAMPLE_BUREAU } from '@/app/lib/bureaus';
import { call, usePortal } from './common';
import type { Actor, Organization } from './types';

export const roles = {
  examiner: { label: '심사관', icon: 'document-text' },
  frontier: { label: 'AI 프론티어', icon: 'search' },
  admin: { label: '총괄 관리자', icon: 'chart-square' },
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

  return <form className="pp-stack" autoComplete="off" onSubmit={event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    onSubmit({ bureau, division, legacyCode: linkAccount ? String(fields.get('legacyCode') || '').trim() : undefined });
  }}>
    <h2 tabIndex={-1} ref={heading}>처음 등록</h2>
    <div className="pp-account"><span>아이디</span><strong>{registration.loginId}</strong></div>
    <label>심사국
      <select name="bureau" value={bureau} required disabled={busy} onChange={event => {
        setBureau(event.target.value);
        setDivision('');
      }}>
        <option value="">심사국 선택</option>
        {registration.organizations.map(item => <option key={item.bureau} value={item.bureau}>{item.bureau}</option>)}
      </select>
    </label>
    <label>심사과
      <select name="division" value={division} required disabled={!org || busy} onChange={event => setDivision(event.target.value)}>
        <option value="">심사과 선택</option>
        {org?.divisions.map(name => <option key={name} value={name}>{name}</option>)}
      </select>
    </label>
    <details onToggle={event => setLinkAccount(event.currentTarget.open)}>
      <summary>기존 계정 연결</summary>
      {linkAccount && <label>기존 개인 접속코드
        <input name="legacyCode" type="password" autoComplete="off" maxLength={256} required disabled={busy} pattern=".*\S.*" />
      </label>}
    </details>
    <div className="pp-auth-buttons">
      <button type="button" onClick={onBack} disabled={busy}>이전</button>
      <button type="submit" className="pp-primary" disabled={busy || !bureau || !division}>
        {linkAccount ? '연결 후 로그인' : '등록 후 로그인'}<AppIcon name="arrow-right" />
      </button>
    </div>
  </form>;
}

export default function SignIn({ onAuthenticated, clearNotice }: { onAuthenticated: (me: Actor) => void; clearNotice: () => void }) {
  const { bureau, run, busy } = usePortal();
  const sample = bureau === SAMPLE_BUREAU;
  const [sharedCode, setSharedCode] = useState('');
  const [loginId, setLoginId] = useState('');
  const [registration, setRegistration] = useState<Registration>();
  const identifier = useRef<HTMLInputElement>(null);
  const login = (role?: Actor['role']) => run(async () => {
    const body = role ? { sampleRole: role } : { sharedCode: sharedCode.trim(), loginId: loginId.trim() };
    const response = await call<Actor | Registration>(bureau, '/auth/login', 'POST', body);
    if ('needsRegistration' in response) setRegistration(response);
    else onAuthenticated(response);
  });

  return <div className="pp-welcome">
    <section className="pp-intro">
      <h1>AI 선행기술조사 <br />포털</h1>
      <svg viewBox="0 0 370 140" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
        <path d="M2 70H366M185 0v140" strokeDasharray="3 5" opacity=".4" />
        <g transform="translate(48 26)">
          <rect x="-7" y="6" width="66" height="82" rx="6" fill="#17477a" />
          <path d="M0 4 Q0 0 5 0H46L66 20V77Q66 82 61 82H5Q0 82 0 77Z" fill="#154067" />
          <path d="M46 0V20H66M14 22H32M14 37H51M14 48H51M14 59H38" />
        </g>
        <g transform="translate(185 70)">
          <circle r="55" strokeDasharray="2 6" /><circle r="38" fill="#153e6a" />
          <path d="M-19 4L0 -15L21 5M0 -15V16M-19 4L0 16L21 5" />
          {[[-19,4], [0,-15], [21,5], [0,16]].map(([x,y]) => <circle key={y} cx={x} cy={y} r="5" fill="#8ff4dc"/>)}
        </g>
        <circle cx="296" cy="64" r="31" fill="#154067" /><circle cx="296" cy="64" r="23" strokeDasharray="2 4" />
        <path d="M281 65l10 10 18-22M319 88l25 25" strokeWidth="5" strokeLinecap="round" stroke="#8ff4dc"/>
      </svg>
    </section>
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
          {!sample && <Link className="pp-text" href="/샘플/portal">샘플 체험 <AppIcon name="arrow-right" size={16} /></Link>}
        </div>
        {sample && <p>실제 업무 자료와 개인정보를 입력하지 마세요.</p>}
        <form className="pp-stack" autoComplete="off" onSubmit={event => { event.preventDefault(); login(); }}>
          <div className="pp-code">
            <label htmlFor="pp-shared-code">공유코드</label>
            {sample && <small id="pp-code-hint">샘플용 코드 <code>sample</code></small>}
            <input id="pp-shared-code" type="password" value={sharedCode} required disabled={busy} maxLength={256}
              aria-describedby={sample ? 'pp-code-hint' : undefined} autoComplete="off" onChange={event => setSharedCode(event.target.value)} />
          </div>
          <label>아이디
            <input ref={identifier} value={loginId} onChange={event => setLoginId(event.target.value)}
              required minLength={2} maxLength={32} disabled={busy} autoComplete="off" autoCapitalize="none" spellCheck={false}
              placeholder="한글·영문·숫자 등 2~32자" />
          </label>
          <button type="submit" disabled={busy || !sharedCode.trim() || !loginId.trim()} className="pp-primary">로그인<AppIcon name="arrow-right" /></button>
        </form>
        {sample && <div className="pp-shortcuts" role="group" aria-label="역할별 체험">
          {(Object.keys(roles) as Actor['role'][]).map(role => (
            <button type="button" className="pp-role" key={role} disabled={busy} onClick={() => login(role)}>
              <AppIcon name={roles[role].icon} size={22} />{roles[role].label}
            </button>
          ))}
        </div>}
      </>}
    </section>
  </div>;
}
