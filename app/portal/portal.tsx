'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import AppIcon, { type AppIconName } from '@/app/components/app-icon';
import { bureauPath, parseBureau, PUBLIC_BUREAUS, SAMPLE_BUREAU } from '@/app/lib/bureaus';
import SignIn, { roles } from './sign-in';
import { ApiError, call, PortalContext, problem, useData } from './common';
import type { Actor, View } from './types';
import { Administration, Accounts, Profile, Statistics } from './management';
import { Jobs, NewRequest, Requests } from './workspace';
import { Deliver, Read } from './reports';

function defaultView(actor: Actor | undefined, bureau: string): View {
  if (actor?.role === 'admin') return { page: 'admin' };
  if (actor?.frontierBureaus.includes(bureau)) return { page: 'jobs' };
  return { page: 'requests' };
}

function loginDestination(bureau: string, actor: Actor) {
  const target = parseBureau(actor.bureau);
  if (!target || target === '평가' || (target === SAMPLE_BUREAU) !== (bureau === SAMPLE_BUREAU)) return null;
  if (bureau === target || (bureau !== 'portal' && (actor.role === 'admin' || actor.frontierBureaus.includes(bureau)))) return '';
  return bureauPath(target) + '/portal';
}

export default function Portal({ bureau }: { bureau: string }) {
  const [session, setSession] = useState(0);
  const { data: identity, error } = useData<Actor>(bureau, '/me', session);
  const destination = identity ? loginDestination(bureau, identity) : '';
  const actor = destination === '' ? identity : undefined;
  const [selection, setView] = useState<View>();
  const view = selection ?? defaultView(actor, bureau);
  useEffect(() => {
    if (destination) window.location.replace(destination);
  }, [destination]);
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

  const signIn = (me: Actor) => {
    const next = loginDestination(bureau, me);
    if (next === null) throw new Error('소속 심사국을 확인해 주세요.');
    if (next) return window.location.replace(next);
    go(defaultView(me, bureau));
    reload();
  };
  const signOut = () => discard() && run(async () => {
    await call(bureau, '/auth/logout', 'POST', {});
    go({ page: 'requests' });
    reload();
  });

  let page: ReactNode;
  const tabs: { view: View; label: string; icon: AppIconName }[] = [];
  if (!actor) {
    if (destination === null) page = <div role="alert" className="pp-hint pp-alert">소속 심사국을 확인해 주세요. <button onClick={signOut}>로그아웃</button></div>;
    else if (!error) page = <div role="status" className="pp-wait">접속 정보를 확인하고 있습니다.</div>;
    else if (error instanceof ApiError && error.status === 401) page = <SignIn onAuthenticated={signIn} clearNotice={() => setNotice(undefined)} />;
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
          {bureau !== 'portal' && <b>{bureau === SAMPLE_BUREAU ? '공용 샘플' : bureau}</b>}
          {actor && <>
            {actor.loginId && <strong>{actor.loginId}</strong>}
            <span>{roles[actor.role].label}</span>
            <button className="pp-small" onClick={signOut} disabled={busy}>
              {bureau === SAMPLE_BUREAU && !actor.loginId ? '역할 변경' : '로그아웃'}
            </button>
          </>}
          {!actor && bureau !== 'portal' && <Link className="pp-text" href="/">포털 홈</Link>}
        </div>
      </div></header>
      {actor && <nav aria-label="조사 포털"><div className="pp-inner">
        {tabs.map(t => <button key={t.label} aria-current={active === t.view.page ? 'page' : undefined} onClick={() => go(t.view)} disabled={busy}>
          <AppIcon name={t.icon} size={19} />{t.label}
        </button>)}
      </div></nav>}
      <main className="pp-inner" id="pp-main" tabIndex={-1} ref={main}>
        {actor && bureau === '샘플' && ['lookup', 'deliver', 'read', 'keys', 'admin'].includes(view.page) &&
          <aside className="pp-sample"><AppIcon name="info-circle" size={17}/>실제 업무 자료와 개인정보를 입력하지 마세요.</aside>}
        {page}
        {bureau !== SAMPLE_BUREAU && !destination && <details className="bureau-legacy">
          <summary>기존 월별 평가 업무</summary>
          <nav aria-label="기존 월별 평가">
            {([...PUBLIC_BUREAUS, SAMPLE_BUREAU] as const).map(name => <a key={name} href={bureauPath(name)}
              onClick={e => { if (busy || !discard()) e.preventDefault(); }}>{name}</a>)}
          </nav>
        </details>}
      </main>
      {(busy || notice) && <aside className={'pp-message' + (notice?.failed ? ' is-error' : '')} role={notice?.failed ? 'alert' : 'status'}>
        {busy ? '처리하고 있습니다.' : notice?.text}
        {notice && <button aria-label="알림 닫기" onClick={() => setNotice(undefined)}><AppIcon name="x" size={19} /></button>}
      </aside>}
    </div>
  </PortalContext.Provider>;
}
