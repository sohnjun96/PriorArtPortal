import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
import * as rules from '../app/lib/evaluation.ts';

const modules = new Map([['@/app/lib/evaluation', rules]]);
async function load(path) {
  const source = await readFile(new URL('../' + path + '.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = {};
  vm.runInThisContext('(function(require,exports){' + compiled + '\n})')(id => {
    assert.ok(modules.has(id), 'Unmapped import ' + id);
    return modules.get(id);
  }, mod);
  modules.set('@/' + path, mod);
  return mod;
}
await load('app/lib/portal/citations');
const { parseCitationImport: parse, parseResultImport, resultImportExample, resultImportPrompt } = await load('app/portal/citation-import');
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
assert.equal(paper.publicationDate, '2020-03');
for (const key of ['authors','publication','publicationPlace','publisher','volume','issue','pages'])
  assert.equal(paper[key], documents[1][key]);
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
const bare = [{kind:'patent', number:'KR20100001234A'}, {kind:'non-patent', title:'문헌 제목', reportMarkdown:' '}];
const list = parse(JSON.stringify({documents:bare}), [], 5);
assert.deepEqual(list.map(c => c.reportMd), ['', '']);
assert.equal(list[0].title, 'KR20100001234A');
assert.equal(list[1].bibliography, '문헌 제목');
const combined = parseResultImport(fenced(JSON.stringify({documents:bare,overallReportMd:'## 결과'})), [], 5);
assert.equal(combined.overallReportMd, '## 결과');
assert.deepEqual(combined.citations, list);
for (const remaining of [0, 1, 5]) {
  const sample = resultImportExample(remaining);
  const prompt = resultImportPrompt(remaining);
  assert.ok(prompt.includes(sample));
  assert.ok(prompt.includes('overallReportMd'));
  const parsed = parseResultImport(sample, existing, existing.length + remaining);
  assert.equal(parsed.citations.length, Math.min(remaining, 2));
  assert.match(parsed.overallReportMd, /^## 종합 보고서\n/);
  assert.match(parsed.overallReportMd, /D1.*제1항/);
  assert.doesNotMatch(parsed.overallReportMd, /검색|종료/);
  assert(parsed.overallReportMd.length <= 300);
  for (const item of parsed.citations) {
    assert(item.reportMd.startsWith('**관련 청구항**'));
    assert(item.reportMd.includes('| 청구항 구성 | 선행문헌 대응 내용 | 판단 | 근거 위치 |'));
  }
}
for (const shape of [{}, {documents:[]}, {citations:[]}]) {
  const reportOnly = JSON.stringify({...shape, overallReportMd:'  ## 종합 보고서\n\n검토 결과  '});
  assert.deepEqual(parseResultImport(fenced(reportOnly), existing, existing.length),
    {citations:[], overallReportMd:'## 종합 보고서\n\n검토 결과'});
}
for (const invalid of [{documents:null}, {documents:false}, {citations:{unknown:true}},
  {documents:[],citations:[]}, {other:[]}, {overallReportMd:' '}, {overallReportMd:123}]) {
  assert.throws(() => parseResultImport(JSON.stringify({overallReportMd:'보고서',...invalid}), [], 5));
}
assert.throws(() => parseResultImport(JSON.stringify({ documents, overallReportMd:'보고서' }), [patent], 5), /중복/);
assert.throws(() => parseResultImport(example + '\n{"overallReportMd":"다른 보고서"}', [], 5), /여러 개/);
assert.throws(() => parseResultImport(JSON.stringify({documents:bare,overallReportMd:'x'.repeat(120001)}), [], 5));
const nativeBare = [{kind:'patent',documentNumber:'KR 2010-0001234 A', reportMd:null}, {kind:'npl',title:'문헌 제목'}];
assert.deepEqual(parse(JSON.stringify({citations:nativeBare}), [], 5), list);
const acquired = { kind:'npl', title:'문서명', acquiredDate:'2024-02-29', dateNote:'발행일 불명', reportMd:'## 분석' };
const [online] = parse(JSON.stringify([acquired]), [], 5);
assert.equal(online.bibliography, '문서명. 입수일 2024-02-29 (발행일 불명)');
assert.equal(online.reportMd, acquired.reportMd);
assert.equal(parse(JSON.stringify([{kind:'npl', title:'제목', bibliography:'기존 서지정보'}]), [], 5)[0].bibliography, '기존 서지정보');
for (const invalid of [{title:''}, {authors:1}, {publicationDate:'2024-13'}, {acquiredDate:'2023-02-29'}])
  assert.throws(() => parse(JSON.stringify([{...acquired,...invalid}]), [], 5));
for (const invalid of [
  { reportMd:1 }, { reportMd:'x'.repeat(30001) }, { publicationDate:'2023-02-29' },
  { relatedClaims:[1,1] }, { relatedClaims:[0] }, { title:'x'.repeat(601) }, { url:'javascript:alert(1)' },
  { documentNumber:'abc' }, { rank:3 }, { unknown:true },
]) assert.throws(() => parse(JSON.stringify({ citations:[{ ...native, ...invalid }] }), [], 5));
const ten = JSON.stringify(Array.from({length:10}, (_, i) => ({ ...documents[0], number:'KR2024000000'+ i +'A' })));
assert.throws(() => rules.parseLiteratureImport(ten), /최대 7문헌/);
assert.equal(parse(ten, [], 10).at(-1).rank, 10);
console.log('Passed portal citation imports, legacy examples and limits, duplicates, partial dates and malformed entries.');
