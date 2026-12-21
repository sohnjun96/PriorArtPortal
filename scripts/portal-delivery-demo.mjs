// Synthetic cases for the signed-in administrator. This module only emits SQL, never connects to D1.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

// Each reference describes a different part of the request. All identifiers and findings are fictional.
const cases = [
  {
    title: '재실 위치에 따라 조도를 보정하는 조명 장치', division: '전기심사과', examiner: '가상01',
    cpc: ['H05B 47/10', 'H05B 47/115'], model: 'chatgpt', reports: 'both',
    focus: '재실 구역의 밝기 제어와 이동 시 밝기 전환을 구분해 주세요.',
    claims: ['재실 센서가 감지한 구역의 목표 조도에 따라 조명 출력을 조정한다.', '인접 구역으로 이동하면 두 조명의 출력을 5초간 교차 조정한다.'],
    refs: [
      ['재실 구역별 조명 출력 제어기', '도 3의 제어기는 좌석별 재실 신호와 조도 차를 이용해 등기구 출력을 정한다.'],
      ['복도 조명의 순차 점등 장치', '문단 24에서 이동 방향에 따라 다음 구역을 먼저 밝힌다. 기존 구역의 소등은 지연 타이머가 담당한다.'],
      ['사무실 구역 간 조도 전환 실험', '표 2는 조도 변화 시간을 1초와 5초로 설정했을 때의 눈부심 응답을 비교한다.'],
    ],
    note: '문헌 1은 구역별 제어와 대응한다. 두 조명의 밝기가 같은 5초 동안 반대 방향으로 변하는지는 문헌 2의 시간도를 추가 확인할 필요가 있다.',
  },
  {
    title: '문 개방 이력을 이용한 냉장고의 냉기 분배 방법', division: '가전제품심사과', examiner: '가상02',
    cpc: ['F25D 29/00'], model: 'claude', reports: 'list',
    focus: '냉장실 선반별 온도 회복 방법을 조사해 주세요.',
    claims: ['문이 열린 시간과 선반별 온도 변화를 기록한다.', '온도 회복이 가장 느린 선반으로 냉기를 집중시킨다.'],
    refs: [
      ['냉장실 문 열림 시간 측정 회로', '문 열림 시간과 내부 온도를 함께 기록한다.'],
      ['다중 냉기 토출구의 댐퍼 제어', '선반별 댐퍼로 냉기의 방향을 조절한다.'],
      ['냉장실 선반 위치별 온도 회복 곡선', '선반 위치에 따른 온도 회복 시간을 비교한다.'],
    ],
    note: '온도 회복 시간과 댐퍼 개도를 연결하는 조건을 확인할 필요가 있다.',
  },
  {
    title: '바닥 반사율을 보정하는 이동 로봇의 위치 추정 장치', division: '지능형로봇심사과', examiner: '가상03',
    cpc: ['G05D 1/02', 'G01S 17/06'], model: 'claude', reports: 'overall',
    focus: '반사율이 다른 바닥을 지날 때 위치 오차를 줄이는 구성을 확인해 주세요.',
    claims: ['거리 센서의 수광량을 이용해 바닥의 반사율을 추정한다.', '반사율 변화가 큰 구간에서는 바퀴 회전량의 가중치를 높인다.'],
    refs: [
      ['이동체용 광학 거리 센서 보정기', '반사광 세기로 표면의 반사율을 구하고 측정 거리를 보정한다.'],
      ['주행 로봇의 복합 위치 추정기', '센서 신뢰도가 낮아지면 바퀴 회전량에 더 큰 가중치를 부여한다.'],
      ['실내 이동 로봇의 바닥 재질별 거리 오차', '타일과 카펫의 경계에서 수광량 변화와 거리 오차가 함께 증가한다.'],
    ],
    note: '문헌 1과 2는 각각 반사율 추정과 센서 가중치 조정을 다룬다. 가중치 조정의 직접적인 기준이 반사율의 변화량인지가 쟁점이다.',
  },
  {
    title: '힌지 잠금 상태를 표시하는 접이식 작업대', division: '생활용품심사과', examiner: '가상04',
    cpc: ['A47B 3/00'], model: 'chatgpt', reports: 'items', scores: [5, 4, 3],
    focus: '접힘 방지와 잠금 표시가 한 부품에서 이루어지는 구조를 확인해 주세요.',
    claims: ['상판을 펴면 잠금핀이 힌지의 홈에 들어간다.', '잠금핀 끝의 색 띠를 표시창으로 노출한다.'],
    refs: [
      ['자동 고정식 접이 상판', '도 2의 스프링 핀이 상판을 수평으로 펼칠 때 힌지 홈에 들어가 역회전을 막는다.'],
      ['색 띠가 있는 기계식 잠금핀', '도 4에서 완전히 삽입된 잠금핀의 녹색 띠가 점검창과 일치한다.'],
      ['이동식 작업대의 잠금 상태 식별 시험', '표 1은 색 띠의 폭과 작업자가 상태를 구별하는 데 걸린 시간을 비교한다.'],
    ],
    note: '문헌 1의 핀 배치와 문헌 2의 표시창 위치를 함께 검토했다.',
  },
  {
    title: '세탁물 편심량에 따라 탈수 속도를 조절하는 세탁기', division: '가전제품심사과', examiner: '가상05',
    cpc: ['D06F 33/48'], model: 'claude', reports: 'both', scores: [4, 3, 2],
    focus: '저속 회전 중 모터 전류로 편심량을 추정하는 부분을 비교해 주세요.',
    claims: ['드럼 한 회전 동안의 모터 전류 변화로 편심량을 계산한다.', '편심량이 기준값을 넘으면 역회전한 뒤 재측정한다.'],
    refs: [
      ['모터 전류 기반 드럼 불균형 검출 장치', '문단 18은 드럼의 회전 주기와 동기화해 전류의 최댓값과 최솟값 차이를 계산한다.'],
      ['탈수 전 세탁물 재배치 방법', '도 5의 재배치 단계에서 저속 역회전 후 진동 센서의 출력을 다시 읽는다.'],
      ['탈수 회전수에 따른 드럼 진동 분석', '그림 2는 드럼 회전수별 진동 크기를 보여 주며 모터 전류 값은 제시하지 않는다.'],
    ],
    note: '문헌 1은 전류 변화와 회전 주기를 연결한다. 문헌 2는 재측정에 진동 센서를 이용하므로 측정 신호에 차이가 있다.',
  },
  {
    title: '가구의 서랍 인출을 순차적으로 제한하는 장치', division: '생활용품심사과', examiner: '가상04',
    cpc: ['A47B 88/00'], model: 'chatgpt', reports: 'list', scores: [3, 3, 2],
    focus: '서랍 두 개가 동시에 열리는 것을 막는 구조를 조사해 주세요.',
    claims: ['서랍을 당기면 수직 연결봉이 올라간다.', '연결봉이 다른 서랍의 걸쇠를 잠근다.'],
    refs: [
      ['서랍장의 연동 잠금 기구', '연결봉의 위치에 따라 다른 서랍을 고정한다.'],
      ['서랍 슬라이드용 걸림쇠', '레일 끝에서 서랍이 빠지는 것을 막는다.'],
      ['수납장 전도 방지를 위한 인출력 측정', '서랍의 하중과 인출력을 비교한다.'],
    ],
    note: '연동봉의 이동 방향과 걸쇠의 구동 시점이 달라 참고 자료로 분류했다.',
  },
  {
    title: '야간 보행 경로에 맞춘 조명 밝기 제어 시스템', division: '전기심사과', examiner: '가상01',
    cpc: ['H05B 47/10'], model: 'claude', reports: 'items', scores: [5, 2, 4],
    focus: '보행 속도에 따른 선행 점등 거리를 검토해 주세요.',
    claims: ['두 센서의 감지 시각 차이로 보행 속도를 추정한다.', '보행 속도에 비례해 미리 켜는 조명의 개수를 정한다.'],
    refs: [
      ['보행 속도 연동 가로등', '문단 31은 연속한 두 센서의 감지 간격으로 속도를 계산하고 다음 두 등 또는 세 등을 점등한다.'],
      ['도로 조명 원격 감시 장치', '도 1에서 제어 서버가 조명별 전력 소모량을 수집한다. 보행 속도에 따른 제어는 기재하지 않는다.'],
      ['보행자 이동 시간과 점등 거리의 관계', '그림 4는 보행 속도가 빨라질 때 필요한 선행 점등 거리를 산출한다.'],
    ],
    note: '문헌 1의 두 센서와 문헌 3의 선행 점등 거리 산정 방식을 비교했다.',
  },
  {
    title: '선반 하중에 따라 온도를 조절하는 저장 장치', division: '가전제품심사과', examiner: '가상02',
    cpc: ['F25D 29/00'], model: 'chatgpt', reports: 'overall', scores: [4, 4, 1],
    focus: '물품 적재 직후 냉각 시간을 산정하는 기준을 비교해 주세요.',
    claims: ['선반 하중 증가량으로 새로 넣은 물품의 무게를 구한다.', '증가량과 온도 편차로 급속 냉각 시간을 정한다.'],
    refs: [
      ['냉장 선반의 중량 변화 감지 구조', '선반 모서리의 센서 출력을 합산해 적재 전후의 무게를 비교한다.'],
      ['저장실의 초기 냉각 운전 방법', '설정 온도와 실측 온도의 차이로 급속 냉각 시간을 선택한다.'],
      ['식품 포장의 단열재별 열전달 비교', '포장재 두께에 따른 열전달량을 측정한다.'],
    ],
    note: '문헌 1과 2에서 각각 중량과 온도를 확인했다. 두 값을 같은 시간 산정식에 넣는 구성은 추가 검토 대상이다.',
  },
  {
    title: '이동 로봇의 충전 대기 위치 결정 방법', division: '지능형로봇심사과', examiner: '가상03',
    cpc: ['G05D 1/02'], model: 'chatgpt', reports: 'both', scores: [3, 5, 3],
    focus: '복수 로봇이 동시에 충전소로 진입할 때의 대기 순서를 확인해 주세요.',
    claims: ['충전 잔량과 이동 거리로 도착 시점의 잔량을 예측한다.', '예측 잔량 순으로 충전소 앞 대기 위치를 지정한다.'],
    refs: [
      ['로봇의 잔여 주행 거리 예측 장치', '도 2는 배터리 잔량과 평균 소비 전력으로 주행 가능한 거리를 계산한다.'],
      ['이동 로봇 군의 충전 대기열 관리 방법', '문단 42에서 도착 시 잔량이 적은 로봇에 충전대와 가까운 대기 구역을 먼저 배정한다.'],
      ['공유 충전대의 대기 시간 분석', '표 3은 순차 도착과 잔량 우선 배정의 평균 대기 시간을 비교한다.'],
    ],
    note: '문헌 2에 도착 시점 잔량과 대기 위치를 직접 연결하는 예가 있다. 문헌 1은 잔여 주행 거리 산정에 초점을 둔다.',
  },
  {
    title: '노즐 압력 변화로 분사구 막힘을 감지하는 식기세척기', division: '가전제품심사과', examiner: '가상05',
    cpc: ['A47L 15/00'], model: 'claude', reports: 'both', scores: [4, 3, 5],
    focus: '순환 펌프의 속도 변화와 분사구 막힘을 구분하는 방법을 조사해 주세요.',
    claims: ['노즐 입구에서 분사 압력을 주기적으로 측정한다.', '펌프 속도별 기준 압력에 따라 막힘 상태를 판단한다.'],
    refs: [
      ['세척수 분사 압력의 검출 장치', '도 6에서 분사관 입구의 센서가 일정 시간마다 수압을 측정한다.'],
      ['순환 펌프의 회전 속도 조절기', '문단 17은 운전 모드별 기준 회전수를 저장해 유량을 제어한다.'],
      ['펌프 회전수별 분사 노즐의 압력 편차 시험', '표 4는 회전수별 정상 압력 대역을 정하고 대역을 벗어난 노즐을 막힘으로 분류한다.'],
    ],
    note: '문헌 3은 펌프 속도별 정상 범위를 이용한다. 문헌 1에서 센서의 설치 위치와 측정 주기를 확인할 수 있다.',
  },
];

function literal(value) {
  if (value === null) return 'NULL';
  if (typeof value === 'number') return String(value);
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return "'" + text.replaceAll("'", "''").replaceAll('\n', "'||char(10)||'") + "'";
}

// Each command fits on one line in the D1 console. A repeat import must preserve edited ratings.
function insert(table, columns, rows) {
  const values = rows.map(row => {
    assert.equal(row.length, columns.split(',').length);
    return '(' + row.map(literal).join(',') + ')';
  });
  return `INSERT INTO portal_${table} (${columns}) VALUES ${values.join(',')} ON CONFLICT(${columns.split(',')[0]}) DO NOTHING;`;
}

export function deliverySql(target) {
  assert.ok(target === 'sample' || target === 'admin');
  const bureau = target === 'sample' ? '샘플 납품 데모' : '납품 데모';
  const requests = [], jobs = [], results = [], citations = [], evaluations = [], ratings = [];
  cases.forEach((entry, i) => {
    const { title, division, examiner, cpc, model, reports, focus, claims, refs, note, scores } = entry;
    const serial = String(i + 1).padStart(2, '0');
    const id = 'delivery-demo-' + target + '-' + serial;
    const number = '10-2024-99000' + serial;
    const referenceDate = '2024-03-' + String(i + 11);
    const label = i % 3 === 0 ? '1차 보정' : '공개공보 기준';
    const snapshot = { applicationNumber: number, claimSetId: id + '-claims', versionLabel: label,
      source: i % 3 === 0 ? 'amendment' : 'publication', claims: claims.map((text, index) => ({ number: index + 1, text })) };
    const created = Date.UTC(2026, 11, 21 - i * 2, i % 6, 7 + i * 4);
    const time = minutes => new Date(created + minutes * 60000).toISOString();
    const minutes = [48, 65, 120, 156, 42, 73, 52, 143, 98, 72][i];
    const job = id + '-job', result = id + '-v1', author = 'demo-' + model;
    const method = model === 'chatgpt' ? '청구항 요소별 검색' : '분류와 키워드 교차 검색';
    requests.push([id, examiner, bureau, division, number, title, cpc, snapshot.claimSetId, snapshot,
      referenceDate, focus, [1, 2], { models: [model], version: 1, limit: 4, maxCitations: 3 }, time(0)]);
    jobs.push([job, id, model, 'delivered', author, 2, result, 1]);
    const heading = `**납품 데모 · 가상 자료**\n\n# ${title}\n\n${number} · ${method} · 검색 기준일 ${referenceDate}`;
    const overall = reports === 'both' || reports === 'overall'
      ? `${heading}\n\n## 종합 검토\n\n${note}\n\n## 선행기술 비교\n\n| 순위 | 문헌 | 주요 내용 |\n| --- | --- | --- |\n` +
        refs.map(([name, detail], j) => `| ${j + 1} | ${name} | ${detail} |`).join('\n') : '';
    results.push([result, job, 1, author, time(minutes), time(minutes - 5), '데모 v1', method, overall, '']);
    if (scores) evaluations.push([result, examiner, note, time(minutes + 115 + i * 11)]);
    refs.forEach(([name, detail], j) => {
      const rank = j + 1, citationId = id + '-ref-' + rank;
      const relatedClaims = j === 0 ? [1] : j === 1 ? [2] : [1, 2];
      const publicationDate = `${2019 + j}-0${rank + 2}-${i + 10}`;
      const citation = { title: name, rank, publicationDate, relatedClaims,
        ...(j < 2 ? { kind: 'patent', documentNumber: `KR${2019 + j}9900${serial}${rank}A` } : {
          kind: 'npl', authors: '가상기술연구회', publication: '응용기술연구', volume: '제8권', issue: '제3호', pages: 'pp 41-52',
          bibliography: `가상기술연구회. ${name}. 응용기술연구. ${publicationDate}, 제8권, 제3호, pp 41-52`,
        }) };
      const relevant = relatedClaims.map(n => `- **제${n}항** ${claims[n - 1]}`).join('\n');
      const markdown = reports === 'both' || reports === 'items'
        ? `${heading}\n\n## 문헌 ${rank} · ${name}\n\n${detail}\n\n## 관련 청구항\n\n${relevant}\n\n## 검토 의견\n\n${note}` : '';
      citations.push([citationId, result, rank, citation, markdown]);
      if (scores) ratings.push([citationId, result, scores[j], scores[j] >= 4 ? 1 : scores[j] === 3 && i % 2 === 0 ? null : 0]);
    });
  });
  return [
    insert('requests', 'id,owner,bureau,division,number,title,cpc,claim_id,claims,reference_date,notes,targets,policy,created', requests),
    insert('jobs', 'id,request_id,model,state,assignee,revision,result_id,version', jobs),
    insert('results', 'id,job_id,version,author,delivered,searched,model_version,method_version,overall_md,shortfall', results),
    insert('citations', 'id,result_id,rank,citation,report_md', citations),
    insert('evaluations', 'result_id,owner,comment,updated', evaluations),
    insert('ratings', 'citation_id,result_id,score,cited', ratings),
  ];
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.log(deliverySql(process.argv[2]).join('\n'));
}
