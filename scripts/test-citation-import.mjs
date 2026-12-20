import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
import * as rules from '../app/lib/evaluation.ts';

const source = await readFile(new URL('../app/portal/citation-import.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const mod = {};
vm.runInThisContext('(function(require,exports){' + compiled + '\n})')(id => {
  assert.equal(id, '@/app/lib/evaluation');
  return rules;
}, mod);
const { parseCitationImport: parse } = mod;
const example = rules.LITERATURE_IMPORT_EXAMPLE;
const { documents } = JSON.parse(example);
const [patent, paper] = parse(example, [], 5);
assert.equal(patent.rank, 1);
assert.equal(patent.title, documents[0].number);
assert.equal(patent.documentNumber, documents[0].number);
assert.equal(patent.reportMd, documents[0].reportMarkdown);
assert.equal(paper.rank, 2);
assert.equal(paper.kind, 'npl');
assert.equal(paper.bibliography, rules.formatNonPatentCitation(documents[1]));
assert.match(paper.bibliography, /2020-03/);
assert.equal(paper.publicationDate, undefined);
assert.equal(paper.url, documents[1].url);
const fenced = input => '결과입니다.\n```json\n' + input + '\n```\n검토해 주세요.';
assert.deepEqual(parse(fenced(example), [], 2), [patent, paper]);
assert.deepEqual(parse(fenced(JSON.stringify(documents)), [], 2), [patent, paper]);
const existing = Object.freeze([Object.freeze({ ...patent, documentNumber: 'US1234567A' })]);
assert.deepEqual(parse(example, existing, 3), [{ ...patent, rank: 2 }, { ...paper, rank: 3 }]);
const native = { ...patent, title: '검출 장치', relatedClaims: [1,3], publicationDate: '2024-02-29' };
const payload = JSON.stringify({ citations: [native, paper] });
assert.deepEqual(parse(fenced(payload), [], 2), [native, paper]);
assert.deepEqual(parse(JSON.stringify([native]), existing, 2), [{ ...native, rank: 2 }]);
assert.throws(() => parse(example, existing, 2), /1건을 추가/);
assert.throws(() => parse(example, existing, 1), /0건을 추가/);
assert.throws(() => parse(example, [{ ...patent, documentNumber:'kr 2010-0001234a' }], 5), /중복/);
assert.throws(() => parse(payload, [{ ...paper, title:'  ' + paper.title }], 5), /중복/);
assert.throws(() => parse(JSON.stringify([native, { ...native, rank: 2 }]), [], 5), /중복/);
assert.throws(() => parse(example + '\n' + payload, [], 5), /여러 개/);
for (const invalid of ['', '{broken JSON', '[]', '{"citations":[]}', '{"documents":[false]}', 'x'.repeat(600001)]) {
  assert.throws(() => parse(invalid, [], 5));
}
assert.throws(() => parse(JSON.stringify([{ ...documents[0], reportMarkdown: ' ' }]), [], 5), /보고서/);
for (const invalid of [
  { reportMd:'' }, { reportMd:'x'.repeat(30001) }, { publicationDate:'2023-02-29' },
  { relatedClaims:[1,1] }, { relatedClaims:[0] }, { title:'x'.repeat(601) }, { url:'javascript:alert(1)' },
  { documentNumber:'abc' }, { rank:3 }, { unknown:true },
]) assert.throws(() => parse(JSON.stringify({ citations:[{ ...native, ...invalid }] }), [], 5));
const ten = JSON.stringify(Array.from({length:10}, (_, i) => ({ ...documents[0], number:'KR2024000000'+ i +'A' })));
assert.throws(() => rules.parseLiteratureImport(ten), /최대 7문헌/);
assert.equal(parse(ten, [], 10).at(-1).rank, 10);
console.log('Passed portal citation imports, legacy examples and limits, duplicates, partial dates and malformed entries.');
