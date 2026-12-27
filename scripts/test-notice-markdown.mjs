import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import ts from 'typescript';
import { literatureLink } from '../app/lib/literature-link.ts';
import * as evaluation from '../app/lib/evaluation.ts';

const { LITERATURE_REPORT_TABLE_TEMPLATE } = evaluation;

const require = createRequire(import.meta.url);
const filename = path.resolve(import.meta.dirname, '../app/components/notice-markdown.tsx');
const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  fileName: filename,
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
});
const moduleRecord = { exports: {} };
const localRequire = id => {
  if (id === 'react-markdown') return { __esModule: true, default: Markdown, defaultUrlTransform };
  if (id === 'remark-gfm') return { __esModule: true, default: remarkGfm };
  if (id.endsWith('.css')) return {};
  return require(id);
};
vm.runInNewContext(outputText, { module: moduleRecord, exports: moduleRecord.exports, require: localRequire }, { filename });
const { default: NoticeMarkdown, noticeUrlTransform } = moduleRecord.exports;
const render = markdown => renderToStaticMarkup(React.createElement(NoticeMarkdown, { markdown }));

const html = render(`# 업무 공지

## 대상 선정

**중요** 내용을 *확인*하고 ~~이전 안내~~ 대신 \`새 안내\`를 따르세요.

- 첫 번째 안내
- 두 번째 안내

1. 출원 선정
2. 결과 등록

> 운영 기한을 확인해 주세요.

---

| 업무 | 기한 |
| --- | --- |
| 선정 | 10월 30일 |

\`\`\`text
긴 안내문
\`\`\`

- [x] 안내 확인
- [ ] 결과 등록

[운영 안내](https://example.com/guide) · [내부 링크](/기획국) · [문의](mailto:help@example.com)
`);
for (const expected of ['<h1>업무 공지</h1>', '<h2>대상 선정</h2>', '<strong>중요</strong>', '<em>확인</em>', '<del>이전 안내</del>', '<ul>', '<ol>', '<blockquote>', '<hr/>', '<table>', '<th>업무</th>', '<td>10월 30일</td>', '<pre><code class="language-text">긴 안내문', 'type="checkbox"']) {
  assert(html.includes(expected), `Expected markdown output: ${expected}`);
}
assert(html.includes('href="https://example.com/guide"'));
assert(html.includes('target="_blank" rel="noopener noreferrer"'));
assert(html.includes(' (새 창)'));
assert(html.includes(`href="/${encodeURIComponent('기획국')}"`));
assert(html.includes('href="mailto:help@example.com"'));
assert(html.includes('role="region" aria-label="공지사항 표" tabindex="0"'));

for (const url of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html;base64,AA==', 'vbscript:evil', 'file:///C:/private.txt', 'ftp://example.com', 'https://example.com/\u0001']) {
  assert.equal(noticeUrlTransform(url), '', `Unsafe link must be removed: ${url}`);
}
for (const url of ['https://example.com', 'http://example.com', 'mailto:help@example.com', '/기획국', '#section', './guide']) {
  assert.equal(noticeUrlTransform(url), url);
}
const unsafe = render(`[실행](javascript:alert%281%29)

[데이터](data:text/html;base64,AA==)

<script>alert('xss')</script>

<img src="https://tracking.example/pixel" onerror="alert(1)">

![업무 흐름](https://tracking.example/pixel.png)

[![첨부](https://tracking.example/nested.png)](https://example.com/guide)

\`<script>escaped</script>\`
`);
assert(!unsafe.includes('<script>'));
assert(!unsafe.includes('onerror='));
assert(!unsafe.includes('<img'));
assert(!unsafe.includes('tracking.example'));
assert(!unsafe.includes('href="javascript:'));
assert(!unsafe.includes('href="data:'));
assert(unsafe.includes('업무 흐름'));
assert(unsafe.includes('&lt;script&gt;escaped&lt;/script&gt;'));
assert.equal((unsafe.match(/<a /g) || []).length, 1, 'Image alt text inside a link must not create nested links.');
assert.equal(render('').includes('<div class="notice-markdown"></div>'), true);

function loadComponent(relative, dependencies, name = 'default') {
  const componentPath = path.resolve(import.meta.dirname, relative);
  const compiled = ts.transpileModule(fs.readFileSync(componentPath, 'utf8'), {
    fileName: componentPath,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const componentRecord = { exports: {} };
  vm.runInNewContext(compiled, { module: componentRecord, exports: componentRecord.exports, require(id) {
    if (id in dependencies) return dependencies[id];
    if (id.endsWith('.css')) return {};
    return require(id);
  } }, { filename: componentPath });
  return name === '*' ? componentRecord.exports : componentRecord.exports[name];
}
const AppIcon = loadComponent('../app/components/app-icon.tsx', {});
const LiteratureLink = loadComponent('../app/components/literature-link.tsx', { '@/app/lib/literature-link': { literatureLink }, './app-icon': { __esModule: true, default: AppIcon } });
const { ReportMarkdown, CitationInfo, References } = loadComponent('../app/portal/report-reader.tsx', {
  '@/app/components/notice-markdown': moduleRecord.exports,
  '@/app/components/app-icon': AppIcon, '@/app/components/literature-link': LiteratureLink,
  '@/app/lib/portal/citations': loadComponent('../app/lib/portal/citations.ts', { '@/app/lib/evaluation': evaluation }, '*'),
  '@/app/lib/portal/request-evaluation': {},
  './common': { usePortal: () => ({ dataPrefix: '' }) }, './use-evaluation': {}, './autosave': {}, './evaluation-results': {},
}, '*');
const patent = { kind: 'patent', rank: 1, title: '조명 장치', documentNumber: 'CN114362153A' };
const renderCitation = (citation, fromRequests = true) =>
  renderToStaticMarkup(React.createElement(CitationInfo, { citation, fromRequests }));
const list = renderToStaticMarkup(React.createElement(References, { citations: [patent], selected: 0, fromRequests: true }));
assert.match(list, /<strong>CN114362153A<\/strong><small>조명 장치<\/small>/);
assert.match(renderCitation(patent), /<h2>CN114362153A<\/h2><p>조명 장치<\/p>/);
assert.match(renderCitation(patent, false), /<h2>조명 장치<\/h2><p>CN114362153A<\/p>/);
assert(!renderCitation({ ...patent, title: patent.documentNumber }).includes('<p>CN114362153A</p>'));
const npl = { kind: 'npl', rank: 2, title: '조명 제어', authors: '김연구', publication: '조명학회지' };
assert.match(renderCitation(npl), /<h2 class="pp-reader-reference">김연구\. <strong>조명 제어<\/strong>\. 조명학회지/);
assert.match(renderCitation({ ...npl, bibliography: '별도 인용문' }),
  /<h2>조명 제어<\/h2><p class="pp-reader-reference">별도 인용문<\/p>/);
const renderReport = (markdown, tableLabel) => renderToStaticMarkup(React.createElement(ReportMarkdown, { markdown, tableLabel }));
const overall = renderReport(`청구항 1~3과 5~7을 비교합니다. ~~이전 해석~~

| 항목 | 범위 |
| --- | --- |
| 온도 | 10~20℃ 및 30~40℃ |

\`1~2\` [원문](https://example.test/~patent)`, '종합 보고서 표');
assert(overall.includes('청구항 1~3과 5~7을 비교합니다.'), overall);
assert(overall.includes('aria-label="종합 보고서 표"'));
assert(overall.includes('<td>10~20℃ 및 30~40℃</td>'));
assert(overall.includes('<code>1~2</code>'));
assert(overall.includes('href="https://example.test/~patent"'));
assert.deepEqual(overall.match(/<del>.*?<\/del>/g), ['<del>이전 해석</del>']);
const facts = renderReport('**근거** 문단 [0010]~[0015], [0020]~[0025]\n\n**대비** 도 1~3 및 도 5~7', '문헌 1 보고서 표');
assert(facts.includes('class="pp-reader-facts"'));
assert(facts.includes('문단 [0010]~[0015], [0020]~[0025]'));
assert(facts.includes('도 1~3 및 도 5~7'));
assert(!facts.includes('<del>'));
assert(render('~이전 공지~').includes('<del>이전 공지</del>'));

const LiteratureReader = loadComponent('../app/evaluation/task/literature-reader.tsx', {
  '@/app/lib/evaluation': evaluation,
  '@/app/components/notice-markdown': { __esModule: true, default: NoticeMarkdown },
  '@/app/components/literature-link': { __esModule: true, default: LiteratureLink },
});
const reportTable = String.raw`## 구성 대비표

| 청구항 구성 | 선행문헌 대응 내용 | 근거 위치 |
| :--- | :---: | ---: |
| **검색 단계** | 검색 \| 판별 후 *결과 출력* | 문단 12 |
| 저장 단계 | [원문 근거](https://example.test/evidence) | 15~17쪽, 19~21쪽 |

기존 보고서의 마지막 문단입니다.`;
const document = { kind: 'patent', number: 'KR20100001234A', url: 'https://example.test/patent', reportMarkdown: reportTable };
for (const preview of [true, false]) {
  const rendered = renderToStaticMarkup(React.createElement(LiteratureReader, { document, preview }));
  assert(rendered.includes('<table>'), `The ${preview ? 'live preview' : 'published report'} must render a real table.`);
  assert(rendered.includes('<thead>'));
  assert(rendered.includes('<tbody>'));
  assert(rendered.includes('<th style="text-align:left">청구항 구성</th>'));
  assert(rendered.includes('<th style="text-align:center">선행문헌 대응 내용</th>'));
  assert(rendered.includes('<th style="text-align:right">근거 위치</th>'));
  assert(rendered.includes('<strong>검색 단계</strong>'));
  assert(rendered.includes('검색 | 판별 후 <em>결과 출력</em>'), 'An escaped pipe must remain inside its table cell.');
  assert(rendered.includes('href="https://example.test/evidence"'));
  assert(rendered.includes('15~17쪽, 19~21쪽'));
  assert(rendered.includes('role="region" aria-label="AI 검색 문헌 보고서 표" tabindex="0"'), 'Report tables must keep their own accessible scroll region label.');
  assert(rendered.includes('기존 보고서의 마지막 문단입니다.'));
  assert(!rendered.includes('| :--- |'), 'Markdown delimiter syntax must not leak into the report text.');
  assert(!rendered.includes('aria-label="인용문 복사"'), 'Patent references do not have the non-patent citation control.');
}
const templateReport = renderToStaticMarkup(React.createElement(LiteratureReader, { document: { ...document, reportMarkdown: LITERATURE_REPORT_TABLE_TEMPLATE }, preview: true }));
assert(templateReport.includes('<table>'), 'The editor\'s inserted table template must be accepted by the actual shared renderer.');
assert(templateReport.includes('구성요소 1'));
assert(templateReport.includes('구성요소 2'));
for (const label of ['동일', '실질적 동일', '일부 차이']) assert(templateReport.includes('<td>' + label + '</td>'));
// Verify actual prompt and ZIP examples with the same Markdown renderer used by examiners.
const skill = fs.readFileSync(new URL('../frontier/portal-prior-art/SKILL.md', import.meta.url), 'utf8').replaceAll('\r', '');
const scheduled = JSON.parse(skill.match(/```json\n([\s\S]*?)\n```/)[1]);
const uploaded = JSON.parse(fs.readFileSync(new URL('../frontier/examples/upload.json', import.meta.url), 'utf8'));
const imported = evaluation.parseLiteratureImport(evaluation.LITERATURE_IMPORT_EXAMPLE);
assert.equal(imported.length, uploaded.documents.length);
assert.match(uploaded.overallReportMd, /D1.*제1항/);
assert.doesNotMatch(uploaded.overallReportMd, /검색|종료/);
const parts = doc => doc.reportMarkdown.split('\n').filter(line => /^\| \d+\./.test(line)).map(line => line.split('|')[1].trim());
for (const doc of [...imported, ...uploaded.documents]) {
  assert.deepEqual(parts(doc), parts(imported[0]), 'Use the same claim 1 components across D1, D2 and the PC kit.');
}
for (const doc of [...imported, ...scheduled.documents, ...uploaded.documents]) {
  const report = render(doc.reportMarkdown);
  assert(report.includes('관련 청구항') && report.indexOf('관련 청구항') < report.indexOf('<table>'));
  assert.deepEqual([...report.matchAll(/<th>(.*?)<\/th>/g)].map(match => match[1]),
    ['청구항 구성', '선행문헌 대응 내용', '판단', '근거 위치']);
  const rows = [...report.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].slice(1);
  assert(rows.length >= 2 && rows.every(row => row[1].match(/<td>/g)?.length === 4));
  rows.forEach((row, index) => {
    const cells = [...row[1].matchAll(/<td>(.*?)<\/td>/g)].map(m => m[1]);
    assert(cells[0].startsWith((index+1)+'. '));
    assert(['동일', '실질적 동일', '일부 차이'].includes(cells[2]));
  });
}
const nonPatent = {
  kind: 'non-patent', number: 'fixture citation identifier', authors: 'Kim, J.', title: 'Retrieval', publication: 'Journal',
  publicationPlace: 'Seoul', publisher: 'Press', publicationDate: '2020-06', volume: 'Vol. 10', issue: 'No. 2', pages: 'pp. 101–115',
};
const renderNonPatent = preview => renderToStaticMarkup(React.createElement(LiteratureReader, { document: nonPatent, preview }));
const bibliography = renderNonPatent(false).match(/<details class="tw-bibliographic-details">.*?<\/details>/s)?.[0];
assert(bibliography?.includes('<summary>서지정보</summary>'));
assert(bibliography.includes('class="tw-citation"'));
assert(bibliography.includes('Kim, J. Retrieval. Journal. Seoul : Press. 2020-06, Vol. 10, No. 2, pp. 101–115'));
assert.match(bibliography, /<button\b[^>]*aria-label="인용문 복사"/);
assert(bibliography.includes('<dl>'), 'Individual bibliography fields remain available.');
assert(!renderNonPatent(true).includes('class="tw-citation"'), 'The AI-side preview has no citation block.');
const legacyReference = renderToStaticMarkup(React.createElement(LiteratureReader, { document: { kind: 'legacy', number: '기존에 입력한 논문 서지정보' } }));
assert(!legacyReference.includes('aria-label="인용문 복사"'), 'Legacy references have no structured citation control.');
console.log('Markdown passed: literal report ranges, explicit strikethrough, safe rendering, accessible tables and non-patent citations.');
