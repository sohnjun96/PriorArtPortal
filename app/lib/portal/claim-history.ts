import { digest, iso } from './common';

type Claim = { number: number; text: string };
export type ClaimSet = {
  claimSetId: string; source: 'publication' | 'application' | 'amendment'; sourceDocumentId?: string; sourceDate: string;
  versionLabel: string; verifiedAt?: string; claims: Claim[];
};
export type Filing = { serial: number; receipt: string; date: string; title: string };
export type LegalEvent = { receipt: string; date: string; title: string; status: string };
export type Change = {
  serial: number; receipt: string; number: number; code: string;
  content: string; previousReceipt: string; diff: string;
};

// KIPRIS returns escaped line breaks in the text and Ins/Del markup in a separate comparison.
function body(value: string) {
  return value.replace(/<br\s*\/?>/gi, '\n').replace(/\r\n?/g, '\n').trim();
}

function matchesDiff(change: Change, before: string, after: string) {
  if (!change.diff) return true;
  const oldText = change.diff.replace(/<Ins>[\s\S]*?<\/Ins>/gi, '').replace(/<\/?Del>/gi, '');
  const newText = change.diff.replace(/<Del>[\s\S]*?<\/Del>/gi, '').replace(/<\/?Ins>/gi, '');
  return body(oldText) === before && body(newText) === after;
}

function applyChanges(active: Map<number, { receipt: string; text: string }>, event: Filing, changes: Change[]) {
  const seen = new Set<number>();
  for (const change of changes) {
    const { number, code, previousReceipt } = change;
    if (change.receipt !== event.receipt || !Number.isSafeInteger(number) || number < 1 || seen.has(number)) return false;
    seen.add(number);
    const prior = active.get(number);
    if (previousReceipt && prior?.receipt !== previousReceipt) return false;
    if (code === 'D') {
      if (!prior) return false;
      active.delete(number);
      continue;
    }
    const text = body(change.content);
    if (!text || /<\/?[a-z][^>]*>/i.test(text) || text === '삭제') return false;
    if (code === 'I') {
      if (prior) return false;
    } else if (code === 'A') {
      if (!prior || !previousReceipt || !matchesDiff(change, prior.text, text)) return false;
    } else return false;
    active.set(number, { receipt: event.receipt, text });
  }
  return seen.size > 0 && active.size > 0;
}

export async function claimHistory(input: {
  number: string; applicationDate: string; today: string; publication: ClaimSet;
  legal: LegalEvent[]; filings: Filing[]; changes: Change[]; byteBudget: number;
}) {
  const { number, applicationDate, today, publication, legal, filings, changes } = input;
  const versions: ClaimSet[] = [];
  const ordered = [...filings].sort((a, b) => a.serial - b.serial);
  const known = new Set(ordered.map(event => event.receipt));
  if (known.size !== ordered.length) return versions;
  // An intervening amendment missing from the monthly feed makes later snapshots uncertain.
  const missing = legal.filter(h => /명세서.*보정.*보정서|^보정서$/.test(h.title) && !known.has(h.receipt));
  const groups = new Map<number, Change[]>();
  for (const change of changes) {
    if (ordered[change.serial - 1]?.receipt !== change.receipt) return versions;
    const group = groups.get(change.serial) ?? [];
    group.push(change);
    groups.set(change.serial, group);
  }
  const active = new Map<number, { receipt: string; text: string }>();
  let remaining = input.byteBudget;
  let matchedPublication = false;
  const published = new Map(publication.claims.map(c => [c.number, c.text]));

  // A missing revision invalidates all dependent revisions. Earlier snapshots remain independent.
  for (const [i, event] of ordered.entries()) {
    const { serial, receipt, date } = event;
    if (serial !== i + 1 || !/^\d+$/.test(receipt) || !date ||
        date > today || (i === 0 ? date !== applicationDate : date < ordered[i - 1].date)) break;
    const records = legal.filter(h => h.receipt === receipt);
    if (records.length !== 1 || records[0].date !== date) break;
    const status = records[0].status.split('(')[0].trim();
    if (i === 0) {
      if (!event.title.includes('출원서') || !records[0].title.includes('출원서') || status !== '수리') break;
    } else {
      if (missing.some(h => h.date <= date) || !event.title.includes('보정서') || !records[0].title.includes('보정서') ||
          !['보정승인간주', '보정승인'].includes(status)) break;
    }
    if (!applyChanges(active, event, groups.get(serial) ?? [])) break;
    const claims = Array.from(active, ([number, entry]) => ({ number, text: entry.text })).sort((a, b) => a.number - b.number);
    if (i === 0 && !claims.every((claim, index) => claim.number === index + 1)) break;
    const sameAsPublication = claims.length === published.size && claims.every(c => published.get(c.number) === c.text);
    if (sameAsPublication && date <= publication.sourceDate) matchedPublication = true;
    if (i === 0 && sameAsPublication) continue;
    // A publication preceding the first amendment must agree with the original claims.
    if (!matchedPublication && date > publication.sourceDate) break;

    const versionLabel = (i === 0 ? '최초 출원' : i + '차 보정') + ' · ' + date;
    const version: ClaimSet = {
      claimSetId: 'cs_' + await digest(JSON.stringify([number, receipt, date, claims])),
      source: i === 0 ? 'application' : 'amendment', sourceDocumentId: receipt,
      sourceDate: date, versionLabel, verifiedAt: iso(), claims,
    };
    remaining -= new TextEncoder().encode(JSON.stringify(version)).length + 1;
    if (remaining < 0) break;
    versions.push(version);
  }
  return matchedPublication ? versions.reverse() : [];
}
