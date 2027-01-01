import { useRef, useState, useSyncExternalStore, type MouseEvent } from 'react';
import Link from 'next/link';
import AppIcon, { type SelectableIconName } from '@/app/components/app-icon';
import { SAMPLE_BUREAU } from '@/app/lib/bureaus';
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

type MenuItem = { page: Exclude<View['page'], 'read' | 'deliver' | 'lookup' | 'divisions' | 'report'>; label: string; icon: SelectableIconName };

function workMenu(canManage: boolean, admin: boolean) {
  const items: MenuItem[] = [{ page: 'requests', label: '내 의뢰', icon: 'clipboard-list' }];
  if (canManage) items.push(
    { page: 'jobs', label: 'AI 검색', icon: 'search4' },
    { page: 'admin', label: '운영 현황', icon: 'element4' },
    { page: 'stats', label: '상세 통계', icon: 'chart-bar-trend-up' },
    { page: 'keys', label: 'API 키', icon: 'key' },
    { page: 'cases', label: '의뢰 목록', icon: 'folder-files' },
    { page: 'literature', label: 'AI 선행기술 목록', icon: 'book-open' },
    { page: 'examiners', label: '심사관 관리', icon: 'users3' },
    { page: 'models', label: 'AI 모델과 프롬프트', icon: 'cpu' },
  );
  if (admin) items.push({ page: 'activity', label: '활동 로그', icon: 'clock-circle' });
  items.push({ page: 'profile', label: '내 정보', icon: 'user-circle' });
  return items;
}

export default function Navigation({ actor, view, go, signOut }: {
  actor: Actor; view: View; go: Go; signOut: () => void;
}) {
  const { bureau, bureaus, busy, discard, flushSaves } = usePortal();
  const drawer = useRef<HTMLDialogElement>(null);
  const compact = useSyncExternalStore(watchWidth, isCompact, desktop);
  const [folded, setFolded] = useState(() => {
    try { return localStorage.getItem('portal:compact-nav') === '1'; }
    catch { return false; }
  });
  const narrow = !compact && folded;
  const toggleLabel = narrow ? '사이드바 펼치기' : '사이드바 접기';
  function toggle() {
    setFolded(!folded);
    try { localStorage.setItem('portal:compact-nav', folded ? '0' : '1'); }
    catch { /* The preference is optional when storage is disabled. */ }
  }
  const sample = bureau === SAMPLE_BUREAU;
  const role = roles[actor.role].label;
  const switchRole = sample && !actor.loginId;
  const active = view.page === 'lookup' ? 'requests' : view.page === 'read' ? view.from : view.page === 'deliver' ? 'jobs'
    : view.page === 'report' ? (view.from.page === 'stats' ? 'stats' : 'admin')
    : view.page === 'divisions' ? 'admin' : view.page;
  const open = () => {
    drawer.current?.showModal();
    drawer.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
  };
  const close = () => drawer.current?.close();
  const leave = (event: MouseEvent<HTMLAnchorElement>) => {
    if (busy) return event.preventDefault();
    const saving = flushSaves();
    if (saving) {
      event.preventDefault();
      const href = event.currentTarget.href;
      void saving.then(() => { if (discard()) window.location.assign(href); });
    } else if (!discard()) event.preventDefault();
    else close();
  };
  const items = workMenu(bureaus.length > 0, actor.role === 'admin');
  const shortNames: Partial<Record<MenuItem['page'], string>> = {
    literature: '선행기술', examiners: '심사관', models: 'AI 모델',
  };
  const group = (pages: MenuItem['page'][], label?: string) => {
    const links = items.filter(item => pages.includes(item.page));
    if (!links.length) return null;
    return <div className="pp-nav-group">
      {label && <div className="pp-nav-heading">
        <h2>{label}</h2>
        {!compact && pages.includes('requests') &&
          <button className="pp-rail-toggle" onClick={toggle} title={toggleLabel} aria-label={toggleLabel}
            aria-controls="pp-navigation" aria-expanded={!narrow}>
            <AppIcon name={narrow ? 'sidebar-right2' : 'sidebar-left2'} />
          </button>}
      </div>}
      {links.map(item => <button key={item.page} className="pp-nav-item" data-section={item.page}
        aria-current={active === item.page ? 'page' : undefined} title={item.label} aria-label={item.label}
        onClick={() => { close(); go({ page: item.page }); }} disabled={busy}>
        <AppIcon name={item.icon} filled={active === item.page} size={22} />{narrow ? shortNames[item.page] ?? item.label : item.label}
      </button>)}
    </div>;
  };
  const leaveLabel = switchRole ? '역할 변경' : '로그아웃';
  const brand = <Link href="/" prefetch={false} className="pp-brand" onClick={leave} aria-label={narrow ? 'AI 선행기술조사 포털 홈' : undefined}>
    <span className="pp-brand-mark"><AppIcon name="receipt-search" size={24} /></span>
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
      {group(['requests', 'jobs'], '조사 업무')}
      {group(['admin', 'stats', 'cases', 'literature', 'examiners', 'models', 'activity'], '관리')}
      {group(['keys', 'profile'])}
    </nav>
    <div className="pp-side-tools">
      <section className="pp-side-account" aria-label="로그인 정보">
        <div className="pp-side-user" title={[actor.loginId || role, actor.division].filter(Boolean).join(' · ')}>
          <span className="pp-avatar" aria-hidden="true">{(actor.loginId || role).slice(0, 1).toUpperCase()}</span>
          <div><strong>{actor.loginId || role}</strong>
            <small>{[actor.division, actor.loginId && role].filter(Boolean).join(' · ')}</small>
          </div>
        </div>
        <button disabled={busy} aria-label={leaveLabel} title={leaveLabel} onClick={() => { close(); signOut(); }}>
          <AppIcon name={switchRole ? 'arrow-swap-horizontal' : 'logout'} size={20} />
        </button>
      </section>
    </div>
  </>;

  return <>
    <header className="pp-mobile-header">
      <button className="pp-menu-toggle" aria-label="메뉴 열기" aria-haspopup="dialog" aria-controls="pp-navigation" onClick={open}>
        <AppIcon name="menu" size={24} />
      </button>
      {brand}
    </header>
    {compact
      ? <dialog className="pp-drawer" id="pp-navigation" ref={drawer} aria-label="포털 메뉴"
          onClick={event => { if (event.target === event.currentTarget) close(); }}>
          <div className="pp-sidebar">{content}</div>
        </dialog>
      : <aside className="pp-sidebar" id="pp-navigation" data-narrow={narrow}>{content}</aside>}
  </>;
}
