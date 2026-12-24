import assert from 'node:assert/strict';
import { compareClaims, originalVersion, previousVersion } from '../app/portal/claim-comparison.ts';

const publication = { source: 'publication', claims: [{ number: 1, text: '공개된 청구항' }] };
const original = { source: 'application', claims: [
  { number: 1, text: '제어부의 온도를\n10도 이하로 유지하는 장치.' },
  { number: 2, text: '삭제할 청구항' },
  { number: 4, text: '제1항에 있어서,  센서를 포함하는 장치.' },
] };
const amendment = { source: 'amendment', claims: [
  { number: 1, text: '제어부의 온도를\n12도 이하로 유지하는 장치.' },
  { number: 3, text: '새로운 청구항' },
  original.claims[2],
] };

assert.equal(originalVersion([amendment, original, publication]), original);
assert.equal(originalVersion([amendment, publication]), publication);
assert.equal(originalVersion([publication]), publication);
assert.equal(originalVersion([]), undefined);

const rows = compareClaims(original, amendment);
assert.deepEqual(rows.map(row => row.number), [1, 2, 3, 4]);
const marked = (row, key) => row.parts.filter(part => part[key]).map(part => part.value).join('');
assert.equal(marked(rows[0], 'removed'), '0');
assert.equal(marked(rows[0], 'added'), '2');
assert.equal(marked(rows[1], 'removed'), '삭제할 청구항');
assert.equal(rows[1].after, undefined);
assert.equal(marked(rows[2], 'added'), '새로운 청구항');
assert.equal(rows[2].before, undefined);
assert.equal(marked(rows[3], 'added') + marked(rows[3], 'removed'), '');

function checkText({ parts, before, after }) {
  assert.equal(parts.filter(p => !p.added).map(p => p.value).join(''), before ?? '');
  assert.equal(parts.filter(p => !p.removed).map(p => p.value).join(''), after ?? '');
}
rows.forEach(checkText);
const second = { source: 'amendment', claims: [
  { number: 1, text: '제어부의 온도를\n15도 이하로 유지하는 장치.' },
  original.claims[2],
] };
const versions = [second, amendment, original, publication];
assert.equal(previousVersion(versions, second, original), amendment);
assert.equal(previousVersion(versions, amendment, original), original);
assert.equal(previousVersion(versions, publication, original), publication);
assert.equal(previousVersion([amendment, publication], amendment, publication), publication);
const revised = compareClaims(original, second, previousVersion(versions, second, original));
revised.forEach(checkText);
assert.deepEqual(revised.map(row => row.number), [1, 2, 3, 4]);
assert.equal(revised[0].originalText, original.claims[0].text);
assert.equal(marked(revised[0], 'removed'), '2');
assert.equal(marked(revised[0], 'added'), '5');
assert.equal(marked(revised[1], 'removed'), '');
assert.equal(revised[2].originalText, undefined);
assert.equal(marked(revised[2], 'removed'), '새로운 청구항');
compareClaims(publication, publication).forEach(checkText);
const long = word => ({ claims: [{ number: 1, text: '같은 시작\n' + word.repeat(800) + ' 같은 끝' }] });
const [rewrite] = compareClaims(long('가'), long('나'));
checkText(rewrite);
assert.equal(marked(rewrite, 'added'), '나'.repeat(800));
const [largeInsertion] = compareClaims(long(''), long('센서 '));
checkText(largeInsertion);
assert.equal(marked(largeInsertion, 'added'), '센서 '.repeat(800));
assert.equal(marked(largeInsertion, 'removed'), '');
console.log('Claim comparison passed');
