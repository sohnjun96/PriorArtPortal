import type { NoticeSource } from './utilization';

// Reject incomplete files and mismatched dispatches. Never send the addressee,
// application cover sheet, signature block or procedural boilerplate to the interpreter.
export function noticeFromText(text:string,application:string,source:NoticeSource):NoticeSource|undefined {
  const number=application.replace(/\D/g,'');
  const send=source.event.sendNumber;
  if (source.event.kind!=='notice' || !/^10\d{11}$/.test(number) || !/^\d{10,20}$/.test(send)) return;
  const normalized=text.replace(/\r\n?/g,'\n').replace(/[\u200b\ufeff]/g,'');
  const heading=/[\[【]\s*구\s*체\s*적\s*인\s*거\s*절\s*이\s*유\s*[\]】]/.exec(normalized);
  if (!heading) return;
  const cover=normalized.slice(0,heading.index).replace(/[\s\-‐‑–—]/g,'');
  if (!cover.includes('의견제출통지서') ||
      ![number,send].every(id=>new RegExp('(?<!\\d)'+id+'(?!\\d)').test(cover))) return;
  const contents=normalized.slice(heading.index+heading[0].length);
  const footer=contents.search(/(?:^|\n)\s*(?:20\d\d\s*[.년]\s*\d{1,2}\s*[.월]\s*\d{1,2}\s*[.일]\s*)?(?:지\s*식\s*재\s*산\s*처|특\s*허\s*청)(?=\s|$)/);
  const body=contents.slice(0,footer<0 ? undefined : footer).replace(/^\s*\d+\s*\/\s*\d+\s*$/gm,'')
    .split('\n').filter(line=>![number,send].includes(line.replace(/[\s-]/g,''))).join('\n').trim();
  const appendix=body.search(/[\[【]\s*(?:첨\s*부|붙\s*임)\s*[\]】]|(?:^|\n)\s*(?:첨\s*부|붙\s*임)\s*1(?!\d)/);
  const reasons=(appendix<0 ? body : body.slice(0,appendix)).trim();
  // KIPRIS can append filing instructions and contact details between the
  // attachment terminator and the signature, even on a separate page.
  const end=appendix<0 ? -1 : body.indexOf('끝.',appendix);
  if (footer<0 && end<0) return;
  const attachments=appendix<0 ? source.attachments : body.slice(appendix,end<0 ? undefined : end+2)
    .replace(/^\s*[\[【]\s*(?:첨\s*부|붙\s*임)\s*[\]】]/,'').trim() || source.attachments;
  if (!reasons || /수신자|대리인성명|전화번호|이메일|발송번호|담당심사관|@/.test((reasons+attachments).replace(/\s/g,''))) return;
  return {...source,reasons,attachments};
}

export async function readNoticePdf(bytes:Uint8Array,application:string,source:NoticeSource) {
  const {getDocumentProxy,extractText}=await import('unpdf');
  const doc=await getDocumentProxy(bytes,{useWasm:false,stopAtErrors:true,verbosity:0});
  try {
    if (doc.numPages>60) return;
    const {text}=await extractText(doc,{mergePages:true});
    return noticeFromText(text,application,source);
  } finally {
    await doc.loadingTask.destroy();
  }
}
