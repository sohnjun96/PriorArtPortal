import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { call, problem, usePortal } from './common';
import type { Evaluation, Rating, Result } from './types';

type PartialRating = Omit<Rating, 'score'> & { score: number | null };
export type Review = PartialRating & { memo: string };
export type EvaluationWork = {
  evaluation: Evaluation | null;
  draft: { ratings: PartialRating[]; comment: string; selectedCitationId?: string | null } | null;
  memos: Record<string, string>;
  revision: string | null;
};
type Form = { ratings: Review[]; comment: string };
type Draft = Form & { selectedCitationId: string | null; viewedAt: number };
export type ReviewState = 'clean' | 'saving' | 'draft' | 'error' | 'saved';

function initialForm(result: Result, work?: EvaluationWork): Form {
  const current = work?.draft ?? work?.evaluation;
  const ratings = result.payload.citations.map(c => {
    const rating = current?.ratings.find(r => r.citationId === c.citationId);
    // Preserve an existing undecided citation when changing only a score or memo.
    return { citationId: c.citationId!, rank: c.rank, score: rating?.score ?? null,
      cited: rating ? rating.cited : false, memo: work?.memos[c.citationId!] ?? '' };
  });
  return { ratings, comment: current?.comment ?? '' };
}

// Each mounted delivery owns one queue, including while its model is hidden.
export function useEvaluation(result: Result, work: EvaluationWork | undefined, switched: boolean) {
  const { bureau, dataPrefix, trackEvaluation, run, busy } = usePortal();
  const { resultVersionId } = result;
  const path = dataPrefix + '/results/' + result.resultId + '/evaluation';
  const [form, setForm] = useState(() => initialForm(result, work));
  const [selected, setSelected] = useState(() => {
    if (!work?.draft) return 0;
    const last = form.ratings.findIndex(r => r.citationId === work.draft?.selectedCitationId);
    // Drafts saved before position tracking resume at the first unrated document.
    return last >= 0 ? last : Math.max(0, form.ratings.findIndex(r => r.score === null));
  });
  const [submitted, setSubmitted] = useState(!!work?.evaluation);
  const [state, setState] = useState<ReviewState>(work?.draft ? 'draft' : work?.evaluation ? 'saved' : 'clean');
  const [error, setError] = useState('');
  const revision = useRef(work?.revision ?? null);
  const queued = useRef<Draft | null>(null);
  const sending = useRef<Promise<boolean> | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.clearTimeout(timer.current);
      trackEvaluation(resultVersionId);
    };
  }, [resultVersionId, trackEvaluation]);

  async function write(snapshot: Form, draft: boolean) {
    const response = await call<{ revision: string; hasDraft: boolean }>(bureau, path + (draft ? '?draft=1' : ''), 'PUT',
      { resultVersionId, revision: revision.current, ...snapshot });
    revision.current = response.revision;
    return response.hasDraft;
  }

  async function drain() {
    setState('saving');
    setError('');
    try {
      let hasDraft = false;
      while (queued.current && mounted.current) {
        const snapshot = queued.current;
        hasDraft = await write(snapshot, true);
        if (queued.current === snapshot) queued.current = null;
      }
      if (mounted.current) {
        trackEvaluation(resultVersionId);
        setState(hasDraft ? 'draft' : 'saved');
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

  function queueDraft(next: Form, index: number) {
    queued.current = { ...next, selectedCitationId: next.ratings[index]?.citationId ?? null, viewedAt: Date.now() };
    trackEvaluation(resultVersionId, flush);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 550);
  }

  function edit(next: Form, index = selected) {
    if (!work || busy) return;
    setForm(next);
    setState('saving');
    setError('');
    queueDraft(next, index);
  }

  function select(index: number) {
    if (index === selected) return;
    setSelected(index);
    if (!submitted || state === 'draft' || state === 'saving') edit(form, index);
  }

  // An explicit model switch changes where to resume, even on its first document.
  const rememberModel = useEffectEvent(() => {
    if (work && !submitted && form.ratings.length) queueDraft(form, selected);
  });
  useEffect(() => {
    if (switched) rememberModel();
  }, [switched]);

  function update<K extends 'score' | 'cited' | 'memo'>(index: number, field: K, value: Review[K]) {
    if (form.ratings[index][field] === value) return;
    edit({ ...form, ratings: form.ratings.map((r,i) => i === index ? { ...r, [field]: value } : r) });
  }

  function submit() {
    if (!work || busy || state === 'saved' || form.ratings.some(r => r.score === null)) return;
    run(async () => {
      // Wait for the newest draft revision before publishing; no later autosave can undo it.
      if (!await flush()) throw new Error('자동 저장하지 못했습니다. 입력 내용을 확인하고 다시 시도해 주세요.');
      await write(form, false);
      setState('saved');
      setSubmitted(true);
    }, submitted ? '평가를 수정했습니다.' : '평가를 완료했습니다.');
  }

  return { ...form, selected, select, submitted, state, error, submit, update, flush,
    setComment: (comment: string) => edit({ ...form, comment }) };
}
