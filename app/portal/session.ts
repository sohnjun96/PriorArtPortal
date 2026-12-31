// The portal has one mounted workspace. Its requests share one reauthentication
// barrier even when several panels discover expiration at different times.
export type SessionPrompt = { changed: boolean; resume: () => void };
type Session = {
  scope: string;
  generation: number;
  prompt: (value: SessionPrompt) => void;
  waiting?: Promise<void>;
  cancel?: () => void;
};
let current: Session | undefined;

export function connectSession(scope: string, prompt: Session['prompt']) {
  const session: Session = { scope, generation: 0, prompt };
  current = session;
  return () => {
    if (current === session) current = undefined;
    session.cancel?.();
  };
}

function recover(session: Session, changed: boolean) {
  if (!session.waiting) {
    session.waiting = new Promise<void>((resolve, reject) => {
      session.cancel = () => reject(new DOMException('로그인 화면으로 이동했습니다.', 'AbortError'));
      session.prompt({ changed, resume: () => {
        session.generation++;
        session.cancel = session.waiting = undefined;
        resolve();
      } });
    });
  }
  return session.waiting;
}

export async function portalFetch(url: string, path: string, options: RequestInit) {
  const session = path === '/me' || path === '/auth/login' ? undefined : current;
  const headers = session ? { ...options.headers, 'X-Portal-Scope': session.scope } : options.headers;
  const logout = path === '/auth/logout';
  const autosave = options.method === 'PUT' && /(?:\/draft$|[?&](?:draft|memo)=1(?:&|$))/.test(path);
  const timeout = autosave ? 20000 : options.method === 'GET' ? 45000 : path.startsWith('/auth/') ? 30000 : 0;
  for (let attempt = 0; ; attempt++) {
    if (session?.waiting) await session.waiting;
    if (session && session !== current) throw new DOMException('세션이 변경되었습니다.', 'AbortError');
    const generation = session?.generation;
    const signals = options.signal ? [options.signal] : [];
    if (timeout) signals.push(AbortSignal.timeout(timeout));
    const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
    signal?.throwIfAborted();
    const response = await fetch(url, { ...options, headers, signal });
    if (!session) return response;
    if (current !== session) throw new DOMException('세션이 변경되었습니다.', 'AbortError');
    if (response.status === 403) {
      const failure = await response.clone().json().catch(() => null) as { code?: string } | null;
      if (failure?.code === 'SESSION_CHANGED') await recover(session, true);
      return response;
    }
    if (response.status !== 401 || logout || attempt > 0) return response;
    // A late 401 from the preceding login must not open a second dialog.
    if (generation === session.generation) await recover(session, false);
    // Only replay a rejected request, with the original serialized body and key.
  }
}
