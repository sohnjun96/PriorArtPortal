import { useLayoutEffect, useRef, useState } from 'react';
import { call, problem, type Run } from './common';
import SignIn from './sign-in';
import type { SessionPrompt } from './session';
import type { Actor } from './types';

export function SessionDialog({ actor, bureau, prompt, exit, close }: {
  actor: Actor; bureau: string; prompt: SessionPrompt; exit: () => void; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(prompt.changed);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector<HTMLElement>('input:not([readonly]), button.primary')?.focus();
    return () => el.close();
  }, []);

  // The interrupted action may still hold the workspace's busy lock.
  const run: Run = async (action, _, onError) => {
    if (busy) return;
    setBusy(true);
    try { await action(); }
    catch (error) { onError?.(problem(error)); }
    finally { setBusy(false); }
  };

  async function authenticated(login: Actor) {
    if (login.id !== actor.id || login.sessionScope !== actor.sessionScope) return setChanged(true);
    // Verify the cookie actually installed in this browser before resuming any write.
    const me = await call<Actor>(bureau, '/me');
    if (me.id !== actor.id || me.sessionScope !== actor.sessionScope) return setChanged(true);
    close();
    prompt.resume();
  }

  return <dialog ref={dialog} className="pp-guest pp-session" onCancel={event => event.preventDefault()}
    aria-label={changed ? '계정 또는 권한 변경' : '다시 로그인'}>
    {changed ? <section className="pp-login pp-stack">
      <h2>계정 또는 권한 변경</h2>
      <p role="alert">계정이나 접근 권한이 바뀌어 이전 작업을 중단했습니다. 작성 중인 내용은 새 계정으로 전송되지 않습니다.</p>
      <button type="button" className="krds-btn large primary" onClick={exit}>작업 종료</button>
    </section> : <SignIn resume={{ actor, bureau, busy, run, exit }}
      onAuthenticated={authenticated} clearNotice={() => {}} />}
  </dialog>;
}
