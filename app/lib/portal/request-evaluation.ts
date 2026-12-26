export type RequestEvaluation = { documents:number; cited:number; avgScore:number | null };
export const requestMemoLimit = 4000;
export type EvaluatedDocument = {
  citationId:string; kind:'patent'|'npl'; title:string; documentNumber:string;
  score:number|null; cited:boolean|null;
};
export function isRated({score,cited}:Pick<EvaluatedDocument,'score'|'cited'>) {
  return score !== null && cited !== null;
}
export type EvaluationProgress = { completedJobIds:string[] };
export type RequestMemo = { memo:string; revision:string|null };
export type ReviewMemo = RequestMemo & { scoredDrafts:string[] };
export type EvaluationResults = RequestMemo & {
  models:{ jobId:string; model:string; hasDraft:boolean; documents:EvaluatedDocument[] }[];
};
export type EvaluationPreview = RequestMemo & {
  models:(EvaluationResults['models'][number] & {
    resultVersionId:string; revision:string|null; submitted:boolean;
  })[];
};
export type RatingTotals = { documents:number; cited:number; points:number; ratings:number };

// Count only the current delivery, including documents whose citation decision is still open.
export const ratingJoins = `LEFT JOIN portal_citations a ON a.result_id=j.result_id
  LEFT JOIN portal_ratings t ON t.citation_id=a.id`;
export const ratingTotals = `count(a.id) AS documents,coalesce(sum(t.cited),0) AS cited,
  coalesce(sum(t.score),0) AS points,count(t.score) AS ratings`;

export function evaluationSummary({documents,cited,points,ratings}:RatingTotals):RequestEvaluation {
  return { documents, cited, avgScore:ratings ? Math.round(points * 100 / ratings) / 100 : null };
}
