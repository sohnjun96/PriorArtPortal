import { citationKey, type Citation } from './citations';
import type { Ctx } from './store';

type Paper = { rank: number; key: string; score: number | null; cited: number | null };
type Job = {
  model: string; modelVersion: string; promptVersion: string; evaluated: number;
  delivered: number; hours: number | null; papers: Paper[];
};
type Source = Omit<Job, 'papers'> & { created: string; requestId: string; referencesJson: string };
type Reference = Omit<Paper, 'key'> & { citationId: string; citation: Citation };

function scores() {
  return { ratings: 0, points: 0, confirmed: 0, cited: 0 };
}

function metrics(model: string) {
  return { model, jobs: 0, delivered: 0, evaluated: 0, decided: 0, used: 0,
    timed: 0, hours: 0, ...scores() };
}

function addPaper(total: ReturnType<typeof scores>, paper: Paper) {
  if (paper.score != null) {
    total.ratings++;
    total.points += paper.score;
  }
  if (paper.cited != null) {
    total.confirmed++;
    total.cited += paper.cited;
  }
}

// One positive is conclusive. A negative requires a decision on every paper.
function verdict(job: Job) {
  if (job.papers.some(p => p.cited === 1)) return true;
  return job.papers.every(p => p.cited === 0) ? false : null;
}

function addJob(total: ReturnType<typeof metrics>, job: Job, cited: boolean | null) {
  total.jobs++;
  total.delivered += job.delivered;
  if (job.hours != null) {
    total.hours += job.hours;
    total.timed++;
  }
  if (!job.evaluated) return;
  total.evaluated++;
  if (cited !== null) total.decided++;
  if (cited) total.used++;
  for (const paper of job.papers) addPaper(total, paper);
}

function pair(a: string, b: string) {
  return { a: metrics(a), b: metrics(b), eligible: 0, matched: 0, unresolved: 0,
    onlyA: 0, both: 0, onlyB: 0, neither: 0, shared: 0, distinct: 0, sharedCited: 0 };
}

function compare(total: ReturnType<typeof pair>, a: Job, b: Job) {
  total.eligible++;
  if (!a.evaluated || !b.evaluated) return;
  total.matched++;
  const first = verdict(a), second = verdict(b);
  const resolved = first !== null && second !== null;
  if (!resolved) total.unresolved++;
  else if (first && second) total.both++;
  else if (first) total.onlyA++;
  else if (second) total.onlyB++;
  else total.neither++;
  // Request-level rates for both models use the same decided sample.
  addJob(total.a, a, resolved ? first : null);
  addJob(total.b, b, resolved ? second : null);

  // Deduplicate within a request, never across unrelated applications.
  const keys = new Set(a.papers.map(p => p.key));
  const cited = new Set(a.papers.filter(p => p.cited === 1).map(p => p.key));
  const peer = new Set(b.papers.map(p => p.key));
  for (const key of peer) if (keys.has(key)) total.shared++;
  for (const key of new Set(b.papers.filter(p => p.cited === 1).map(p => p.key))) {
    if (cited.has(key)) total.sharedCited++;
  }
  total.distinct += new Set([...keys, ...peer]).size;
}

// Keep a complete request in each page, including evaluated deliveries with no papers.
// Use the first delivery for timing and the current revision for scores and document identity.
const pageSize = 300;
const pageSql = `, page AS (
  SELECT DISTINCT created,request_id FROM jobs WHERE (created,request_id)>(?,?)
  ORDER BY created,request_id LIMIT ${pageSize}
)
SELECT j.created,j.request_id AS requestId,j.model,j.model_version AS modelVersion,j.method_version AS promptVersion,
  j.evaluated,j.result_id IS NOT NULL AS delivered,
  CASE WHEN j.hours IS NOT NULL AND julianday(s.delivered)>=julianday(j.created)
    THEN ROUND((julianday(s.delivered)-julianday(j.created))*86400)/3600.0 END AS hours,
  CASE WHEN j.evaluated THEN (
    SELECT json_group_array(json_object(
      'citationId',a.id,'rank',a.rank,'score',t.score,'cited',t.cited,
      'citation',json(CASE WHEN json_extract(a.citation,'$.kind')='patent'
        THEN json_object('kind','patent','documentNumber',json_extract(a.citation,'$.documentNumber'))
        ELSE a.citation END)))
    FROM portal_citations a LEFT JOIN portal_ratings t ON t.citation_id=a.id AND t.result_id=a.result_id
    WHERE a.result_id=j.result_id
  ) ELSE '[]' END AS referencesJson
FROM page JOIN jobs j USING(request_id)
LEFT JOIN portal_results s ON s.job_id=j.id AND s.version=1
ORDER BY page.created,page.request_id,j.model`;

export async function modelAnalysis(c: Ctx, base: string, args: string[], start = '') {
  c.allow(c.staff);
  const models = new Map<string, ReturnType<typeof metrics>>();
  const versions = new Map<string, ReturnType<typeof metrics> & { modelVersion: string; promptVersion: string }>();
  const ranks = new Map<string, ReturnType<typeof scores> & { model: string; rank: number }>();
  const pairs = new Map<string, ReturnType<typeof pair>>();
  // IDs are nonempty. Include requests exactly at the first KST midnight,
  // then resume after the last complete request, even for tied timestamps.
  let created = start, after = '';
  for (;;) {
    const rows = await c.all<Source>(base + pageSql, ...args, created, after);
    const requests = new Map<string, Job[]>();
    // Transfer one record per job. Only the reference identity and submitted
    // rating are needed for rank and same-request overlap calculations.
    for (const { requestId, referencesJson, ...meta } of rows) {
      const jobs = requests.get(requestId) ?? [];
      requests.set(requestId, jobs);
      const references: Reference[] = JSON.parse(referencesJson);
      const papers = references.map(({ citation, citationId, rank, score, cited }) => ({
        key: citation.kind + '/' + (citationKey(citation) || citationId), rank, score, cited,
      }));
      jobs.push({ ...meta, papers });
    }
    for (const jobs of requests.values()) {
      for (const [index, job] of jobs.entries()) {
        const { model, modelVersion, promptVersion } = job;
        const result = verdict(job);
        const total = models.get(model) ?? metrics(model);
        addJob(total, job, result);
        models.set(model, total);
        const versionKey = JSON.stringify([model, modelVersion, promptVersion]);
        const version = versions.get(versionKey) ?? { ...metrics(model), modelVersion, promptVersion };
        addJob(version, job, result);
        versions.set(versionKey, version);
        for (const paper of job.papers) {
          const key = JSON.stringify([model, paper.rank]);
          const rank = ranks.get(key) ?? { model, rank: paper.rank, ...scores() };
          addPaper(rank, paper);
          ranks.set(key, rank);
        }
        for (const peer of jobs.slice(index + 1)) {
          const key = JSON.stringify([model, peer.model]);
          const compared = pairs.get(key) ?? pair(model, peer.model);
          compare(compared, job, peer);
          pairs.set(key, compared);
        }
      }
    }
    if (requests.size < pageSize) break;
    const last = rows.at(-1)!;
    created = last.created;
    after = last.requestId;
  }
  const byModel = (a: { model: string }, b: { model: string }) => a.model.localeCompare(b.model, 'ko');
  return {
    models: [...models.values()].sort(byModel),
    versions: [...versions.values()].sort((a, b) => byModel(a, b) ||
      a.promptVersion.localeCompare(b.promptVersion, 'ko', { numeric: true }) || a.modelVersion.localeCompare(b.modelVersion, 'ko')),
    ranks: [...ranks.values()].sort((a, b) => a.rank - b.rank || byModel(a, b)),
    pairs: [...pairs.values()].sort((a, b) => b.matched - a.matched || byModel(a.a, b.a) || byModel(a.b, b.b)),
  };
}
