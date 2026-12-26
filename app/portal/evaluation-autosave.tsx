import { useEffect, useRef, useState } from 'react';
import { problem, usePortal } from './common';

export type ReviewState = 'clean' | 'saving' | 'draft' | 'error' | 'saved';

// A delivery and the request memo have independent revisions, retries and navigation guards.
export function useEvaluationSave<T extends object>(key: string, initial: ReviewState, write: (snapshot: T) => Promise<'draft' | 'saved'>) {
  const { trackEvaluation } = usePortal();
  const [state, setState] = useState<ReviewState>(initial);
  const [error, setError] = useState('');
  const queued = useRef<T | null>(null);
  const sending = useRef<Promise<boolean> | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.clearTimeout(timer.current);
      trackEvaluation(key);
    };
  }, [key, trackEvaluation]);

  async function drain() {
    setState('saving');
    setError('');
    try {
      let status: 'draft' | 'saved' = 'saved';
      while (queued.current && mounted.current) {
        const snapshot = queued.current;
        status = await write(snapshot);
        if (queued.current === snapshot) queued.current = null;
      }
      if (mounted.current) {
        trackEvaluation(key);
        setState(status);
      }
      return true;
    } catch (cause) {
      if (mounted.current) {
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
    if (sending.current) return sending.current;
    if (!queued.current) return Promise.resolve(true);
    sending.current = drain();
    return sending.current;
  }

  function queue(snapshot: T) {
    queued.current = snapshot;
    trackEvaluation(key, flush);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 550);
  }

  function save(snapshot: T) {
    setState('saving');
    setError('');
    queue(snapshot);
  }

  return { state, error, flush, save, queue, markSaved: () => setState('saved') };
}

export function SaveStatus({ state, error, flush }: { state: ReviewState; error: string; flush: () => Promise<boolean> }) {
  const { busy } = usePortal();
  return error ? <div className="pp-reader-save-error" role="alert">
    자동 저장 실패 · {error}
    <button className="pp-small" type="button" disabled={busy} onClick={flush}>다시 저장</button>
  </div> : <small className="pp-reader-autosave" role="status">
    {state === 'saving' ? '자동 저장 중…' : state === 'clean' ? '자동 저장' : '자동 저장됨'}
  </small>;
}
