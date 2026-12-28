import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { recordApiUsage, WORKSPACE_USER_ID } from '@/app/lib/db';
import { recordKiprisApiCall } from '@/app/lib/kipris-usage';
import { assertPdfBytes, boundedBytes, createPatentDocumentService, validatedDocumentUrl } from '@/app/lib/patent-document';
import { normalizeApplicationNumber } from '@/app/lib/patent-number';
import { envValue } from '@/app/lib/runtime-env';
import { digest, iso, PortalError } from './common';
import { claimHistory, type ClaimSet } from './claim-history';
import type { ExamEvent, NoticeSource } from './utilization';

const base = 'https://plus.kipris.or.kr';
const notices = '/openapi/rest/IntermediateDocumentOPService/';
const paths = {
  bibliography: '/kipo-api/kipi/patUtiModInfoSearchSevice/getBibliographyDetailInfoSearch',
  document: '/openapi/rest/patUtiModInfoSearchSevice/patentFullTextFileInfo',
  amendments: '/openapi/rest/ClaimsChangeHistoryService/amendmentHistoryInfo',
  changes: '/openapi/rest/ClaimsChangeHistoryService/amendmentHistoryDetailInfo',
  bibliographicInfo: notices + 'bibliographicInfo',
  rejectDecisionInfo: notices + 'rejectDecisionInfo',
  additionRejectInfo: notices + 'additionRejectInfo',
  examineResultInfo: notices + 'examineResultInfo',
  pdfInfoV2: notices + 'pdfInfoV2',
};
const labels = { bibliography: '서지상세', document: '공개공보 XML', amendments: '보정이력순서', changes: '보정이력상세내역',
  bibliographicInfo:'통지서 서지정보', rejectDecisionInfo:'통지서 거절결정내용', additionRejectInfo:'통지서 추가거절내용',
  examineResultInfo:'통지서 심사결과', pdfInfoV2:'통지서 PDF 정보' };
const parser = new XMLParser({ parseTagValue: false, trimValues: true, ignoreAttributes: false });
// Keep embedded paragraphs in source order, including mixed text and tables.
const noticeParser = new XMLParser({ parseTagValue:false, trimValues:true, stopNodes:[
  '*.rejectionContentDetail','*.lawContent','*.lawContentDetail','*.lawContentNumber','*.attachmentfileContent','*.attachmentFileContent',
  '*.additionRejectionContent','*.refusalLawTabularstatement','*.refusalLawarticleContent',
] });
type Row = Record<string, unknown>;
export const lookupByteLimit = 1_800_000;
export type PortalLookup = {
  applicationNumber: string;
  title: string;
  publicationNumber: string;
  publicationDate: string;
  applicationDate: string;
  publicationStatus?: 'published';
  priorities?: { country: string; number: string; date: string }[];
  cpc: string[];
  history: { date: string; title: string; status?: string }[];
  warnings: string[];
  claimSets: ClaimSet[];
};
const row = (v: unknown): Row => v && typeof v === 'object' && !Array.isArray(v) ? v as Row : {};
const list = (v: unknown): unknown[] => Array.isArray(v) ? v : v == null ? [] : [v];
const text = (v: unknown) => typeof v === 'string' ? v.trim() : '';
const compact = (v: unknown) => text(v).replace(/[\s-]/g, '');
const positive = (v: unknown) => /^\d+$/.test(text(v)) ? Number(v) : 0;
const records = (items: Row | null, key: string) => !items ? [] : [items, ...list(items.item).map(row)]
  .flatMap(group => list(group[key])).map(row);
const fail = () => new Error('Invalid KIPRIS response');
const unverified = () => new PortalError(422, '공개공보의 청구범위를 확인할 수 없어 의뢰할 수 없습니다.', 'UNVERIFIED_CLAIMS');

function asDate(value: unknown) {
  const digits = text(value).replace(/[./년월일\s-]/g, '');
  if (!/^\d{8}$/.test(digits)) return '';
  const date = digits.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  return Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date ? date : '';
}

export type Dispatch = (send:()=>Promise<Response>)=>Promise<Response>;
function connection(input: string, dispatch?:Dispatch) {
  const number = normalizeApplicationNumber(input);
  if (!number || !number.startsWith('10')) throw new PortalError(400, '국내 특허 출원번호를 확인해 주세요.');
  const accessKey = envValue('KIPRIS_API_KEY');
  if (!accessKey || /^your_/i.test(accessKey)) throw new PortalError(503, '관리자에게 KIPRIS Plus 연결을 요청해 주세요.', 'KIPRIS_UNCONFIGURED');
  return { number, accessKey, serviceKey: envValue('KIPRIS_SERVICE_KEY') || accessKey, dispatch };
}

async function onCall(operation: string) {
  recordKiprisApiCall(operation);
  // A lookup can concern an unpublished application. Shared usage counters only need the operation.
  await recordApiUsage(WORKSPACE_USER_ID, 'kipris', [operation]);
}

// Keep provider URLs, authentication parameters and response text out of exceptions and logs.
const failureMessages = {
  TIMEOUT:'응답 시간이 초과됐습니다.',
  NETWORK:'연결이 끊겼습니다.',
  SERVER:'서버가 일시적으로 응답하지 않습니다.',
  XML:'응답을 끝까지 읽을 수 없습니다.',
  REJECTED:'조회에 실패했습니다. 이용 권한과 서비스 상태를 확인해 주세요.',
};
class ProviderFailure extends Error {
  constructor(readonly kind:keyof typeof failureMessages) { super(kind); }
}
function transportFailure(error:unknown):never {
  throw new ProviderFailure(error instanceof Error && error.name==='TimeoutError' ? 'TIMEOUT' : 'NETWORK');
}

// The XML file uses EUC-KR on some applications. Reject undecodable or truncated
// content rather than manufacturing an apparently valid claim set.
async function xml(url: URL, maxBytes: number, operation?:string, dispatch?:Dispatch, timeoutMs=20_000) {
  const send = async () => {
    if (operation) await onCall(operation);
    return fetch(url, { cache: 'no-store', redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs), headers: { Accept: 'application/xml, text/xml;q=0.9' } }).catch(transportFailure);
  };
  const response = await (dispatch ? dispatch(send) : send());
  if (response.status===429) throw new PortalError(429,'키프리스플러스 요청 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.','KIPRIS_RATE_LIMIT');
  if (!response.ok) {
    await response.body?.cancel().catch(()=>{});
    throw new ProviderFailure(response.status===408 || response.status>=500 ? 'SERVER' : 'REJECTED');
  }
  if (!response.body) throw new ProviderFailure('XML');
  if (Number(response.headers.get('content-length')) > maxBytes) throw fail();
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read().catch(transportFailure);
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) { await reader.cancel(); throw fail(); }
      parts.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.byteLength; }
  const header = new TextDecoder().decode(bytes.subarray(0, 220));
  const charset = /encoding\s*=\s*["'](?:euc[-_]?kr|ks_c_5601|ksx1001)/i.test(header) ? 'euc-kr' : 'utf-8';
  let source:string;
  try { source = new TextDecoder(charset, { fatal: true }).decode(bytes); }
  catch { throw new ProviderFailure('XML'); }
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw fail();
  if (XMLValidator.validate(source) !== true) throw new ProviderFailure('XML');
  return source;
}

const familyServices = {
  openNumberSearchInfo:'patUtiModInfoSearchSevice',
  registrationNumberSearchInfo:'patUtiModInfoSearchSevice',
  patentFamilyInfo:'patUtiModInfoSearchSevice',
  familyInfoSearchDOCPubNumber:'patFamInfoSearchService',
  familyInfo:'ForeignPatentBibliographicService',
  openFullTextInfo:'ForeignPatentImageAndFullTextService',
  registrationFullTextInfo:'ForeignPatentImageAndFullTextService',
};
export type FamilyOperation = keyof typeof familyServices;

// KIPRIS publishes these REST examples with either an empty header or resultCode 00.
// Keep the approved paths and access key here, never in a cached row or an exception.
export async function familyRecords(operation:FamilyOperation, params:Record<string,string>, dispatch:Dispatch) {
  const key=envValue('KIPRIS_API_KEY');
  if (!key) throw new PortalError(503,'KIPRIS Plus 연결을 확인해 주세요.','KIPRIS_UNCONFIGURED');
  const url=new URL('/openapi/rest/'+familyServices[operation]+'/'+operation,base);
  url.search=new URLSearchParams({...params,accessKey:key}).toString();
  const root=row(parser.parse(await xml(url,3*1024*1024,'인용문헌 관계 · '+operation,dispatch)).response);
  const header=row(root.header), body=row(root.body);
  const code=text(header.resultCode);
  if ((code!=='00' && (code || text(header.resultMsg))) || !('items' in body || 'item' in body))
    throw new ProviderFailure('REJECTED');
  const name=operation==='openNumberSearchInfo' || operation==='registrationNumberSearchInfo' ? 'PatentUtilityInfo' : operation;
  const items=row(body.items ?? body);
  const rows=[...list(items[name]),...list(items.item).flatMap(i=>list(row(i)[name] ?? i))].map(row);
  if (!rows.length && Object.keys(items).length && Number(body.totalCount)!==0) throw fail();
  return rows;
}

export async function familyPublicationPdf(application:string|undefined, country:string, literature:string,
  registration:boolean, dispatch:Dispatch) {
  if (country==='KR') {
    if (!application) return;
    const key=envValue('KIPRIS_API_KEY');
    if (!key) return;
    const service=createPatentDocumentService({accessKey:key,serviceKey:envValue('KIPRIS_SERVICE_KEY') || key,
      fetcher:(url,init)=>dispatch(async()=>{await onCall('패밀리 비교 · 국내 전문'); return fetch(url,init);})});
    const doc=await service.metadata({number:application,numberType:'application',kind:registration?'registration':'publication'});
    return readFamilyFile(doc.fileUrl,dispatch);
  }
  if (!/^[0-9]{12}[A-Z][0-9]?$/.test(literature)) return;
  const rows=await familyRecords(registration?'registrationFullTextInfo':'openFullTextInfo',
    {countryCode:country,literatureNumber:literature},dispatch);
  if (rows.length!==1 || !text(rows[0].path)) return;
  const url=new URL(text(rows[0].path).replace(/^http:/i,'https:'));
  if (url.origin!=='https://www.kipris.or.kr' || url.username || url.password ||
      url.pathname!=='/abpat/remoteFile.do' || url.searchParams.get('method')!=='fullText' ||
      url.searchParams.get('cntry')!==country || url.searchParams.get('publ_key')!==country+literature) return;
  return readFamilyFile(url.href,dispatch);
}

async function readFamilyFile(url:string,dispatch:Dispatch) {
  const response=await dispatch(async()=>{
    await onCall('패밀리 비교 · 공보 PDF');
    return fetch(url,{redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(20000)});
  });
  if (!response.ok) throw fail();
  const bytes=await boundedBytes(response,12*1024*1024);
  assertPdfBytes(bytes);
  return bytes;
}

async function metadata(conn: ReturnType<typeof connection>, endpoint: keyof typeof paths,
  {sendNumber,timeoutMs}:{sendNumber?:string; timeoutMs?:number}={}) {
  const url = new URL(paths[endpoint], base);
  url.searchParams.set('applicationNumber', conn.number);
  if (sendNumber) url.searchParams.set('sendNumber',sendNumber);
  if (endpoint === 'bibliography') url.searchParams.set('ServiceKey', conn.serviceKey);
  else url.searchParams.set('accessKey', conn.accessKey);
  const source = await xml(url, 2 * 1024 * 1024, labels[endpoint], conn.dispatch, timeoutMs);
  const decoder = paths[endpoint].startsWith(notices) ? noticeParser : parser;
  const root = row(decoder.parse(endpoint === 'changes' ? source.replace(/<br\s*\/\s*>|<br>\s*<\/br>/gi, '\n') : source).response);
  const header = row(root.header);
  const code = text(header.resultCode);
  const body = row(root.body);
  // Some notice responses use empty resultCode/resultMsg elements and a populated items block.
  const emptyHeader = decoder === noticeParser && header.resultCode === '' && !text(header.resultMsg) && 'items' in body;
  if (code !== '00' && !emptyHeader) throw new ProviderFailure('REJECTED');
  return row(body.items ?? body);
}

// Retry a failed read once, through the same shared scheduler. Never retry quota errors,
// rejected requests or valid records with conflicting dispatch details.
async function historyMetadata(conn: ReturnType<typeof connection>, op:'bibliography'|'bibliographicInfo') {
  for (let attempt=0; ;attempt++) {
    try { return await metadata(conn,op,{timeoutMs:40_000}); }
    catch (error) {
      if (!(error instanceof ProviderFailure)) throw error;
      if (attempt===0 && error.kind!=='REJECTED') {
        await new Promise(resolve=>setTimeout(resolve,3_000));
        continue;
      }
      const stage=op==='bibliography' ? 'HISTORY' : 'NOTICE';
      throw new PortalError(502,'KIPRIS Plus ' + labels[op] + ' ' + failureMessages[error.kind],
        stage + '_' + error.kind);
    }
  }
}

function readPublication(source: string, number: string, open: string, date: string) {
  // Replacing the line break tags before parsing keeps mixed text in its original order.
  const publication = row(parser.parse(source.replace(/<br\s*\/\s*>|<br>\s*<\/br>/gi, '\n')).KR_OpenPatent);
  const info = row(publication.KR_Bibliographic);
  const application = row(info.KR_ApplicationInformation);
  if (compact(application.KR_ApplicationNumber) !== number || compact(info.KR_OpenNumber) !== open ||
      asDate(info.KR_OpenDate) !== date) throw unverified();
  const claims = list(row(row(publication.PatentCAFDOC).claims).claim).map((v) => {
    const claim = row(v);
    const index = Number(claim['@_num']);
    const blocks = list(claim['claim-text']);
    // Unsupported figures, formulas and mixed markup must never be silently omitted.
    if (!Number.isSafeInteger(index) || index < 1 || blocks.length === 0 || blocks.some(part => !text(part))) throw unverified();
    return { number: index, text: blocks.map(text).join('\n') };
  });
  const expected = Number(row(info.KR_RequestInformation).KR_ClaimCount);
  if (!claims.length || expected !== claims.length || new Set(claims.map(c => c.number)).size !== claims.length) throw unverified();
  const codes = Object.values(row(info.KR_CPCInformation)).flatMap(list)
    .map(v => text(row(v)['#text'] ?? v).replace(/\s*\([\d.]+\)$/, '').trim()).filter(Boolean);
  return { claims, cpc: [...new Set(codes)] };
}

/** Validate the publication independently, then reconcile amendments with filing and document records. */
export async function lookupApplication(applicationNumber: string): Promise<PortalLookup> {
  const conn = connection(applicationNumber);
  let stage = '서지정보';
  try {
    const data = await metadata(conn, 'bibliography');
    const item = row(list(data.item ?? data)[0]);
    const summary = row(list(row(item.biblioSummaryInfoArray).biblioSummaryInfo ?? item.biblioSummaryInfo)[0]);
    const publicationNumber = compact(summary.openNumber);
    const publicationDate = asDate(summary.openDate);
    const applicationDate = asDate(summary.applicationDate);
    const title = text(summary.inventionTitle);
    if (!Object.keys(summary).length) {
      throw new PortalError(422, '공개된 출원 정보를 찾을 수 없습니다. 출원번호를 확인해 주세요.', 'PUBLICATION_UNCONFIRMED');
    }
    if (compact(summary.applicationNumber) !== conn.number || !applicationDate || !title) throw fail();
    const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
    if (!/^10\d{11}$/.test(publicationNumber) || !publicationDate || publicationDate > today || publicationDate < applicationDate) {
      throw new PortalError(422, '공개번호와 공개일을 확인할 수 없어 의뢰할 수 없습니다.', 'PUBLICATION_UNCONFIRMED');
    }
    stage = '공개공보 파일 목록';
    const [files, amendments] = await Promise.all([
      metadata(conn, 'document'), metadata(conn, 'amendments').catch(() => null),
    ]);
    const file = [files, ...list(files.item).map(row)]
      .flatMap(group => [...list(group.fullTextFileInfo), ...list(group.filePathInfo)]).map(row)
      .find(f => /\.xml$/i.test(text(f.docName)) && text(f.path));
    if (!file) throw unverified();
    stage = '공개공보 원문';
    const events = records(amendments, 'amendmentHistoryInfo');
    const validEvents = !!amendments && events.every(h => compact(h.applicationNumber) === conn.number);
    const [source, details] = await Promise.all([
      xml(new URL(validatedDocumentUrl(file.path)), 8 * 1024 * 1024),
      validEvents && events.length > 1 ? metadata(conn, 'changes').catch(() => null) : null,
    ]);
    const { claims, cpc } = readPublication(source, conn.number, publicationNumber, publicationDate);
    const checksum = await digest(JSON.stringify([conn.number, publicationNumber, publicationDate, claims]));
    const legal = list(row(item.legalStatusInfoArray).legalStatusInfo ?? item.legalStatusInfo)
      .map(row).map(h => ({ receipt: compact(h.receiptNumber), date: asDate(h.receiptDate),
        title: text(h.documentName), status: text(h.commonCodeName) }))
      .filter(h => h.title && h.date);
    const history = [...legal];
    const warnings: string[] = [];
    const filings = validEvents ? events.map(h => ({ serial: positive(h.receiptSendSerialNumber),
      receipt: compact(h.receiptSendNumber), date: asDate(h.receiptSendDate), title: text(h.receiptSendDocumentName) })) : [];
    for (const { receipt, date, title } of filings) {
      if (date && title && !history.some(h => receipt && h.receipt ? h.receipt === receipt : h.date === date && h.title === title)) {
        history.push({ receipt, date, title, status: '' });
      }
    }
    history.sort((a, b) => b.date.localeCompare(a.date));
    const priorities = list(row(item.priorityInfoArray).priorityInfo ?? item.priorityInfo).map(row)
      .map(p => ({ country: text(p.priorityApplicationCountry), number: text(p.priorityApplicationNumber), date: asDate(p.priorityApplicationDate) }))
      .filter(p => p.date || p.number);
    const snapshot: PortalLookup = {
      applicationNumber: conn.number, title, applicationDate, publicationNumber, publicationDate,
      publicationStatus: 'published' as const, priorities, cpc, history, warnings,
      claimSets: [{
        claimSetId: 'cs_' + checksum, source: 'publication' as const, sourceDocumentId: publicationNumber,
        sourceDate: publicationDate, versionLabel: '공개공보 기준', claims, verifiedAt: iso(),
      }],
    };
    const rows = records(details, 'amendmentHistoryDetailInfo');
    if (rows.length && rows.every(h => compact(h.applicationNumber) === conn.number)) {
      const changes = rows.map(h => ({
        serial: positive(h.receiptSendSerialNumber), receipt: compact(h.receiptSendNumber),
        number: positive(h.petitionclauseNumber), code: text(h.changeTypeCode), content: text(h.petitionclause),
        previousReceipt: compact(h.transferReceiptDocNumber), diff: text(h.transferPetitionclause),
      }));
      const versions = await claimHistory({
        number: conn.number, applicationDate, today, publication: snapshot.claimSets[0], legal, filings, changes,
        // Reserve space for a warning if all versions won't fit in one lookup.
        byteBudget: lookupByteLimit - 1000 - new TextEncoder().encode(JSON.stringify(snapshot)).length,
      });
      snapshot.claimSets.unshift(...versions);
    }
    const verified = new Set(snapshot.claimSets.filter(s => s.source === 'amendment').map(s => s.sourceDocumentId));
    if (!validEvents) {
      warnings.push('청구항 변동 이력 서비스를 확인하지 못했습니다. 보정 여부를 별도로 확인해 주세요.');
    } else if (history.some(h => h.title.includes('보정서') && !verified.has(h.receipt)) || filings.length > verified.size + 1) {
      warnings.push('보정 이력 중 원문 또는 처리 상태가 확인되지 않은 보정본은 제외했습니다.');
    }
    return snapshot;
  } catch (error) {
    if (error instanceof PortalError) throw error;
    // Network and parser exceptions can include private request URLs.
    throw new PortalError(502, `KIPRIS Plus ${stage} 조회에 실패했습니다. 잠시 후 다시 시도해 주세요.`, 'KIPRIS_UNAVAILABLE');
  }
}

function noticeText(value: unknown): string {
  return list(value).map(text).join('\n').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1')
    .replace(/&lt;/gi,'<').replace(/&gt;/gi,'>').replace(/&amp;/gi,'&')
    .replace(/<br\b[^>]*>|<\/(?:p|div|tr|li)>/gi,'\n').replace(/<[^>]+>/g,' ')
    .replace(/&(?:nbsp|#160);/gi,' ').replace(/&quot;/gi,'"').replace(/&apos;/gi,"'")
    .replace(/[ \t]+/g,' ').replace(/\s*\n\s*/g,'\n').trim();
}

type NoticeOperation = 'bibliographicInfo' | 'rejectDecisionInfo' | 'additionRejectInfo' | 'examineResultInfo';
async function noticeRows(conn: ReturnType<typeof connection>, op: NoticeOperation) {
  try {
    const data = op==='bibliographicInfo' ? await historyMetadata(conn,op) : await metadata(conn,op);
    const rows = records(data, op);
    if (!rows.length && Object.keys(data).some(key => key !== 'totalCount' && key !== 'totalSearchCount')) throw fail();
    if (rows.some(r => compact(r.applicationNumber) !== conn.number || !/^\d{10,20}$/.test(compact(r.sendNumber)))) {
      throw new PortalError(502,'KIPRIS Plus ' + labels[op] + '에서 출원번호와 발송번호를 확인할 수 없습니다.','NOTICE_DISPATCH_UNVERIFIED');
    }
    return rows;
  } catch (error) {
    if (error instanceof PortalError) throw error;
    throw new PortalError(502,'KIPRIS Plus ' + labels[op] + ' 조회에 실패했습니다. 이용 권한과 연결 상태를 확인해 주세요.','NOTICE_UNAVAILABLE');
  }
}

/** Read current history, never the snapshot taken when the search was requested. */
export async function examinationHistory(applicationNumber: string, dispatch?:Dispatch): Promise<ExamEvent[]> {
  const conn = connection(applicationNumber,dispatch);
  try {
    const data = await historyMetadata(conn,'bibliography');
    const item = row(list(data.item ?? data)[0]);
    const summary = row(list(row(item.biblioSummaryInfoArray).biblioSummaryInfo ?? item.biblioSummaryInfo)[0]);
    if (compact(summary.applicationNumber) !== conn.number || !asDate(summary.openDate)) {
      throw new PortalError(502,'KIPRIS Plus 서지상세에서 출원번호와 공개일을 확인할 수 없습니다.','HISTORY_APPLICATION_UNVERIFIED');
    }
    const events = new Map<string,ExamEvent>();
    const add = (event: ExamEvent) => {
      const old = events.get(event.sendNumber);
      if (!/^\d{10,20}$/.test(event.sendNumber) || !event.date) {
        throw new PortalError(502,'KIPRIS Plus 심사이력의 발송번호나 발송일을 확인할 수 없습니다.','HISTORY_DISPATCH_INCOMPLETE');
      }
      if (old && (old.date !== event.date || old.kind !== event.kind)) {
        throw new PortalError(502,'KIPRIS Plus에서 같은 발송번호의 문서 종류나 발송일이 서로 다릅니다. 발송 원문을 확인해 주세요.','HISTORY_DISPATCH_CONFLICT');
      }
      events.set(event.sendNumber,event);
    };
    const history = list(row(item.legalStatusInfoArray).legalStatusInfo ?? item.legalStatusInfo).map(row);
    if (!history.some(h=>text(h.documentName))) {
      throw new PortalError(502,'KIPRIS Plus 서지상세에 행정처리 이력이 없습니다. 잠시 후 다시 조회해 주세요.','HISTORY_MISSING');
    }
    const excluded = new Set<string>();
    for (const entry of history) {
      const title = text(entry.documentName).replace(/\s/g,'');
      const status = text(entry.commonCodeName).replace(/\s/g,'');
      const kind = /의견제출통지서/.test(title) ? 'notice'
        : /(?:특허|등록)거절결정서|^거절결정서/.test(title) ? 'refusal'
        : /특허결정서|(?:특허|실용신안)?등록결정서/.test(title) ? 'grant' : null;
      if (!kind || /신청서|의견서|답변서|연장신청/.test(title)) continue;
      const sendNumber = compact(entry.receiptNumber);
      if (/취소|철회|무효|반려|예정|대기|준비|실패|미발송|발송전/.test(title + status)) {
        excluded.add(sendNumber);
        continue;
      }
      if (status && !/발송|송달|통지/.test(status)) continue;
      add({kind, title, date:asDate(entry.receiptDate), sendNumber});
    }
    // Check the separate dispatch index before inferring that a grant had no previous notice.
    for (const r of await noticeRows(conn,'bibliographicInfo')) {
      const sendNumber = compact(r.sendNumber);
      if (excluded.has(sendNumber)) continue;
      add({kind:'notice', title:'의견제출통지서', date:asDate(r.sendDate), sendNumber});
    }
    return [...events.values()];
  } catch (error) {
    if (error instanceof PortalError) throw error;
    throw new PortalError(502,'KIPRIS Plus 서지상세의 심사이력을 불러오지 못했습니다. 잠시 후 다시 조회해 주세요.','HISTORY_UNAVAILABLE');
  }
}

export async function examinationNotices(applicationNumber: string, selected: ExamEvent[], dispatch?:Dispatch): Promise<NoticeSource[]> {
  const conn = connection(applicationNumber,dispatch);
  const [main, extra, laws] = await Promise.all([
    noticeRows(conn,'rejectDecisionInfo'), noticeRows(conn,'additionRejectInfo'), noticeRows(conn,'examineResultInfo'),
  ]);
  return selected.map(event => {
    const collect = (rows: Row[], keys: string[]) => [...new Set(rows.filter(r => compact(r.sendNumber) === event.sendNumber)
      .sort((a,b) => positive(a.sequence) - positive(b.sequence))
      .flatMap(r => keys.map(key => noticeText(r[key]))).filter(Boolean))].join('\n');
    const reasons = collect(main,['rejectionContentDetail','lawContentDetail','lawContentNumber','lawContent']);
    const additional = collect(extra,['additionRejectionContent']);
    return {event, reasons:[reasons,additional].filter(Boolean).join('\n'),
      attachments:collect(main,['attachmentfileContent','attachmentFileContent']),
      laws:collect(laws,['refusalLawTabularstatement','refusalLawarticleContent'])};
  });
}

// PDF recovery is scoped to a verified dispatch from examinationHistory. Never use the
// first file for the application, and count both provider calls against the shared limit.
export async function examinationNoticePdf(applicationNumber:string,event:ExamEvent,dispatch:Dispatch) {
  const conn=connection(applicationNumber,dispatch);
  const invalid=()=>new PortalError(502,'통지서 PDF의 출원번호와 발송번호를 확인할 수 없습니다.','NOTICE_PDF_UNVERIFIED');
  if (event.kind!=='notice' || !/^\d{10,20}$/.test(event.sendNumber)) throw invalid();
  try {
    const rows=records(await metadata(conn,'pdfInfoV2',{sendNumber:event.sendNumber}),'pdfInfoV2');
    if (!rows.length) return;
    const matches=rows.filter(r=>compact(r.applicationNumber)===conn.number && compact(r.sendNumber)===event.sendNumber);
    if (matches.length!==1) throw invalid();
    const path=text(matches[0].filePath);
    if (!path) return;
    const url=validatedDocumentUrl(path);
    const res=await dispatch(async()=>{
      await onCall('통지서 PDF 원문');
      return fetch(url,{cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(20_000)});
    });
    if (res.status===429) throw new PortalError(429,'키프리스플러스 요청 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.','KIPRIS_RATE_LIMIT');
    if (!res.ok) throw fail();
    const bytes=await boundedBytes(res,8*1024*1024);
    assertPdfBytes(bytes);
    return bytes;
  } catch (e) {
    if (e instanceof PortalError) throw e;
    throw new PortalError(502,'KIPRIS Plus 통지서 PDF를 가져오지 못했습니다. 잠시 후 다시 평가해 주세요.','NOTICE_PDF_UNAVAILABLE');
  }
}

/** Called after the job's bureau and access rights have been checked by the portal. */
export async function publicationPdf(applicationNumber: string): Promise<Response> {
  const { number, ...keys } = connection(applicationNumber);
  try {
    const service = createPatentDocumentService({ ...keys, onCall });
    const { bytes, fileName } = await service.download({ number, numberType: 'application', kind: 'publication' });
    return new Response(bytes as BodyInit, { headers: {
      'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="' + fileName + '"',
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    } });
  } catch {
    throw new PortalError(502, 'KIPRIS Plus에서 공개공보 PDF를 불러오지 못했습니다.', 'PUBLICATION_DOWNLOAD_FAILED');
  }
}
