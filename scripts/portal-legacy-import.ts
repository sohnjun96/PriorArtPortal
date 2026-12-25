// Offline conversion only. No connection to either database and no changes to the live work queue.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { EvaluationState, LiteratureDocument, QualityRanking } from '../app/lib/evaluation';
import type { ClaimSet } from '../app/lib/portal/claim-history';
import { citationKey, normalizeCitation } from '../app/lib/portal/citations';

type Publication = {
  title: string;
  claims: ClaimSet & { applicationNumber: string; publicationNumber: string; publicationDate: string; applicationDate: string };
};
type Input = {
  sourceId: string;
  revision: number;
  owner: { id: string; bureau: string; division: string };
  workspace: Pick<EvaluationState, 'cases' | 'months' | 'methods' | 'results' | 'evaluations' | 'rankings'>;
  publications: Record<string, Publication>;
  reports: Map<string, string>;
};

const sha = (value: string) => createHash('sha256').update(value).digest('hex');

function rankingNote(ranking: QualityRanking | undefined, names: Map<string, string>) {
  if (!ranking) return '';
  const entries = Object.entries(ranking.values).filter(([, value]) => typeof value === 'number')
    .sort((a, b) => Number(a[1]) - Number(b[1]));
  if (!entries.length) return '';
  return (ranking.finalized ? '검색 품질 순위  ' : '임시 순위  ') +
    entries.map(([key, rank]) => `${rank}위 ${names.get(key) ?? key}`).join(' · ');
}

function reference(doc: LiteratureDocument & { reportRef?: string }, rank: number, reports: Input['reports']) {
  const { kind, number, reportRef, reportMarkdown, ...fields } = doc;
  assert(kind === 'patent' || kind === 'non-patent', 'Unsupported legacy reference');
  const body = reportRef ? reports.get(reportRef) : reportMarkdown;
  if (reportRef) assert(body && sha(body) === reportRef, 'Missing or corrupt report');
  const { reportMd, ...metadata } = normalizeCitation({
    ...fields, kind: kind === 'patent' ? 'patent' : 'npl',
    documentNumber: kind === 'patent' ? number : undefined, reportMd: body,
  }, rank);
  const citation = { documentNumber: '', bibliography: '', url: '', publicationDate: '', relatedClaims: [], ...metadata };
  return { citation, reportMd: body ?? reportMd, reportRef };
}

/** A rerun produces the same primary keys. Insert the returned rows together, without replacing existing data. */
export function legacyRows({ sourceId, revision, owner, workspace, publications, reports }: Input) {
  const rows = {
    portal_requests: [], portal_jobs: [], portal_results: [], portal_citations: [],
    portal_evaluations: [], portal_ratings: [], portal_events: [],
  } as Record<string, Record<string, string | number | null>[]>;
  const numbers = new Set<string>();
  const methods = new Map(workspace.methods.map(m => [m.id, m.name]));
  const importedAt = new Date().toISOString();
  assert(sourceId && owner.id && owner.bureau && owner.division);
  for (const item of workspace.cases) {
    if (item.status !== 'confirmed') continue;
    const deliveries = workspace.results.filter(r => r.caseId === item.id && r.publishedVersion > 0 && r.publishedDocuments.length);
    if (!deliveries.length) continue;
    const number = item.applicationNumber.replace(/[\s-]/g, '');
    assert(/^10\d{11}$/.test(number) && !numbers.has(number), 'Invalid or duplicate application');
    numbers.add(number);
    const publication = publications[number];
    assert(publication?.title && publication.claims.applicationNumber === number, 'Missing publication');
    const { title, claims } = publication;
    assert(claims.source === 'publication' && claims.claims.length && claims.publicationNumber === claims.sourceDocumentId);
    assert(claims.claimSetId === 'cs_' + sha(JSON.stringify([number, claims.publicationNumber, claims.publicationDate, claims.claims])));
    const deadline = workspace.months.find(m => m.id === item.monthId)?.selectionDeadline;
    assert(deadline?.startsWith(item.monthId + '-'), 'Missing selection deadline');
    // Monthly selections have no submission timestamp. Keep their reporting month and disclose the proxy.
    const created = new Date(deadline + 'T00:00:00+09:00').toISOString();
    const key = (kind: string, ...parts: (string | number)[]) =>
      'legacy-' + kind + '-' + sha(JSON.stringify([sourceId, item.id, ...parts])).slice(0, 32);
    const requestId = key('req');
    const ranking = workspace.rankings.find(r => r.caseId === item.id);
    const names = new Map(methods);
    const models = new Set<string>();
    const sources = deliveries.map(result => {
      // The legacy administrator could rename a catalog slot to an entirely different model.
      const model = methods.get(result.methodId);
      assert(model && !models.has(model), 'Missing or ambiguous model');
      models.add(model);
      const comparison = result.comparisonKey ?? result.methodId;
      names.set(comparison, model);
      const job = key('job', result.id), resultId = key('result', result.id);
      const author = result.publishedBy, delivered = result.publishedAt;
      const docs = result.publishedDocumentDetails;
      assert(author?.name && delivered && Number.isFinite(Date.parse(delivered)));
      assert(docs && docs.length === result.publishedDocuments.length && docs.length <= 7);
      rows.portal_jobs.push({ id: job, request_id: requestId, model, state: 'delivered', assignee: author.name,
        revision: 2, result_id: resultId, version: 1 });
      rows.portal_results.push({ id: resultId, job_id: job, version: 1, author: author.name, delivered, searched: delivered,
        model_version: '', method_version: '', overall_md: '', shortfall: '' });

      const evaluation = workspace.evaluations.find(e => e.caseId === item.id && e.methodId === comparison);
      if (evaluation) assert(evaluation.version === result.publishedVersion && evaluation.documents.length === docs.length,
        'Evaluation does not match the published version');
      const complete = evaluation?.documents.every(d => d.score != null);
      const seen = new Set<string>();
      const references = docs.map((doc, i) => {
        const rank = i + 1, id = key('citation', result.id, rank);
        const rating = evaluation?.documents[i];
        assert(doc.number === result.publishedDocuments[i] && (!rating || rating.number === doc.number),
          'Published reference order differs from the evaluation');
        const { citation, reportMd, reportRef } = reference(doc, rank, reports);
        const signature = citationKey(citation);
        assert(!seen.has(signature), 'Duplicate reference in a delivery');
        seen.add(signature);
        rows.portal_citations.push({ id, result_id: resultId, rank, citation: JSON.stringify(citation), report_md: reportMd });
        if (complete && rating && rating.score != null) {
          assert(Number.isInteger(rating.score) && rating.score >= 0 && rating.score <= 5);
          // The monthly scale started at zero. Keep the original score in the event and disclose any change to the reader.
          rows.portal_ratings.push({ citation_id: id, result_id: resultId, score: Math.max(1, rating.score),
            cited: rating.cited == null ? null : Number(rating.cited === 'O') });
        }
        return { rank, reportRef, note: rating?.note ?? '', score: rating?.score, cited: rating?.cited };
      });
      if (evaluation && complete) {
        const comment = references.filter(ref => ref.note || ref.score === 0).map(ref => [
          '문헌 ' + ref.rank, ref.score === 0 && '기존 평가 0점(포털 최저점 1점으로 이관)', ref.note,
        ].filter(Boolean).join('  ')).join('\n\n');
        assert(comment.length <= 6000, 'Evaluation notes exceed the portal limit');
        rows.portal_evaluations.push({ result_id: resultId, owner: owner.id, comment, updated: evaluation.updatedAt });
      }
      return { id: result.id, job, model, comparison, author, version: result.publishedVersion, references,
        incompleteEvaluation: complete ? undefined : evaluation };
    });
    const notes = [
      [item.monthId + ' 월별 평가 이관', item.bureau, item.division, item.groupName].filter(Boolean).join(' · '),
      item.hasPriorArtReport == null ? '' : '선행기술조사 보고서 ' + (item.hasPriorArtReport ? '있음' : '없음'),
      rankingNote(ranking, names), ranking?.overallComment && '종합 의견  ' + ranking.overallComment,
      `원래 접수 시각이 없어 선정 마감일(${deadline})을 의뢰일로 표시합니다. 검색 기준일은 출원일이며 청구범위는 공개공보에서 보완했습니다.`,
    ].filter(Boolean).join('\n');
    rows.portal_requests.push({ id: requestId, owner: owner.id, bureau: owner.bureau, division: owner.division,
      number, title, cpc: JSON.stringify([item.cpc]), claim_id: claims.claimSetId, claims: JSON.stringify(claims),
      reference_date: claims.applicationDate, notes, targets: '[]', created,
      policy: JSON.stringify({ models: [...models], maxCitations: 7, version: 0, createdBasis: 'selectionDeadline' }) });
    rows.portal_events.push({ id: key('event'), actor: 'legacy-import', bureau: owner.bureau,
      action: 'IMPORT evaluation_workspace', resource: requestId, created: importedAt,
      detail: JSON.stringify({ source: 'evaluation_workspace', sourceId, revision, month: item.monthId, caseId: item.id,
        bureau: item.bureau, division: item.division, examinerId: item.examinerId, examinerName: item.examinerName,
        groupId: item.groupId, groupName: item.groupName, hasPriorArtReport: item.hasPriorArtReport, ranking, sources,
        createdBasis: 'selectionDeadline', selectionDeadline: deadline, referenceBasis: 'applicationDate',
        searchedBasis: 'publishedAt', claimsBasis: 'publication' }) });
  }
  return rows;
}
