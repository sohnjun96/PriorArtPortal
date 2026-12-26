import { integer, required } from './common';
import type { Ctx } from './store';

export type RatedReference = {
  citationId: string; applicationNumber: string; bureau: string; division: string; model: string;
  kind: 'patent' | 'npl'; title: string | null; documentNumber: string | null; bibliography: string | null;
  publication: string | null; publicationDate: string | null;
  score: number; cited: 0 | 1 | null;
};
export type RatingDetails = {
  scores: Record<number, number>; items: RatedReference[]; page: number; total: number; pages: number;
};

const conditions = {
  all: '1', confirmed: 't.cited IS NOT NULL', cited: 't.cited=1', uncited: 't.cited=0', undecided: 't.cited IS NULL',
};
export type CitationFilter = keyof typeof conditions;

export function selectedScores(query: URLSearchParams) {
  const scores = [...new Set(query.getAll('score').flatMap(value => value ? value.split(',') : []))];
  required(scores.every(score => /^[1-5]$/.test(score)), '품질점수는 1~5점 중 선택해 주세요.');
  return scores;
}

export async function ratingDetails(c: Ctx, base: string, args: string[]): Promise<RatingDetails> {
  c.allow(c.actor.via === 'session' && (c.manager || c.demo));
  const citation = c.query.get('citation') || 'all';
  required(Object.hasOwn(conditions, citation), '인용 여부를 확인해 주세요.');
  const selected = selectedScores(c.query).map(Number);
  const page = integer(Number(c.query.get('page') || 1), 1, 1_000_000);
  const size = 30;
  // Start with the exact jobs in the report. Only submitted ratings on current deliveries count.
  const rated = base + `, rated AS (
    SELECT j.request_id, j.number, j.bureau, j.division, j.model, j.created, t.citation_id, t.score, t.cited
    FROM jobs j JOIN portal_ratings t ON t.result_id=j.result_id
    WHERE j.evaluated=1 AND ${conditions[citation as CitationFilter]}
  ) `;
  const [breakdown, documents] = await c.db.batch<Record<string, unknown>>([
    c.sql(rated + 'SELECT score, count(*) AS n FROM rated GROUP BY score', ...args),
    c.sql(rated + `SELECT a.id AS citationId, r.number AS applicationNumber, r.bureau, r.division, r.model,
        json_extract(a.citation,'$.kind') AS kind, json_extract(a.citation,'$.title') AS title,
        json_extract(a.citation,'$.documentNumber') AS documentNumber,
        json_extract(a.citation,'$.publication') AS publication, json_extract(a.citation,'$.publicationDate') AS publicationDate,
        json_extract(a.citation,'$.bibliography') AS bibliography, r.score, r.cited
      FROM rated r JOIN portal_citations a ON a.id=r.citation_id
      ${selected.length ? `WHERE r.score IN (${selected.map(() => '?').join(',')})` : ''}
      ORDER BY r.created DESC, r.request_id DESC, r.model, a.rank LIMIT ? OFFSET ?`,
      ...args, ...selected, size, (page - 1) * size),
  ]);
  const scores: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const row of breakdown.results) scores[Number(row.score)] = Number(row.n);
  const total = (selected.length ? selected.map(n => scores[n]) : Object.values(scores)).reduce((sum, n) => sum + n, 0);
  return { scores, items: documents.results as RatedReference[], page, total, pages: Math.ceil(total / size) };
}
