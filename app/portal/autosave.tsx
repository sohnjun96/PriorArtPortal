import { useEffect, useRef, useState } from 'react';
import { ApiError, problem, usePortal } from './common';
import { RecordDialog } from './admin-dialog';

export type ReviewState = 'clean' | 'saving' | 'draft' | 'error' | 'saved';
type Saved = 'draft' | 'saved';
type Attempt<T> = { snapshot: T; id: string };
type Comparison = {
  local: string; server: string;
  accept: () => ReviewState;
  rebase: () => void;
};
type Compare = () => Promise<{ local: string; server: string; choose: (local: boolean) => void }>;

function transient(cause: unknown) {
  return cause instanceof TypeError || (cause instanceof DOMException && cause.name === 'TimeoutError')
    || (cause instanceof ApiError && (cause.status === 408 || cause.status >= 500));
}

// Keep the unacknowledged request separate from edits typed while it was in flight.
export function useAutosave<T extends object>(key: string, initial: ReviewState,
  write: (snapshot: T, id: string) => Promise<Saved>, read: (snapshot: T) => Promise<Comparison>) {
  const { trackSave } = usePortal();
  const [state, setState] = useState<ReviewState>(initial);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const blocked = useRef(false);
  const queued = useRef<Attempt<T> | null>(null);
  const active = useRef<Attempt<T> | null>(null);
  const sending = useRef<Promise<boolean> | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const mounted = useRef(true);
  const retry = useRef<(() => void) | null>(null);

  useEffect(() => {
    mounted.current = true;
    const online = () => retry.current?.();
    window.addEventListener('online', online);
    return () => {
      mounted.current = false;
      window.removeEventListener('online', online);
      window.clearTimeout(timer.current);
      trackSave(key);
    };
  }, [key, trackSave]);

  async function drain() {
    setState('saving');
    setError('');
    try {
      let status: Saved = 'saved';
      while ((active.current || queued.current) && mounted.current) {
        if (!active.current) {
          active.current = queued.current!;
          queued.current = null;
        }
        const attempt = active.current;
        try {
          status = await write(attempt.snapshot, attempt.id);
        } catch (cause) {
          if (!transient(cause) || !mounted.current || !navigator.onLine) throw cause;
          await new Promise(resolve => window.setTimeout(resolve, 900));
          if (!mounted.current) return false;
          status = await write(attempt.snapshot, attempt.id);
        }
        active.current = null;
      }
      if (mounted.current) {
        trackSave(key);
        setState(status);
      }
      return true;
    } catch (cause) {
      if (mounted.current) {
        if (cause instanceof ApiError && cause.status === 409) {
          blocked.current = true;
          setConflict(true);
        } else if (transient(cause)) {
          retry.current = flush;
        } else if (cause instanceof ApiError && cause.status < 500) {
          // A rejected input must not prevent a later correction.
          queued.current ??= active.current;
          active.current = null;
        }
        setState('error');
        setError(problem(cause));
      }
      return false;
    } finally {
      sending.current = null;
    }
  }

  function flush() {
    window.clearTimeout(timer.current);
    if (blocked.current) return Promise.resolve(false);
    if (sending.current) return sending.current;
    if (!active.current && !queued.current) return Promise.resolve(true);
    retry.current = null;
    sending.current = drain();
    return sending.current;
  }

  function queue(snapshot: T) {
    queued.current = { snapshot, id: crypto.randomUUID() };
    trackSave(key, flush);
    window.clearTimeout(timer.current);
    if (!blocked.current) timer.current = window.setTimeout(flush, 550);
  }

  function save(snapshot: T) {
    if (!blocked.current) {
      setState('saving');
      setError('');
    }
    queue(snapshot);
  }

  const compare: Compare = async () => {
    const attempt = (queued.current ?? active.current)!;
    const comparison = await read(attempt.snapshot);
    return { local: comparison.local, server: comparison.server, choose(local) {
      if (!mounted.current || attempt !== (queued.current ?? active.current)) return;
      blocked.current = false;
      setConflict(false);
      setError('');
      active.current = queued.current = null;
      if (local) {
        comparison.rebase();
        save(attempt.snapshot);
        void flush();
      } else {
        trackSave(key);
        setState(comparison.accept());
      }
    } };
  };

  return { state, error, flush, save, queue, compare: conflict ? compare : undefined };
}

export function SaveStatus({ state, error, flush, compare }: {
  state: ReviewState; error: string; flush: () => Promise<boolean>; compare?: Compare;
}) {
  const { busy } = usePortal();
  const [inspect, setInspect] = useState<Compare>();
  return error ? <>
    <div className="pp-reader-save-error" role="alert">
      {compare ? '저장본이 변경되었습니다.' : '자동 저장 실패 · ' + error}
      {compare ? <button className="pp-small" type="button" disabled={busy} onClick={() => setInspect(() => compare)}>저장본 비교</button>
        : <button className="pp-small" type="button" disabled={busy} onClick={flush}>다시 저장</button>}
    </div>
    {inspect && compare && <SaveComparison compare={inspect} close={() => setInspect(undefined)} />}
  </> : <small className="pp-reader-autosave" role="status">
    {state === 'saving' ? '자동 저장 중…' : state === 'clean' ? '자동 저장' : '자동 저장됨'}
  </small>;
}

function SaveComparison({ compare, close }: { compare: Compare; close: () => void }) {
  const [data, setData] = useState<Awaited<ReturnType<Compare>>>();
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    compare().then(value => { if (current) setData(value); }, cause => { if (current) setError(problem(cause)); });
    return () => { current = false; };
  }, [compare]);
  return <RecordDialog title="저장본 비교" size="report" close={close}>
    <div className="pp-record-scroll pp-save-comparison">
      {error ? <p role="alert">{error}</p> : !data ? <p role="status">저장본을 확인하고 있습니다.</p> : <>
        <p>선택한 내용으로 전체 초안을 교체합니다. 두 내용을 합치려면 필요한 부분을 복사한 뒤 닫아 주세요.</p>
        <div>
          <section><h3>서버 저장본</h3><pre>{data.server || '내용 없음'}</pre></section>
          <section><h3>내 입력</h3><pre>{data.local || '내용 없음'}</pre></section>
        </div>
        <footer>
          <button type="button" onClick={() => { close(); data.choose(false); }}>서버 저장본 사용</button>
          <button type="button" className="pp-primary" onClick={() => { close(); data.choose(true); }}>내 입력으로 저장</button>
        </footer>
      </>}
    </div>
  </RecordDialog>;
}
