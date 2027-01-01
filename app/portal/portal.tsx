'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import Navigation from './navigation';
import AppIcon from '@/app/components/app-icon';
import { bureauPath, managedBureaus, parseBureau, SAMPLE_BUREAU } from '@/app/lib/bureaus';
import { quotaPeriod } from '@/app/lib/portal/quota';
import SignIn from './sign-in';
import { connectSession, type SessionPrompt } from './session';
import { SessionDialog } from './session-dialog';
import { ApiError, call, PortalContext, problem, useData, type FlushSave } from './common';
import type { Actor, View } from './types';
import { Accounts, Profile } from './management';
import { Administration } from './administration';
import { AdminRecords } from './admin-records';
import { ActivityLog } from './activity-log';
import { Statistics } from './statistics';
import { Jobs, Requests, initialFilters, initialJobFilters } from './workspace';
import NewRequest from './new-request';
import { Deliver } from './reports';
import { Read } from './report-reader';

function defaultView(actor: Actor | undefined): View {
  if (actor?.role === 'admin') return { page: 'admin' };
  if (actor && managedBureaus(actor).length) return { page: 'jobs' };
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
  const [prompt, setPrompt] = useState<SessionPrompt>();
  useLayoutEffect(() => {
    if (actor?.sessionScope) return connectSession(actor.sessionScope, setPrompt);
  }, [actor]);
  const [selection, setView] = useState<View>();
  const [notice, setNotice] = useState<{ text: string; failed: boolean }>();
  const view = selection ?? defaultView(actor);
  // Let the browser Back button return from either report without
  // putting the report filters or any case data in the URL or browser history.
  const reportEntry = useRef(false);
  useEffect(() => {
    if (selection?.page !== 'report') return;
    const back = () => {
      if (!reportEntry.current) return;
      reportEntry.current = false;
      setNotice(undefined);
      setView(selection.from);
    };
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, [selection]);
  const [selectedBureau, setSelectedBureau] = useState(bureau);
  const bureaus = actor ? managedBureaus(actor) : [];
  const target = bureaus.includes(selectedBureau) ? selectedBureau : bureaus[0];
  // Keep personal requests in the URL workspace. A report follows the job it was opened from.
  const activeBureau = view.page === 'read' ? (view.demo ? bureau : view.job.bureau)
    : view.page === 'deliver' ? view.job.bureau
    : view.page === 'requests' || view.page === 'lookup' || view.page === 'profile' ? bureau : target ?? bureau;
  const [filters, setFilters] = useState(initialFilters);
  const [jobFilters, setJobFilters] = useState(initialJobFilters);
  const [returnTo, setReturnTo] = useState<string>();
  const dataPrefix = actor?.role === 'admin' && view.page === 'read' && view.demo ? '/admin/deliveries' : '';
  useEffect(() => {
    if (destination) window.location.replace(destination);
  }, [destination]);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!actor || (view.page !== 'requests' && view.page !== 'admin')) return;
    let nextMonth = Date.parse(quotaPeriod().end);
    let timer: number;
    function checkMonth() {
      window.clearTimeout(timer);
      const now = Date.now();
      if (now >= nextMonth) {
        nextMonth = Date.parse(quotaPeriod(now).end);
        setRevision(value => value + 1);
      }
      // A full month can exceed the maximum browser timeout.
      timer = window.setTimeout(checkMonth, Math.min(nextMonth - now, 2_147_483_647));
    }
    checkMonth();
    document.addEventListener('visibilitychange', checkMonth);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', checkMonth);
    };
  }, [actor, view.page]);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const unsaved = useRef(false);
  const setDirty = (dirty: boolean) => { unsaved.current = dirty; };
  const pendingSaves = useRef(new Map<string, FlushSave>());
  const trackSave = useCallback((id: string, flush?: FlushSave) => {
    if (flush) pendingSaves.current.set(id, flush);
    else pendingSaves.current.delete(id);
  }, []);
  const flushSaves = useCallback(() => {
    const saves = [...pendingSaves.current.values()];
    if (saves.length) return Promise.all(saves.map(save => save()));
  }, []);
  const discard = () => {
    if (pendingSaves.current.size && !confirm('아직 저장되지 않은 내용이 있습니다. 저장하지 않고 이동할까요?')) return false;
    if (unsaved.current && !confirm('저장하지 않은 내용이 사라집니다. 이동할까요?')) return false;
    setDirty(false);
    return true;
  };
  const selectBureau = (name: string) => {
    if (name === target || !bureaus.includes(name) || !discard()) return;
    setNotice(undefined);
    setJobFilters(initialJobFilters);
    setReturnTo(undefined);
    setSelectedBureau(name);
  };
  const main = useRef<HTMLElement>(null);
  const go = async (next: View) => {
    const saving = flushSaves();
    if (saving) await saving;
    if (!discard()) return;
    if (next.page === 'report') {
      window.history.pushState(window.history.state, '');
      reportEntry.current = true;
    } else if (reportEntry.current) {
      reportEntry.current = false;
      window.history.back();
    }
    if (next.page === 'requests' && view.page === 'requests') refresh();
    if (next.page === 'requests' && !['requests', 'read', 'lookup'].includes(view.page)) setFilters(initialFilters);
    if (next.page === 'jobs' && !['jobs', 'deliver', 'read'].includes(view.page)) setJobFilters(initialJobFilters);
    const source = view.page === 'deliver' ? 'jobs' : view.page === 'read' ? view.from : undefined;
    setReturnTo((view.page === 'read' || view.page === 'deliver') && next.page === source
      ? source === 'jobs' ? view.job.jobId : view.job.requestId : undefined);
    setNotice(undefined);
    setView(next);
    main.current?.focus({ preventScroll: true });
    if (next.page === 'report') window.scrollTo({ top: 0, behavior: 'instant' });
    else window.scrollTo(0, 0);
  };
  const refresh = () => setRevision(value => value + 1);
  const reload = () => setSession(value => value + 1);
  const run = async (action: () => Promise<void>, success?: string, onError?: (message: string) => void) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setNotice(undefined);
    try {
      await action();
      if (success) setNotice({ text: success, failed: false });
    } catch (e) {
      const message = problem(e);
      if (onError) onError(message);
      else setNotice({ text: message, failed: true });
    } finally { pending.current = false; setBusy(false); }
  };

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (unsaved.current || pendingSaves.current.size) {
        event.preventDefault();
        event.returnValue = true;
        void flushSaves();
      }
    };
    const hide = () => { if (document.hidden) void flushSaves(); };
    window.addEventListener('beforeunload', warn);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('beforeunload', warn);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [flushSaves]);

  useEffect(() => {
    if (!notice || notice.failed) return;
    const t = window.setTimeout(() => setNotice(undefined), 5000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const signIn = (me: Actor) => {
    const next = loginDestination(bureau, me);
    if (next === null) throw new Error('소속 심사국을 확인해 주세요.');
    if (next) return window.location.replace(next);
    setJobFilters(initialJobFilters);
    setFilters(initialFilters);
    setSelectedBureau(bureau);
    go(defaultView(me));
    reload();
  };
  const signOut = async () => {
    const saving = flushSaves();
    if (saving) await saving;
    if (!discard()) return;
    run(async () => {
      await call(bureau, '/auth/logout', 'POST', {});
      pendingSaves.current.clear();
      go({ page: 'requests' });
      reload();
    });
  };

  function exitSession() {
    if (!confirm('이 화면을 종료할까요? 저장하지 않은 내용은 사라집니다.')) return;
    pendingSaves.current.clear();
    unsaved.current = false;
    window.location.reload();
  }

  let page: ReactNode;
  if (!actor) {
    if (destination === null) page = <div role="alert" className="pp-hint pp-alert">소속 심사국을 확인해 주세요. <button onClick={signOut}>로그아웃</button></div>;
    else if (!error) page = <div role="status" className="pp-wait">로그인 확인 중</div>;
    else if (error instanceof ApiError && error.status === 401) page = <SignIn onAuthenticated={signIn} clearNotice={() => setNotice(undefined)} />;
    else page = <div className="pp-hint pp-alert" role="alert">{problem(error)} <button onClick={reload}>다시 시도</button> <button onClick={signOut}>로그아웃</button></div>;
  } else {
    switch (view.page) {
      case 'lookup': page = <NewRequest close={() => go({ page: 'requests' })} openRequests={(q = '') => {
        setFilters({ ...initialFilters, q });
        go({ page: 'requests' });
      }} />; break;
      case 'jobs': page = target && <Jobs key={target} go={go} actor={actor} filters={jobFilters} setFilters={setJobFilters} returnTo={returnTo} />; break;
      case 'read': page = <Read key={view.resultId} view={view} go={go} />; break;
      case 'deliver': page = <Deliver view={view} go={go} />; break;
      case 'admin':
      case 'divisions':
      case 'stats':
      case 'report': {
        const report = view.page === 'report' ? view.from : view;
        page = target && <Statistics key={target} actor={actor} go={go} detailed={report.page === 'stats'}
          drill={report.page === 'divisions' ? report : undefined} reportView={view.page === 'report' ? view : undefined} />;
        break;
      }
      case 'models':
      case 'examiners': page = target && <Administration key={target} actor={actor} section={view.page} />; break;
      case 'cases':
      case 'literature': page = target && <AdminRecords key={view.page} section={view.page} admin={actor.role === 'admin'} />; break;
      case 'activity': page = target && actor.role === 'admin' && <ActivityLog />; break;
      case 'keys': page = target && <Accounts key={target} />; break;
      case 'profile': page = <Profile actor={actor} onSignedOut={reload} />; break;
      default: page = <Requests key={actor.id} go={go} actor={actor} filters={filters} setFilters={setFilters} returnTo={returnTo} />;
    }
  }
  return <PortalContext.Provider value={{ bureau: activeBureau, bureaus, selectBureau,
    run, busy, revision, refresh, setDirty, discard, trackSave, flushSaves, dataPrefix }}>
    <div className={actor ? 'pp pp-workspace' : 'pp pp-guest'}>
      {prompt && actor && <SessionDialog actor={actor} bureau={bureau} prompt={prompt}
        exit={exitSession} close={() => setPrompt(undefined)} />}
      <a href="#pp-main" className="skip-link">본문 바로가기</a>
      {actor && <Navigation actor={actor} view={view} go={go} signOut={signOut} />}
      <main className="pp-inner" id="pp-main" tabIndex={-1} ref={main}>
        {actor && bureau === SAMPLE_BUREAU && ['lookup', 'deliver', 'read', 'keys', 'admin', 'divisions', 'stats', 'report', 'models', 'examiners', 'activity'].includes(view.page) &&
          <aside className="pp-sample"><AppIcon name="info-circle" size={17}/>실제 업무 자료와 개인정보를 입력하지 마세요.</aside>}
        {page}
      </main>
      {(busy || notice) && <aside className={'pp-message' + (notice?.failed ? ' is-error' : '')} role={notice?.failed ? 'alert' : 'status'} data-busy={busy}>
        {!busy && (notice?.failed ? <AppIcon name="info-circle" /> : <span aria-hidden="true" className="pp-tick" />)}
        {busy ? '처리 중' : notice?.text}
        {notice && <button aria-label="알림 닫기" onClick={() => setNotice(undefined)}><AppIcon name="x" size={19} /></button>}
      </aside>}
    </div>
  </PortalContext.Provider>;
}
