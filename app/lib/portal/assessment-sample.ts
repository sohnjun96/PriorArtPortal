import type { ExamEvent, NoticeSource, Reference } from './utilization';

export function isPracticeAssessment({demo,bureau}:{demo:boolean; bureau:string}) {
  return demo || bureau === '샘플';
}

export const examples = {
  sequence:'1차 일부 일치 · 2차 모두 일치', none:'일치 문헌 없음', defect:'기재불비만 통지',
  inventive:'진보성 부정 · 모두 일치', novelty:'신규성만 부정 · 모두 일치',
  mixed:'신규성·진보성 함께 통지',
  grant:'착수 등록', before:'의뢰 전 통지 후 등록', refusal:'의뢰 전 통지 후 거절결정',
  pending:'통지 전', sameDay:'의뢰 당일 통지', unconfirmed:'거절이유 본문 누락',
};

// These fictional timelines are only available on sample or demo requests.
export function sampleHistory(example:keyof typeof examples, requested:string, first?:Reference) {
  const history: ExamEvent[] = [];
  const texts: NoticeSource[] = [];
  function add(kind:ExamEvent['kind'], days:number) {
    const date = new Date(Date.parse(requested) + days * 86400000).toISOString().slice(0,10);
    const event = {kind, title:kind === 'notice' ? '의견제출통지서' : kind === 'refusal' ? '특허거절결정서' : '특허결정서', date,
      sendNumber:'연습-' + (history.length + 1)};
    history.push(event);
    return event;
  }
  const provided = first?.kind === 'npl' ? '“' + first.name + '”' : first?.name || 'KR20190001234A';
  const other = '미국 공개특허공보 제2016/0099987호';
  function notice(days:number, names:string[], inventive=false) {
    const event = add('notice',days);
    texts.push({event,
      attachments:names.map((name,i) => '인용발명 ' + (i+1) + ' : ' + name).join('\n'),
      laws:inventive ? '특허법 제29조 제2항' : names.length ? '특허법 제29조 제1항 제2호' : '특허법 제42조 제4항 제2호',
      reasons:names.length ? names.map((_,i) => '청구항 ' + (i+1) + '은 인용발명 ' + (i+1) +
        (inventive ? '로부터 쉽게 발명할 수 있어 특허법 제29조 제2항에 해당합니다.' : '과 동일하여 특허법 제29조 제1항 제2호에 해당합니다.')).join('\n')
        : '청구항 제1항의 기재가 불명확하여 특허법 제42조 제4항 제2호에 해당합니다.'});
  }
  switch (example) {
    case 'sequence': notice(-10,[other]); notice(12,[provided,other]); notice(47,[provided]); add('grant',72); break;
    case 'none': notice(12,[other]); break;
    case 'inventive': notice(12,[provided],true); break;
    case 'novelty': notice(12,[provided]); break;
    case 'mixed':
      notice(12,[provided]);
      texts[0].laws+=' 및 제29조 제2항';
      texts[0].reasons+='\n청구항 2는 인용발명 1로부터 쉽게 발명할 수 있어 특허법 제29조 제2항에 해당합니다.';
      break;
    case 'defect': notice(12,[]); break;
    case 'grant': add('grant',12); break;
    case 'before': notice(-10,[provided]); add('grant',12); break;
    case 'refusal': notice(-10,[provided]); add('refusal',12); break;
    case 'sameDay': notice(0,[provided]); break;
    case 'unconfirmed': notice(12,[provided]); texts[0].reasons=''; break;
    case 'pending': break;
  }
  return {history, texts};
}
