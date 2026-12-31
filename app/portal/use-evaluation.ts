import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { isRated } from '@/app/lib/portal/request-evaluation';
import { call, usePortal } from './common';
import { useAutosave } from './autosave';
import type { Evaluation, Rating, Result } from './types';

type PartialRating = Omit<Rating, 'score'> & { score: number | null };
export type Review = PartialRating & { memo: string };
export type ModelEntry = 'initial' | 'switch' | 'next' | 'hidden';
export type EvaluationWork = {
  evaluation: Evaluation | null;
  draft: { ratings: PartialRating[]; comment: string; selectedCitationId?: string | null } | null;
  memos: Record<string, string>;
  revision: string | null;
};
type Draft = { ratings: Review[]; comment: string; selectedCitationId: string | null; viewedAt: number };

function initialRatings(result: Result, work?: EvaluationWork): Review[] {
  const current = work?.draft ?? work?.evaluation;
  return result.payload.citations.map(c => {
    const rating = current?.ratings.find(r => r.citationId === c.citationId);
    return { citationId: c.citationId!, rank: c.rank, score: rating?.score ?? null,
      cited: rating?.cited ?? null, memo: work?.memos[c.citationId!] ?? '' };
  });
}

function describe(ratings: Review[], comment: string) {
  const documents = ratings.map(r => [
    '문헌 ' + r.rank, r.score == null ? '점수 미정' : r.score + '점',
    r.cited == null ? '인용 미정' : r.cited ? '인용' : '미인용',
  ].join(' · ') + (r.memo ? '\n' + r.memo : ''));
  return [...documents, comment].filter(Boolean).join('\n\n');
}

// Each mounted delivery owns one queue, including while its model is hidden.
export function useEvaluation(result: Result, work: EvaluationWork | undefined, entry: ModelEntry, initialCitationId?: string) {
  const { bureau, dataPrefix, busy } = usePortal();
  const { resultVersionId } = result;
  const path = dataPrefix + '/results/' + result.resultId + '/evaluation';
  const [ratings, setRatings] = useState(() => initialRatings(result, work));
  const [selected, setSelected] = useState(() => {
    const target = ratings.findIndex(r => r.citationId === initialCitationId);
    if (target >= 0) return target;
    if (!work?.draft) return 0;
    const last = ratings.findIndex(r => r.citationId === work.draft?.selectedCitationId);
    // Drafts saved before position tracking resume at the first unrated document.
    return last >= 0 ? last : Math.max(0, ratings.findIndex(r => !isRated(r)));
  });
  const [base, setBase] = useState(work);
  const submitted = !!base?.evaluation;
  const revision = useRef(work?.revision ?? null);
  const { state, error, flush, save, queue, compare } = useAutosave<Draft>(
    resultVersionId, work?.draft ? 'draft' : work?.evaluation ? 'saved' : 'clean',
    async (snapshot, id) => {
      const response = await call<{ revision: string; hasDraft: boolean }>(bureau, path + '?draft=1', 'PUT',
        { resultVersionId, revision: revision.current, ...snapshot }, id);
      revision.current = response.revision;
      return response.hasDraft ? 'draft' : 'saved';
    },
    async snapshot => {
      const current = await call<Result>(bureau, dataPrefix + '/results/' + result.resultId);
      if (current.resultVersionId !== resultVersionId || !current.canEvaluate)
        throw new Error('납품본 또는 평가 권한이 변경되었습니다. 메모를 복사한 뒤 의뢰를 다시 열어 주세요.');
      const latest = await call<EvaluationWork>(bureau, path + '?draft=1&version=' + result.version);
      const saved = initialRatings(result, latest);
      const rebase = () => { revision.current = latest.revision; setBase(latest); };
      return {
        local: describe(snapshot.ratings, snapshot.comment),
        server: describe(saved, latest.draft?.comment ?? latest.evaluation?.comment ?? ''),
        rebase,
        accept() {
          rebase();
          setRatings(saved);
          return latest.draft ? 'draft' : latest.evaluation ? 'saved' : 'clean';
        },
      };
    },
  );

  function snapshot(next: Review[], index: number): Draft {
    // Keep comments saved by older clients when editing document ratings.
    const comment = base?.draft?.comment ?? base?.evaluation?.comment ?? '';
    return { ratings: next, comment, selectedCitationId: next[index]?.citationId ?? null, viewedAt: Date.now() };
  }

  function select(index: number) {
    if (index === selected) return;
    setSelected(index);
    if (work && !busy && (!submitted || state === 'draft' || state === 'saving')) save(snapshot(ratings, index));
  }

  // Only reset the cursor on entry via Next. Rating a document must never advance it automatically.
  const [previousEntry, setPreviousEntry] = useState<ModelEntry>('initial');
  if (entry !== previousEntry) {
    setPreviousEntry(entry);
    if (entry === 'next') {
      const first = ratings.findIndex(r => !isRated(r));
      if (first >= 0) setSelected(first);
    }
  }

  const rememberModel = useEffectEvent(() => {
    if (work && ratings.length && (!submitted || state === 'draft')) queue(snapshot(ratings, selected));
  });
  useEffect(() => {
    if (entry === 'switch' || entry === 'next') rememberModel();
  }, [entry]);

  function update<K extends 'score' | 'cited' | 'memo'>(index: number, field: K, value: Review[K]) {
    if (!work || busy || ratings[index][field] === value) return;
    const next = ratings.map((r,i) => i === index ? { ...r, [field]: value } : r);
    setRatings(next);
    save(snapshot(next, index));
  }

  return { ratings, selected, select, submitted, state, error, update, flush, compare };
}
