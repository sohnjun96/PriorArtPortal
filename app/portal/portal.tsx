'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import AppIcon, { type AppIconName } from '@/app/components/app-icon';
import { ApiError, call, PortalContext, problem, useData } from './common';
import type { Actor, View } from './types';
import { Administration, Accounts, Profile, Statistics } from './management';
import { Jobs, NewRequest, Requests } from './workspace';
import { Deliver, Read } from './reports';
import './portal.css';

const roles = {
  examiner: { label: '심사관', icon: 'document-text', detail: '조사를 의뢰하고 AI별 결과를 평가합니다.' },
  frontier: { label: 'AI 프론티어', icon: 'search', detail: '조사를 맡고 검색 결과를 납품합니다.' },
  admin: { label: '총괄 관리자', icon: 'chart-square', detail: '운영 기준과 사용자 권한을 관리합니다.' },
} as const;

function SignIn({ bureau, onSubmit, busy }: { bureau: string; onSubmit: (body: object) => void; busy: boolean }) {
  const [code, setCode] = useState('');
  const sample = bureau === '샘플';
  const login = <form className="pp-stack" onSubmit={e => { e.preventDefault(); onSubmit({ code: code.trim() }); }}>
    <label>개인 접속코드<input type="password" required autoComplete="current-password" placeholder="발급받은 코드를 입력하세요" value={code} onChange={e => setCode(e.target.value)} /></label>
    <button disabled={busy || !code.trim()} className="pp-primary">로그인<AppIcon name="arrow-right" /></button>
  </form>;
  return <div className="pp-welcome">
    <section className="pp-intro">
      <div className="pp-eyebrow">{bureau} · {sample ? '체험 공간' : '업무 공간'}</div>
      <h1>AI 선행기술조사 <br />포털</h1>
      <p>조사할 청구항을 선택하고,<br />AI별 선행문헌과 보고서를 확인하세요.</p>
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
      <h2>{sample ? '어떤 역할로 체험할까요?' : '업무 공간 로그인'}</h2>
      {sample ? <>
        <p>샘플은 함께 쓰는 연습 공간입니다. 실제 업무 자료와 개인정보를 입력하지 마세요.</p>
        {(Object.keys(roles) as Actor['role'][]).map(role => (
          <button className="pp-role" key={role} disabled={busy} onClick={() => onSubmit({ sampleRole: role })}>
            <span><AppIcon name={roles[role].icon} size={23} /></span>
            <span><strong>{roles[role].label}</strong><small>{roles[role].detail}</small></span><AppIcon name="arrow-right" />
          </button>
        ))}
        <details><summary>발급받은 접속코드로 로그인</summary>{login}</details>
      </> : <>
        <p>관리자가 발급한 개인 접속코드로 로그인하세요.</p>{login}
        <details><summary>접속코드가 없으신가요?</summary><p>담당 관리자에게 코드 발급을 요청하세요. 최초 관리자 코드는 Pages의 PORTAL_ADMIN_CODE에 설정합니다.</p></details>
        <Link className="pp-text" href="/샘플/portal">샘플로 먼저 체험하기 <AppIcon name="arrow-right" size={16} /></Link>
      </>}
    </section>
  </div>;
}

export default function Portal({ bureau }: { bureau: string }) {
  const [session, setSession] = useState(0);
  const { data: actor, error } = useData<Actor>(bureau, '/me', session);
  const [view, setView] = useState<View>({ page: 'requests' });
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const unsaved = useRef(false);
  const setDirty = (dirty: boolean) => { unsaved.current = dirty; };
  const discard = () => {
    if (unsaved.current && !confirm('저장하지 않은 내용이 사라집니다. 이동할까요?')) return false;
    setDirty(false);
    return true;
  };
  const [notice, setNotice] = useState<{ text: string; failed: boolean }>();
  const main = useRef<HTMLElement>(null);
  const go = (next: View) => {
    if (!discard()) return;
    setNotice(undefined);
    setView(next);
    main.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  };
  const refresh = () => setRevision(value => value + 1);
  const reload = () => setSession(value => value + 1);
  const run = async (action: () => Promise<void>, success?: string) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setNotice(undefined);
    try {
      await action();
      if (success) setNotice({ text: success, failed: false });
    } catch (e) {
      const expired = e instanceof ApiError && e.status === 401 && actor;
      if (expired && !unsaved.current) reload();
      setNotice({ text: expired && unsaved.current ? '로그인 시간이 지났습니다. 작성 내용을 따로 보관하고 다시 로그인하세요.' : problem(e), failed: true });
    } finally { pending.current = false; setBusy(false); }
  };

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (unsaved.current) {
        event.preventDefault();
        event.returnValue = true;
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  useEffect(() => {
    if (!notice || notice.failed) return;
    const t = window.setTimeout(() => setNotice(undefined), 5000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const signIn = (body: object) => run(async () => {
    const me = await call<Actor>(bureau, '/auth/login', 'POST', body);
    go({ page: me.role === 'frontier' ? 'jobs' : me.role === 'admin' ? 'admin' : 'requests' });
    reload();
  });
  const signOut = () => discard() && run(async () => {
    await call(bureau, '/auth/logout', 'POST', {});
    go({ page: 'requests' });
    reload();
  });

  let page: ReactNode;
  const tabs: { view: View; label: string; icon: AppIconName }[] = [];
  if (!actor) {
    if (!error) page = <div role="status" className="pp-wait">접속 정보를 확인하고 있습니다.</div>;
    else if (error instanceof ApiError && error.status === 401) page = <SignIn bureau={bureau} onSubmit={signIn} busy={busy} />;
    else page = <div className="pp-hint pp-alert" role="alert">{problem(error)} <button onClick={reload}>다시 시도</button> <button onClick={signOut}>로그아웃</button></div>;
  } else {
    const assigned = actor.role === 'admin' || actor.frontierBureaus.includes(bureau);
    tabs.push({ view: { page: 'requests' }, label: '내 의뢰', icon: 'clipboard-list' });
    if (assigned) tabs.push(
      { view: { page: 'jobs' }, label: '조사 작업', icon: 'search' },
      { view: { page: 'stats' }, label: '통계', icon: 'chart-square' },
      { view: { page: 'keys' }, label: 'API 키', icon: 'cpu' },
    );
    if (actor.role === 'admin') tabs.push({ view: { page: 'admin' }, label: '운영 관리', icon: 'users' });
    tabs.push({ view: { page: 'profile' }, label: '내 정보', icon: 'hierarchy' });
    switch (view.page) {
      case 'lookup': page = <NewRequest go={go} />; break;
      case 'jobs': page = <Jobs go={go} actor={actor} />; break;
      case 'read': page = <Read view={view} go={go} />; break;
      case 'deliver': page = <Deliver view={view} go={go} />; break;
      case 'stats': page = <Statistics actor={actor} />; break;
      case 'admin': page = <Administration />; break;
      case 'keys': page = <Accounts />; break;
      case 'profile': page = <Profile actor={actor} reload={reload} />; break;
      default: page = <Requests go={go} canRequest={actor.bureau === bureau || actor.role === 'admin'} />;
    }
  }
  const active = view.page === 'lookup' ? 'requests' : view.page === 'read' ? view.from : view.page === 'deliver' ? 'jobs' : view.page;
  return <PortalContext.Provider value={{ bureau, run, busy, revision, refresh, setDirty, discard }}>
    <div className="pp">
      <a href="#pp-main" className="skip-link">본문 바로가기</a>
      <header className="pp-header"><div className="pp-inner">
        <Link href="/" className="pp-brand" onClick={e => { if (busy || !discard()) e.preventDefault(); }}><span>AI</span>선행기술조사 포털</Link>
        <div className="pp-user">
          <b>{bureau}</b>
          {actor && <><span>{roles[actor.role].label}</span><button className="pp-small" onClick={signOut} disabled={busy}>{bureau === '샘플' ? '역할 변경' : '로그아웃'}</button></>}
          {!actor && <Link className="pp-text" href="/">심사국 선택</Link>}
        </div>
      </div></header>
      {actor && <nav aria-label="조사 포털"><div className="pp-inner">
        {tabs.map(t => <button key={t.label} aria-current={active === t.view.page ? 'page' : undefined} onClick={() => go(t.view)} disabled={busy}>
          <AppIcon name={t.icon} size={19} />{t.label}
        </button>)}
      </div></nav>}
      <main className="pp-inner" id="pp-main" tabIndex={-1} ref={main}>
        {actor && bureau === '샘플' && <aside className="pp-sample"><AppIcon name="info-circle" size={17}/>공용 샘플입니다. 가상 자료로만 체험해 주세요.</aside>}
        {page}
      </main>
      {(busy || notice) && <aside className={'pp-message' + (notice?.failed ? ' is-error' : '')} role={notice?.failed ? 'alert' : 'status'}>
        {busy ? '처리하고 있습니다.' : notice?.text}
        {notice && <button aria-label="알림 닫기" onClick={() => setNotice(undefined)}><AppIcon name="x" size={19} /></button>}
      </aside>}
    </div>
  </PortalContext.Provider>;
}
