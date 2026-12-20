import { PUBLIC_BUREAUS, SAMPLE_BUREAU } from '@/app/lib/bureaus';

// Portal bureau aliases map to the MOIP organization chart.
// https://www.moip.go.kr/ko/kpoContentView.do?menuCd=SCD0200443
const divisions: Record<typeof PUBLIC_BUREAUS[number], string[]> = {
  기획국: ['생활용품심사과', '식품생물자원심사과', '주거기반심사과', '가전제품심사과', '국제특허출원심사팀', '특허심사총괄과', '특허제도과'],
  융합국: ['인공지능빅데이터심사과', '사물인터넷심사과', '바이오기반심사과', '지능형로봇심사과', '자율주행심사팀', '스마트제조심사팀', '바이오진단분석심사팀', '바이오의약심사팀', '헬스케어기기심사팀', '헬스케어데이터심사팀'],
  전기국: ['전기심사과', '컴퓨터심사과', '통신심사과', '전자상거래심사과', '방송미디어심사팀'],
  화학국: ['유기화학심사과', '약품화학심사과', '기초재료화학심사과', '이차전지소재심사과', '고분자섬유심사과', '의료기술심사과', '환경기술심사팀', '이차전지설계심사팀', '이차전지제어관리심사팀'],
  기계국: ['일반기계심사과', '제어기계심사과', '건설기술심사과', '자동차심사과', '동력기술심사과', '운송기계심사과', '계측기술심사팀', '재료금속심사팀'],
  반도체단: ['반도체제조공정심사과', '반도체설계심사과', '디스플레이심사과', '반도체소재심사팀', '반도체조립공정심사팀', '반도체제조장비심사팀'],
};

export function organizations(bureau: string): { bureau: string; divisions: string[] }[] {
  if (bureau === SAMPLE_BUREAU) return [{ bureau, divisions: ['샘플심사과', '예시심사과'] }];
  return PUBLIC_BUREAUS.map(name => ({ bureau: name, divisions: divisions[name] }));
}
