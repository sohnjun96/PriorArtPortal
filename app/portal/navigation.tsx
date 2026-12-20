import { useRef, useSyncExternalStore, type MouseEvent } from 'react';
import Link from 'next/link';
import AppIcon, { type AppIconName } from '@/app/components/app-icon';
import { bureauPath, PUBLIC_BUREAUS, SAMPLE_BUREAU } from '@/app/lib/bureaus';
import { usePortal } from './common';
import { roles } from './sign-in';
import type { Actor, Go, View } from './types';

const compactMenu = '(max-width: 1023px)';
function watchWidth(notify: () => void) {
  const media = window.matchMedia(compactMenu);
  media.addEventListener('change', notify);
  return () => media.removeEventListener('change', notify);
}
const isCompact = () => window.matchMedia(compactMenu).matches;
const desktop = () => false;

type MenuItem = { page: Exclude<View['page'], 'read' | 'deliver' | 'lookup'>; label: string; icon: AppIconName };

function workMenu(actor: Actor, bureau: string) {
  const items: MenuItem[] = [{ page: 'requests', label: '내 의뢰', icon: 'clipboard-list' }];
  if (actor.role === 'admin' || actor.frontierBureaus.includes(bureau)) items.push(
    { page: 'jobs', label: '조사 작업', icon: 'search' },
    { page: 'stats', label: '통계', icon: 'chart-square' },
    { page: 'keys', label: 'API 키', icon: 'cpu' },
  );
  if (actor.role === 'admin') items.push({ page: 'admin', label: '운영 관리', icon: 'users' });
  items.push({ page: 'profile', label: '내 정보', icon: 'hierarchy' });
  return items;
}

export default function Navigation({ actor, view, go, signOut }: {
  actor?: Actor; view: View; go: Go; signOut: () => void;
}) {
  const { bureau, busy, discard } = usePortal();
  const drawer = useRef<HTMLDialogElement>(null);
  const compact = useSyncExternalStore(watchWidth, isCompact, desktop);
  const sample = bureau === SAMPLE_BUREAU;
  const role = actor && roles[actor.role].label;
  const active = view.page === 'lookup' ? 'requests' : view.page === 'read' ? view.from : view.page === 'deliver' ? 'jobs' : view.page;
  const open = () => {
    drawer.current?.showModal();
    drawer.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
  };
  const close = () => drawer.current?.close();
  const leave = (event: MouseEvent<HTMLAnchorElement>) => {
    if (busy || !discard()) event.preventDefault();
    else close();
  };
  const brand = <Link href="/" prefetch={false} className="pp-brand" onClick={leave}>
    <span className="pp-brand-mark" aria-hidden="true">AI</span>
    <span><strong>AI 선행기술조사 포털</strong>
      {bureau !== 'portal' && <small>{sample ? '공용 샘플' : bureau}</small>}
    </span>
  </Link>;
  const content = <>
    <div className="pp-side-top">
      {brand}
      {compact && <button className="pp-menu-toggle" aria-label="메뉴 닫기" onClick={close}><AppIcon name="x" size={24} /></button>}
    </div>
    <nav className="pp-nav" aria-label="조사 포털">
      <span className="pp-side-label">{actor ? '업무 메뉴' : '포털 메뉴'}</span>
      {actor ? workMenu(actor, bureau).map(item =>
        <button key={item.page} className="pp-nav-item" aria-current={active === item.page ? 'page' : undefined}
          onClick={() => { close(); go({ page: item.page }); }} disabled={busy}>
          <AppIcon name={item.icon} size={24} />{item.label}
        </button>
      ) : <>
        <a className="pp-nav-item" href={sample ? '/' : '#pp-main'} aria-current={sample ? undefined : 'page'} onClick={leave}>
          <AppIcon name="users" size={24} />{sample ? '포털 홈' : '로그인'}
        </a>
        <a className="pp-nav-item" href={sample ? '#pp-main' : bureauPath(SAMPLE_BUREAU) + '/portal'}
          aria-current={sample ? 'page' : undefined} onClick={leave}>
          <AppIcon name="book-open" size={24} />샘플 체험
        </a>
      </>}
    </nav>
    {(!sample || actor) && <div className="pp-side-tools">
      {!sample && <details className="pp-legacy">
        <summary><AppIcon name="calendar" size={22} />기존 월별 평가 업무<AppIcon name="arrow-right" size={17} /></summary>
        <nav aria-label="기존 월별 평가">
          {([...PUBLIC_BUREAUS, SAMPLE_BUREAU] as const).map(name =>
            <a key={name} href={bureauPath(name)} onClick={leave}>{name}<AppIcon name="arrow-right-up" size={16} /></a>
          )}
        </nav>
      </details>}
      {actor && <section className="pp-side-account" aria-label="로그인 정보">
        <div className="pp-side-user">
          <span className="pp-avatar" aria-hidden="true">{(actor.loginId || role)?.slice(0, 1).toUpperCase()}</span>
          <div><strong>{actor.loginId || role}</strong>
            <small>{actor.loginId && <>{role} · </>}{actor.division}</small>
          </div>
        </div>
        <button disabled={busy} onClick={() => { close(); signOut(); }}>
          {sample && !actor.loginId ? '역할 변경' : '로그아웃'}
        </button>
      </section>}
    </div>}
  </>;

  return <>
    <header className="pp-mobile-header">
      <button className="pp-menu-toggle" aria-label="메뉴 열기" aria-haspopup="dialog" aria-controls="pp-navigation" onClick={open}>
        <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 5h18M3 12h18M3 19h18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>
      {brand}
    </header>
    {compact
      ? <dialog className="pp-drawer" id="pp-navigation" ref={drawer} aria-label="포털 메뉴"
          onClick={event => { if (event.target === event.currentTarget) close(); }}>
          <div className="pp-sidebar">{content}</div>
        </dialog>
      : <aside className="pp-sidebar" id="pp-navigation">{content}</aside>}
  </>;
}
