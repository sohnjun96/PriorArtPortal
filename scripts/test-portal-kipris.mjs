import assert from 'node:assert/strict';
import { mock } from 'node:test';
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
const common = await moduleFor('portal/common');
const revisions = await moduleFor('portal/claim-history', { './common': common });
const provider = await moduleFor('portal/kipris', {
  'fast-xml-parser': xml,
  '@/app/lib/patent-number': await moduleFor('patent-number'),
  '@/app/lib/patent-document': await moduleFor('patent-document', { 'fast-xml-parser': xml }),
  '@/app/lib/db': { recordApiUsage: async () => {}, WORKSPACE_USER_ID: '샘플' },
  '@/app/lib/kipris-usage': { recordKiprisApiCall() {} },
  '@/app/lib/runtime-env': { envValue: name => live ? process.env[name] : 'test-only-key' },
  './common': common,
  './claim-history': revisions,
});
const application = '1020200093844';
if (live) {
  assert.ok(process.env.KIPRIS_API_KEY, 'Configure KIPRIS_API_KEY before --live');
  const data = await provider.lookupApplication(application);
  assert.equal(data.publicationNumber, '1020220014141');
  assert.deepEqual(data.claimSets.slice(-3).map(s => [s.source, s.sourceDate, s.claims.length]), [
    ['amendment', '2026-10-15', 13], ['amendment', '2025-12-01', 15], ['publication', '2022-02-04', 20],
  ]);
  const [second, first, publication] = data.claimSets.slice(-3);
  assert.deepEqual(second.claims.map(c => c.number), [1, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 20]);
  assert.deepEqual(first.claims.filter(c => [2, 19].includes(c.number)), publication.claims.filter(c => [2, 19].includes(c.number)));
  assert.equal(new Set(data.claimSets.map(s => s.claimSetId)).size, data.claimSets.length);
  assert.ok(!second.claims.some(c => /<\/?(br|ins|del)\b/i.test(c.text)));
  assert.ok(data.history.some(h => h.title.includes('보정')));
  const pdf = await provider.publicationPdf(application);
  assert.equal(pdf.headers.get('Content-Type'), 'application/pdf');
  assert.ok((await pdf.arrayBuffer()).byteLength > 5);
  console.log('Verified public sample XML, filing versions, claim numbers and publication PDF.');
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
  let legal = '';
  let events = '<amendmentHistoryInfo><applicationNumber>' + application + '</applicationNumber>' +
    '<receiptSendDate>20251201</receiptSendDate><receiptSendDocumentName>보정서</receiptSendDocumentName></amendmentHistoryInfo>';
  let details = '';
  const notices = {};
  const calls = [];
  const ok = body => new Response('<response><header><resultCode>00</resultCode></header><body>' + body + '</body></response>');
  globalThis.fetch = async (input, options) => {
    const url = new URL(input);
    calls.push(url.pathname);
    assert.equal(url.origin, 'https://plus.kipris.or.kr');
    assert.equal(options.redirect, 'manual');
    if (url.pathname.endsWith('fileToss.jsp')) return new Response(url.searchParams.get('arg') === 'pdf' ? '%PDF-1.7' : file);
    assert.equal(url.searchParams.get('applicationNumber'), application);
    if (url.pathname.includes('/IntermediateDocumentOPService/')) {
      const op = url.pathname.split('/').pop();
      assert.equal(url.searchParams.get('accessKey'),'test-only-key');
      if (op==='pdfInfoV2') assert.equal(url.searchParams.get('sendNumber'),'952026001234501');
      assert.ok(op in notices);
      return new Response('<response><header><resultCode/><resultMsg/></header><body><items>' + notices[op] + '</items></body></response>');
    }
    if (url.pathname.endsWith('getBibliographyDetailInfoSearch')) {
      return ok('<item><biblioSummaryInfoArray><biblioSummaryInfo>' + fields + '</biblioSummaryInfo></biblioSummaryInfoArray>' +
        '<claimInfoArray><claimInfo><claim>Unverified text</claim></claimInfo></claimInfoArray>' + legal + '</item>');
    }
    if (url.pathname.endsWith('amendmentHistoryInfo')) {
      if (!historyAvailable) throw Error('test-only-key');
      return ok('<items>' + events + '</items>');
    }
    if (url.pathname.endsWith('amendmentHistoryDetailInfo')) {
      if (!details) throw Error('test-only-key');
      return ok('<items>' + details + '</items>');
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
    // Same-day amendments can arrive out of order. The document identifiers determine the chain.
    historyAvailable = true;
    const eventKey = n => `<applicationNumber>${application}</applicationNumber>
      <receiptSendSerialNumber>${n}</receiptSendSerialNumber><receiptSendNumber>110${n}</receiptSendNumber>`;
    const filing = n => n === 1 ? ['20200728', '특허출원서', '수리'] : ['20251201', '보정서', '보정승인간주'];
    events = [3, 1, 2].map(n => `<amendmentHistoryInfo>${eventKey(n)}
      <receiptSendDate>${filing(n)[0]}</receiptSendDate><receiptSendDocumentName>${filing(n)[1]}</receiptSendDocumentName>
      </amendmentHistoryInfo>`).join('');
    legal = '<legalStatusInfoArray>' + [3, 2, 1].map(n => `<legalStatusInfo><receiptNumber>1-1-0${n}</receiptNumber>
      <receiptDate>${filing(n)[0]}</receiptDate><documentName>${filing(n)[1]}</documentName>
      <commonCodeName>${filing(n)[2]} (status)</commonCodeName></legalStatusInfo>`).join('') + '</legalStatusInfoArray>';
    const change = (n, number, code, content, previous = '', diff = '') =>
      `<amendmentHistoryDetailInfo>${eventKey(n)}<petitionclauseNumber>${number}</petitionclauseNumber>
      <changeTypeCode>${code}</changeTypeCode><petitionclause>${content}</petitionclause>
      <transferReceiptDocNumber>${previous}</transferReceiptDocNumber><transferPetitionclause>${diff}</transferPetitionclause>
      </amendmentHistoryDetailInfo>`;
    const start = change(1, 2, 'I', '두 번째 공개 원문') + change(1, 1, 'I', '첫 번째&lt;br /&gt;공개 원문');
    const first = change(2, 2, 'D', '') + change(2, 3, 'I', '추가항');
    const second = change(3, 3, 'A', '수정항', '1102', '&lt;Del&gt;추가&lt;/Del&gt;&lt;Ins&gt;수정&lt;/Ins&gt;항');
    details = second + start + first;
    const versions = await provider.lookupApplication(application);
    assert.deepEqual(versions.warnings, []);
    assert.deepEqual(versions.claimSets.map(s => s.sourceDocumentId), ['1103', '1102', '1020220014141']);
    assert.deepEqual(versions.claimSets.map(s => s.claims.map(c => c.number)), [[1, 3], [1, 3], [1, 2]]);
    assert.equal(versions.claimSets[0].claims[1].text, '수정항');
    assert.equal(versions.claimSets[1].claims[1].text, '추가항');
    assert.equal(versions.claimSets[0].claims[0].text, '첫 번째\n공개 원문');
    assert.equal(versions.claimSets[2].claimSetId, found.claimSets[0].claimSetId);
    assert.equal(versions.history.length, 3);
    details = start + first + second;
    const ids = async () => (await provider.lookupApplication(application)).claimSets.map(s => s.claimSetId);
    const expected = versions.claimSets.map(s => s.claimSetId);
    assert.deepEqual(await ids(), expected);
    const accepted = legal;
    legal = accepted.replace('보정승인간주', '보정각하');
    assert.deepEqual(await ids(), expected.slice(1));
    legal = accepted;
    for (const bad of ['', second + second, second.replace('1102', '1101'), second.replace('수정항', '불일치'),
      second.replace('수정항', '<img/>'), change(3, 2, 'D', ''), change(3, 1, 'X', '의미 불명')]) {
      details = start + first + bad;
      assert.deepEqual(await ids(), expected.slice(1));
    }
    for (const bad of ['', start + second, start.replace('첫 번째', '불일치') + first + second,
      (start + first + second).replace(application, '1020200000001')]) {
      details = bad;
      const fallback = await provider.lookupApplication(application);
      assert.deepEqual(fallback.claimSets.map(s => s.claimSetId), expected.slice(2));
      assert.ok(fallback.warnings.length && !JSON.stringify(fallback).includes('test-only-key'));
    }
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
    fields = summary;
    const number = '952026001234501', later = '952026001234502';
    const action = (name,num,date) => '<legalStatusInfo><documentName>' + name + '</documentName>' +
      '<receiptNumber>' + num + '</receiptNumber><receiptDate>' + date + '</receiptDate>' +
      '<commonCodeName>발송처리완료</commonCodeName></legalStatusInfo>';
    const grant = action('특허결정서','952026001234503','20261025');
    notices.bibliographicInfo = '';
    legal = '<legalStatusInfoArray>' + grant + action('의견제출통지서',number,'20260203').replace('발송처리완료','발송대기') + '</legalStatusInfoArray>';
    assert.deepEqual((await provider.examinationHistory(application)).map(e => e.kind),['grant']);
    const notice = (op,num,fields) => '<' + op + '><applicationNumber>' + application + '</applicationNumber>' +
      '<sendNumber>' + num + '</sendNumber>' + fields + '</' + op + '>';
    legal = '<legalStatusInfoArray>' + grant + action('의견제출통지서',number,'20260203') +
      action('의견제출통지서',later,'20260503') + action('등록료납부서','952026001234504','20261026') + '</legalStatusInfoArray>';
    notices.bibliographicInfo = notice('bibliographicInfo',later,'<sendDate>20260503</sendDate>') +
      notice('bibliographicInfo',number,'<sendDate>20260203</sendDate>');
    notices.rejectDecisionInfo = notice('rejectDecisionInfo',later,'<rejectionContentDetail>다음 통지</rejectionContentDetail>') +
      notice('rejectDecisionInfo',number,'<rejectionContentDetail><p>첫 문단</p><p>둘째 문단</p></rejectionContentDetail>' +
        '<attachmentfileContent><![CDATA[<p>인용발명 1: KR20190001234A</p>]]></attachmentfileContent>');
    notices.additionRejectInfo = notice('additionRejectInfo',number,'<additionRejectionContent>추가 문단</additionRejectionContent>');
    notices.examineResultInfo = notice('examineResultInfo',number,'<refusalLawTabularstatement>특허법 제29조 제1항</refusalLawTabularstatement>');
    const eventsForTest = await provider.examinationHistory(application);
    assert.deepEqual(eventsForTest.map(e => e.kind),['grant','notice','notice']);
    const [one,two] = await provider.examinationNotices(application,eventsForTest.slice(1));
    assert.deepEqual([one.reasons,one.laws,one.attachments],['첫 문단\n둘째 문단\n추가 문단','특허법 제29조 제1항','인용발명 1: KR20190001234A']);
    assert.deepEqual([two.reasons,two.laws,two.attachments],['다음 통지','','']);
    let slots=0;
    const download=()=>provider.examinationNoticePdf(application,one.event,send=>{slots++; return send();});
    const path='<filePath>http://plus.kipris.or.kr/openapi/fileToss.jsp?arg=pdf</filePath>';
    const info=notice('pdfInfoV2',number,path);
    notices.pdfInfoV2=notice('pdfInfoV2',later,path.replace('arg=pdf','arg=other'))+info;
    assert.equal(new TextDecoder().decode(await download()),'%PDF-1.7');
    assert.equal(slots,2);
    notices.pdfInfoV2='';
    assert.equal(await download(),undefined);
    for (const bad of [info.replace(application,'1020200000000'),info.replace(number,later),info+info]) {
      notices.pdfInfoV2=bad;
      await assert.rejects(download,{code:'NOTICE_PDF_UNVERIFIED'});
    }
    assert.equal(slots,6);
    notices.pdfInfoV2=info.replace('plus.kipris.or.kr','example.invalid');
    await assert.rejects(download,{code:'NOTICE_PDF_UNAVAILABLE'});
    assert.equal(slots,7);
    notices.pdfInfoV2=info.replace('arg=pdf','arg=xml');
    await assert.rejects(download,{code:'NOTICE_PDF_UNAVAILABLE'});
    assert.equal(slots,9);
    await assert.rejects(provider.examinationNoticePdf(application,one.event,()=>Promise.resolve(new Response(null,{status:429}))),
      {code:'KIPRIS_RATE_LIMIT'});
    // Only the failed read is repeated and every attempt has to use the shared dispatcher.
    const success = globalThis.fetch;
    const historyOp = 'getBibliographyDetailInfoSearch', indexOp = 'bibliographicInfo';
    async function checkRead(sequence, failures, expectedCode) {
      const sent = [];
      let scheduled = 0;
      const timeout = mock.method(AbortSignal,'timeout');
      const delay = mock.method(globalThis,'setTimeout',resolve=>queueMicrotask(resolve));
      globalThis.fetch = async (url,options) => {
        sent.push(url.pathname.split('/').pop());
        const failure = failures.shift();
        if (failure instanceof Error) throw failure;
        return failure ?? success(url,options);
      };
      try {
        const read = provider.examinationHistory(application,send=>{scheduled++;return send();});
        if (expectedCode) {
          await assert.rejects(read,e=>e.code===expectedCode && !e.message.includes('test-only-key'));
        } else assert.deepEqual(await read,eventsForTest);
        assert.deepEqual(sent,sequence);
        assert.equal(scheduled,sent.length);
        assert.deepEqual(timeout.mock.calls.map(c=>c.arguments[0]),sequence.map(()=>40_000));
        const retries=sequence.length-new Set(sequence).size;
        assert.deepEqual(delay.mock.calls.map(c=>c.arguments[1]),Array(retries).fill(3_000));
      } finally {
        globalThis.fetch=success;
        delay.mock.restore();
        timeout.mock.restore();
      }
    }
    const status = code => new Response('test-only-key',{status:code});
    await checkRead([historyOp,historyOp,indexOp],[new TypeError('test-only-key')]);
    await checkRead([historyOp,indexOp,indexOp],[null,status(503)]);
    await checkRead([historyOp,historyOp,indexOp],[new Response('<response><header>')]);
    await checkRead([historyOp,historyOp],[new Response(''),new Response('<bad')],'HISTORY_XML');
    await checkRead([historyOp,historyOp],[new DOMException('test-only-key','TimeoutError'),
      new DOMException('test-only-key','TimeoutError')],'HISTORY_TIMEOUT');
    await checkRead([historyOp,indexOp,indexOp],[null,new DOMException('test-only-key','TimeoutError')]);
    await checkRead([historyOp,indexOp,indexOp],[null,new DOMException('test-only-key','TimeoutError'),
      new DOMException('test-only-key','TimeoutError')],'NOTICE_TIMEOUT');
    await checkRead([historyOp,indexOp,indexOp],[null,status(502),status(503)],'NOTICE_SERVER');
    await checkRead([historyOp],[status(403)],'HISTORY_REJECTED');
    await checkRead([historyOp,indexOp],[null,status(429)],'KIPRIS_RATE_LIMIT');
    await checkRead([historyOp],[new Response('<response><header><resultCode>05</resultCode><resultMsg>test-only-key</resultMsg></header></response>')],'HISTORY_REJECTED');
    const completeLegal = legal;
    fields = summary.replace('10-2020-0093844','10-2020-9999999');
    await assert.rejects(provider.examinationHistory(application),{code:'HISTORY_APPLICATION_UNVERIFIED'});
    fields = summary;
    legal = '';
    await assert.rejects(provider.examinationHistory(application),{code:'HISTORY_MISSING'});
    legal = '<legalStatusInfoArray><legalStatusInfo/></legalStatusInfoArray>';
    await assert.rejects(provider.examinationHistory(application),{code:'HISTORY_MISSING'});
    legal = completeLegal.replace('952026001234503','');
    await assert.rejects(provider.examinationHistory(application),{code:'HISTORY_DISPATCH_INCOMPLETE'});
    legal = completeLegal;
    notices.bibliographicInfo = notices.bibliographicInfo.replace('20260203','20260202');
    await checkRead([historyOp,indexOp],[],'HISTORY_DISPATCH_CONFLICT');
    notices.bibliographicInfo = notices.bibliographicInfo.replace(application,'1020200000000');
    await checkRead([historyOp,indexOp],[],'NOTICE_DISPATCH_UNVERIFIED');
    notices.rejectDecisionInfo = notices.rejectDecisionInfo.replace(application,'1020200000000');
    await assert.rejects(provider.examinationNotices(application,[one.event]),err => err.status === 502);
    globalThis.fetch = async () => { throw Error('test-only-key'); };
    await assert.rejects(provider.publicationPdf(application), err => err.status === 502 && !err.message.includes('test-only-key'));
    await assert.rejects(provider.lookupApplication(application), err =>
      err.status === 502 && err.message.includes('서지정보') && !err.message.includes('test-only-key'));
    console.log('Portal KIPRIS offline checks passed.');
  } finally { globalThis.fetch = originalFetch; }
}
