import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { call, modelText, usePortal } from './common';
import { useEvaluationSave } from './evaluation-autosave';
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
export function useEvaluation(result: Result, work: EvaluationWork | undefined, switched: boolean, initialCitationId?: string) {
  const { bureau, dataPrefix, run, busy } = usePortal();
  const { resultVersionId } = result;
  const path = dataPrefix + '/results/' + result.resultId + '/evaluation';
  const [form, setForm] = useState(() => initialForm(result, work));
  const [selected, setSelected] = useState(() => {
    const target = form.ratings.findIndex(r => r.citationId === initialCitationId);
    if (target >= 0) return target;
    if (!work?.draft) return 0;
    const last = form.ratings.findIndex(r => r.citationId === work.draft?.selectedCitationId);
    // Drafts saved before position tracking resume at the first unrated document.
    return last >= 0 ? last : Math.max(0, form.ratings.findIndex(r => r.score === null));
  });
  const [submitted, setSubmitted] = useState(!!work?.evaluation);
  const revision = useRef(work?.revision ?? null);
  const { state, error, flush, save, queue, markSaved } = useEvaluationSave<Draft>(
    resultVersionId, work?.draft ? 'draft' : work?.evaluation ? 'saved' : 'clean',
    async snapshot => await write(snapshot, true) ? 'draft' : 'saved',
  );

  async function write(snapshot: Form, draft: boolean) {
    const response = await call<{ revision: string; hasDraft: boolean }>(bureau, path + (draft ? '?draft=1' : ''), 'PUT',
      { resultVersionId, revision: revision.current, ...snapshot });
    revision.current = response.revision;
    return response.hasDraft;
  }

  function snapshot(next: Form, index: number): Draft {
    return { ...next, selectedCitationId: next.ratings[index]?.citationId ?? null, viewedAt: Date.now() };
  }

  function edit(next: Form, index = selected) {
    if (!work || busy) return;
    setForm(next);
    save(snapshot(next, index));
  }

  function select(index: number) {
    if (index === selected) return;
    setSelected(index);
    if (!submitted || state === 'draft' || state === 'saving') edit(form, index);
  }

  // An explicit model switch changes where to resume, even on its first document.
  const rememberModel = useEffectEvent(() => {
    if (work && !submitted && form.ratings.length) queue(snapshot(form, selected));
  });
  useEffect(() => {
    if (switched) rememberModel();
  }, [switched]);

  function update<K extends 'score' | 'cited' | 'memo'>(index: number, field: K, value: Review[K]) {
    if (form.ratings[index][field] === value) return;
    edit({ ...form, ratings: form.ratings.map((r,i) => i === index ? { ...r, [field]: value } : r) });
  }

  function submit(onSubmitted: () => Promise<void>) {
    if (!work || busy || state === 'saved' || form.ratings.some(r => r.score === null)) return;
    run(async () => {
      // Wait for the newest draft revision before publishing; no later autosave can undo it.
      if (!await flush()) throw new Error('자동 저장하지 못했습니다. 입력 내용을 확인하고 다시 시도해 주세요.');
      await write(form, false);
      markSaved();
      setSubmitted(true);
      await onSubmitted();
    }, submitted ? '평가를 수정했습니다.' : modelText(result.payload.model) + ' 평가를 완료했습니다.');
  }

  return { ...form, selected, select, submitted, state, error, submit, update, flush,
    setComment: (comment: string) => edit({ ...form, comment }) };
}
