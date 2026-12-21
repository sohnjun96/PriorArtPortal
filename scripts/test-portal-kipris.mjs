import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
import * as xml from 'fast-xml-parser';

// Exercise the Worker provider without loading production bindings or persisting any data.
async function moduleFor(name, dependencies = {}) {
  const source = await readFile(new URL('../app/lib/' + name + '.ts', import.meta.url), 'utf8');
  const result = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  vm.runInThisContext('(function(require,exports){' + result.outputText + '\n})')(key => {
    assert.ok(Object.hasOwn(dependencies, key), 'Unexpected dependency ' + key);
    return dependencies[key];
  }, exports);
  return exports;
}
const live = process.argv.includes('--live');
const provider = await moduleFor('portal/kipris', {
  'fast-xml-parser': xml,
  '@/app/lib/patent-number': await moduleFor('patent-number'),
  '@/app/lib/patent-document': await moduleFor('patent-document', { 'fast-xml-parser': xml }),
  '@/app/lib/db': { recordApiUsage: async () => {}, WORKSPACE_USER_ID: '샘플' },
  '@/app/lib/kipris-usage': { recordKiprisApiCall() {} },
  '@/app/lib/runtime-env': { envValue: name => live ? process.env[name] : 'test-only-key' },
  './common': await moduleFor('portal/common'),
});
const application = '1020200093844';
if (live) {
  assert.ok(process.env.KIPRIS_API_KEY, 'Configure KIPRIS_API_KEY before --live');
  const data = await provider.lookupApplication(application);
  assert.equal(data.publicationNumber, '1020220014141');
  assert.equal(data.claimSets.length, 1);
  assert.equal(data.claimSets[0].claims.length, 20);
  assert.ok(data.history.some(h => h.title.includes('보정')));
  const pdf = await provider.publicationPdf(application);
  assert.equal(pdf.headers.get('Content-Type'), 'application/pdf');
  assert.ok((await pdf.arrayBuffer()).byteLength > 5);
  console.log('Verified public sample XML, amendment history warnings, and publication PDF.');
} else {
  const originalFetch = globalThis.fetch;
  const summary = '<applicationNumber>10-2020-0093844</applicationNumber><applicationDate>2020.07.28</applicationDate>' +
    '<inventionTitle>시험용 문서</inventionTitle><openNumber>10-2022-0014141</openNumber><openDate>2022.02.04</openDate>';
  const sampleXml = `<KR_OpenPatent><KR_Bibliographic>
    <KR_ApplicationInformation><KR_ApplicationNumber>${application}</KR_ApplicationNumber></KR_ApplicationInformation>
    <KR_OpenNumber>1020220014141</KR_OpenNumber><KR_OpenDate>2022년02월04일</KR_OpenDate>
    <KR_RequestInformation><KR_ClaimCount>2</KR_ClaimCount></KR_RequestInformation>
    <KR_CPCInformation><KR_MainClassification value="I">D06F 34/26 (2020.02)</KR_MainClassification></KR_CPCInformation>
    </KR_Bibliographic><PatentCAFDOC><claims>
    <claim num="1"><claim-text>첫 번째<br/>공개 원문</claim-text></claim>
    <claim num="2"><claim-text>두 번째 공개 원문</claim-text></claim>
    </claims></PatentCAFDOC></KR_OpenPatent>`;
  let fields = summary;
  let file = sampleXml;
  const fileInfo = '<fullTextFileInfo><docName>pub.xml</docName><path>https://plus.kipris.or.kr/openapi/fileToss.jsp?arg=xml</path></fullTextFileInfo>';
  let files = fileInfo;
  let historyAvailable = true;
  const calls = [];
  const ok = body => new Response('<response><header><resultCode>00</resultCode></header><body>' + body + '</body></response>');
  globalThis.fetch = async (input, options) => {
    const url = new URL(input);
    calls.push(url.pathname);
    assert.equal(url.origin, 'https://plus.kipris.or.kr');
    assert.equal(options.redirect, 'manual');
    if (url.pathname.endsWith('fileToss.jsp')) return new Response(url.searchParams.get('arg') === 'pdf' ? '%PDF-1.7' : file);
    assert.equal(url.searchParams.get('applicationNumber'), application);
    if (url.pathname.endsWith('getBibliographyDetailInfoSearch')) {
      return ok('<item><biblioSummaryInfoArray><biblioSummaryInfo>' + fields + '</biblioSummaryInfo></biblioSummaryInfoArray>' +
        '<claimInfoArray><claimInfo><claim>Unverified text</claim></claimInfo></claimInfoArray></item>');
    }
    if (url.pathname.endsWith('amendmentHistoryInfo')) {
      if (!historyAvailable) throw Error('test-only-key');
      return ok('<items><amendmentHistoryInfo><applicationNumber>' + application + '</applicationNumber>' +
        '<receiptSendDate>20251201</receiptSendDate><receiptSendDocumentName>보정서</receiptSendDocumentName></amendmentHistoryInfo></items>');
    }
    if (url.pathname.endsWith('getPubFullTextInfoSearch')) {
      return ok('<item><path>https://plus.kipris.or.kr/openapi/fileToss.jsp?arg=pdf</path></item>');
    }
    if (url.pathname.endsWith('patentFullTextFileInfo')) {
      return ok('<items>' + files + '</items>');
    }
    throw Error('Unexpected operation');
  };
  try {
    const found = await provider.lookupApplication('10-2020-0093844');
    assert.deepEqual(found.cpc, ['D06F 34/26']);
    assert.deepEqual(found.claimSets.map(s => s.source), ['publication']);
    assert.equal(found.claimSets[0].claims[0].text, '첫 번째\n공개 원문');
    assert.ok(!JSON.stringify(found).includes('Unverified text'));
    assert.equal(found.history[0].date, '2025-12-01');
    assert.match(found.warnings.join(' '), /보정 이력/);
    for (const tag of ['fullTextFileInfo', 'filePathInfo']) {
      files = '<item>' + fileInfo.replaceAll('fullTextFileInfo', tag) + '</item>';
      const wrapped = await provider.lookupApplication(application);
      assert.equal(wrapped.claimSets[0].claimSetId, found.claimSets[0].claimSetId);
    }
    files = fileInfo;
    file = '<truncated';
    await assert.rejects(provider.lookupApplication(application), err => err.status === 502 && err.message.includes('공개공보 원문'));
    file = sampleXml;
    historyAvailable = false;
    const partial = await provider.lookupApplication(application);
    assert.match(partial.warnings.join(' '), /이력 서비스/);
    assert.equal(partial.claimSets[0].claimSetId, found.claimSets[0].claimSetId);
    assert.ok(!JSON.stringify(partial).includes('test-only-key'));
    file = sampleXml.replace('첫 번째', '변경');
    assert.notEqual((await provider.lookupApplication(application)).claimSets[0].claimSetId, found.claimSets[0].claimSetId);
    for (const bad of [sampleXml.replace(application, '1020200000000'), sampleXml.replace('1020220014141', '1020220000000'),
      sampleXml.replace('num="2"', 'num="1"'), sampleXml.replace('>2</KR_ClaimCount>', '>3</KR_ClaimCount>'),
      sampleXml.replace('첫 번째', '<img src="unknown"/>'), sampleXml.slice(0, 40)]) {
      file = bad;
      await assert.rejects(provider.lookupApplication(application), err => [422, 502].includes(err.status));
    }
    for (const bad of [summary.replace('10-2022-0014141', ''), summary.replace('2022.02.04', '2099.01.01'),
      summary.replace('2022.02.04', '2022.02.30'), summary.replace('10-2020-0093844', '10-2020-0000001')]) {
      calls.length = 0;
      fields = bad;
      await assert.rejects(provider.lookupApplication(application), err => [422, 502].includes(err.status));
      assert.equal(calls.length, 1, 'Unknown publication status must block follow-up requests');
    }
    calls.length = 0;
    fields = '';
    await assert.rejects(provider.lookupApplication(application), err => err.status === 422 && err.message.includes('출원번호'));
    assert.equal(calls.length, 1);
    const pdf = await provider.publicationPdf(application);
    assert.equal(await pdf.text(), '%PDF-1.7');
    assert.equal(pdf.headers.get('Cache-Control'), 'private, no-store');
    globalThis.fetch = async () => { throw Error('test-only-key'); };
    await assert.rejects(provider.publicationPdf(application), err => err.status === 502 && !err.message.includes('test-only-key'));
    await assert.rejects(provider.lookupApplication(application), err =>
      err.status === 502 && err.message.includes('서지정보') && !err.message.includes('test-only-key'));
    console.log('Portal KIPRIS offline checks passed.');
  } finally { globalThis.fetch = originalFetch; }
}
