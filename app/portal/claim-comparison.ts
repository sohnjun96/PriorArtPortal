import { diffArrays, diffChars } from 'diff';
import type { Lookup } from './types';

export type Version = Lookup['claimSets'][number];

export function originalVersion(sets: Version[]) {
  // The lookup merges an identical original filing into the publication.
  return sets.find(s => s.source === 'application') ?? sets.find(s => s.source === 'publication') ?? sets.at(-1);
}

export function previousVersion(sets: Version[], revision: Version, original: Version) {
  // The API returns amendments newest first, including same-day filings.
  // A publication can repeat an amendment and isn't a step in this sequence.
  if (revision.source !== 'amendment') return revision;
  return sets.slice(sets.indexOf(revision) + 1).find(set => set.source === 'amendment') ?? original;
}

function words(text: string) {
  return text.match(/[\p{L}\p{M}\p{N}]+|\s+|./gu) ?? [];
}

function changes(before: string, after: string) {
  if (before === after) return [{ value: before, added: false, removed: false }];
  if (!before || !after) return [{ value: before || after, added: !before, removed: !after }];
  // Limit work for completely rewritten claims. Fall back to larger units
  // without dropping whitespace or substituting one version's text for another.
  const parts = diffChars(before, after, { maxEditLength: 512 })
    ?? diffArrays(words(before), words(after), { maxEditLength: 512 })
      ?.map(part => ({ ...part, value: part.value.join('') }));
  if (parts) return parts;

  // For very large replacements, keep the common start and end unmarked.
  const a = Array.from(before), b = Array.from(after);
  const limit = Math.min(a.length, b.length);
  let start = 0, end = 0;
  while (start < limit && a[start] === b[start]) start++;
  while (end < limit - start && a.at(-end - 1) === b.at(-end - 1)) end++;
  return [
    { value: a.slice(0, start).join(''), added: false, removed: false },
    { value: a.slice(start, a.length - end).join(''), added: false, removed: true },
    { value: b.slice(start, b.length - end).join(''), added: true, removed: false },
    { value: a.slice(a.length - end).join(''), added: false, removed: false },
  ].filter(part => part.value);
}

export function compareClaims(original: Version, revision: Version, previous = original) {
  const left = new Map(original.claims.map(c => [c.number, c.text]));
  const prior = previous === original ? left : new Map(previous.claims.map(c => [c.number, c.text]));
  const right = new Map(revision.claims.map(c => [c.number, c.text]));
  const numbers = new Set([...left.keys(), ...prior.keys(), ...right.keys()]);
  return [...numbers].sort((a, b) => a - b).map(number => {
    const before = prior.get(number);
    const after = right.get(number);
    return {
      number, originalText: left.get(number), before, after,
      parts: changes(before ?? '', after ?? ''),
    };
  });
}
