import { useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { chooseSaveFile, writeChosenFile } from '@/app/lib/save-file';
import fullUpload from '../../frontier/examples/upload.json?raw';
import minimalUpload from '../../frontier/examples/upload-minimal.json?raw';
import emptyUpload from '../../frontier/examples/upload-empty.json?raw';
import researchSkill from '../../frontier/portal-prior-art/SKILL.md?raw';
import { usePortal } from './common';

const endpoints = [
  ['POST', '/api/v2/assignments/sync', 'PC 의뢰 동기화', 'limit(0~5)에서 진행 중인 의뢰 수를 뺀 만큼 배정합니다. 모델별 작업과 청구범위를 받습니다. 0이면 신규 배정 없이 조회합니다.'],
  ['GET', '/api/v2/assignments/{assignmentId}/publication', 'PC 공개공보 받기', '동기화 응답의 publicationUrl에 같은 PC 키로 요청하면 PDF를 받습니다. 현재 이 키로 조사 중인 의뢰에만 사용할 수 있습니다.'],
  ['POST', '/api/v2/assignments/{assignmentId}/jobs/{jobId}/deliveries', 'PC 결과 납품', '모델별로 documents 배열을 보냅니다. 종합 보고서 overallReportMd는 선택 항목입니다. ZIP의 examples 폴더에 JSON 예시가 있습니다.'],
  ['GET', '/api/v1/jobs', '작업 목록', 'q(출원번호·발명의 명칭), state, model, limit(1~80)으로 조회합니다. 여러 상태는 state=queued,in_progress처럼 쉼표로 구분합니다. includeModels=1이면 모델 목록도 받습니다. 다음 페이지는 cursor에 nextCursor 값을 넣으세요.'],
  ['GET', '/api/v1/jobs/{jobId}', '작업 상세', '모델, 청구범위 ID, 최대 문헌 수, 작업 상태'],
  ['POST', '/api/v1/jobs/{jobId}/claim', '작업 착수', '대기 작업을 맡고 응답의 jobId와 leaseId를 저장하세요.'],
  ['GET', '/api/v1/jobs/{jobId}/claims', '청구범위 조회', '의뢰자가 선택한 버전의 청구항, 검색 기준일, 요청 사항(JSON)'],
  ['GET', '/api/v1/jobs/{jobId}/publication', '공개공보 받기', '담당 작업의 공개공보 원문(PDF)'],
  ['POST', '/api/v1/jobs/{jobId}/release', '작업 반납', 'leaseId를 보내면 작업이 대기 상태로 돌아갑니다.'],
  ['POST', '/api/v1/jobs/{jobId}/failure', '실패 기록', 'leaseId와 실패 사유 reason(최대 500자)을 보내세요. 관리자가 재배정할 수 있습니다.'],
  ['POST', '/api/v1/jobs/{jobId}/results', '검색 결과 납품', 'leaseId와 payload를 보내고 응답의 resultId와 version을 저장하세요.'],
  ['PUT', '/api/v1/results/{resultId}', '수정 납품', '본인이 납품한 결과만 평가 전에 수정할 수 있습니다. 현재 version과 전체 payload를 보내세요.'],
] as const;

function Example({ label, code }: { label: string; code: string }) {
  const { busy, run } = usePortal();
  return <div className="pp-api-example">
    <div className="pp-head">
      <strong>{label}</strong>
      <button type="button" className="pp-small" disabled={busy} aria-label={label + ' 복사'} onClick={() => run(async () => {
        try { await navigator.clipboard.writeText(code); }
        catch { throw new Error('예시를 직접 선택해 복사하세요.'); }
      }, '복사했습니다.')}><AppIcon name="copy" size={17} />복사</button>
    </div>
    <pre tabIndex={0} aria-label={label}><code>{code}</code></pre>
  </div>;
}

const start = `$jobId = Read-Host '대기 목록의 jobId'
$job = $list.items | Where-Object jobId -eq $jobId
if (!$job) { throw '대기 목록에서 작업을 선택하세요.' }
$path = "$api/jobs/$($job.jobId)"
$claim = $auth + @{ 'Idempotency-Key' = [guid]::NewGuid().ToString() }
$lease = Invoke-RestMethod @options -Headers $claim -Method Post -Uri "$path/claim?$scope"
$lease.jobId`;

const materials = `$claims = Invoke-RestMethod @options -Headers $auth -Uri "$path/claims?$scope"
$claims | ConvertTo-Json -Depth 10
Invoke-RestMethod @options -Headers $auth -Uri "$path/publication?$scope" -OutFile "$jobId.pdf"
$job | Select-Object model, versionLabel, claimSetId, maxCitations`;

const report = `{
  "model": "<작업의 model>",
  "claimSetId": "<작업의 claimSetId>",
  "overallReportMd": "## 종합 보고서\\n\\n<조사 결과 요약>",
  "citations": [
    {
      "rank": 1,
      "kind": "patent",
      "documentNumber": "KR20100001234A",
      "relatedClaims": [1]
    },
    {
      "rank": 2,
      "kind": "npl",
      "title": "<논문명·문서 제목>",
      "authors": "<저자명>",
      "publication": "<간행물명>",
      "publicationDate": "2020-03",
      "pages": "pp 101-110"
    }
  ]
}`;

const deliver = `$payload = Get-Content -LiteralPath ./result.json -Raw -Encoding utf8 | ConvertFrom-Json
$body = @{ leaseId = $lease.leaseId; payload = $payload } | ConvertTo-Json -Depth 10
$send = $auth + @{ 'Idempotency-Key' = [guid]::NewGuid().ToString() }
$uri = "$path/results?$scope"
$receipt = Invoke-RestMethod @options -Headers $send -Method Post -Uri $uri -Body $body
$receipt`;

function Workflow() {
  return <details>
    <summary>PowerShell 예제 · 작업 착수부터 납품까지</summary>
    <div className="pp-stack">
      <p>같은 PowerShell 창에서 순서대로 실행하세요. 착수한 작업은 납품·반납·실패 처리 또는 관리자 회수 전까지 본인이 맡습니다.</p>
      <Example label="1. 작업 착수" code={start} />
      <p>청구범위 JSON의 항 번호와 본문으로 조사하세요. PDF에는 공개 이후 보정이 반영되지 않습니다. 저장 전 같은 이름의 PDF가 있는지 확인하세요.</p>
      <Example label="2. 청구항과 공개공보 확인" code={materials} />
      <p>예시를 실제 조사 결과로 바꿔 현재 폴더에 <code>result.json</code>으로 저장하세요. <code>payload</code> 내용만 담습니다.</p>
      <Example label="3. result.json 작성" code={report} />
      <ul>
        <li>버전 정보는 포털이 자동으로 기록합니다. <code>searchedAt</code>을 생략하면 최초 납품 시각을 사용합니다.</li>
        <li>순위는 1부터 매깁니다. 특허는 <code>documentNumber</code>에 국가코드·번호·공보종류 기호를, 비특허는 <code>title</code>에 논문명이나 문서 제목을 넣습니다. 원문은 <code>url</code>로 연결합니다.</li>
        <li>비특허는 발행장소·발행처(<code>publicationPlace</code>, <code>publisher</code>), 권·호(<code>volume</code>, <code>issue</code>)도 지원합니다. 발행일을 모르면 입수일 <code>acquiredDate</code>와 사유 <code>dateNote</code>를 사용하세요.</li>
        <li>문헌은 <code>maxCitations</code>건까지 입력합니다. 문헌이 없으면 <code>citations</code>에 빈 배열 <code>[]</code>을 넣습니다. 사유는 필요 없습니다.</li>
        <li>보고서는 선택입니다. 문헌별로 <code>reportMd</code>(최대 30,000자), 최상위에 <code>overallReportMd</code>(최대 120,000자)를 추가할 수 있습니다. 요청 전체는 UTF-8 기준 1,750,000바이트까지 보낼 수 있습니다.</li>
      </ul>
      <p>실행 즉시 <code>{'{"leaseId": "...", "payload": {...}}'}</code> 형식으로 납품합니다. 검토를 마친 결과만 전송하세요.</p>
      <Example label="4. 검색 결과 납품" code={deliver} />
      <p>수정 시 <code>PUT /results/{'{resultId}'}</code>로 <code>{'{"version": 1, "payload": {...}}'}</code>을 보내세요. 직전 응답의 <code>resultId</code>와 <code>version</code>을 사용합니다.</p>
    </div>
  </details>;
}

const uploadExamples = [
  { file: 'upload.json', label: '특허·비특허 문헌과 보고서', code: fullUpload },
  { file: 'upload-minimal.json', label: '특허 문헌 한 건만 납품', code: minimalUpload },
  { file: 'upload-empty.json', label: '관련 문헌이 없는 경우', code: emptyUpload },
];

function UploadExamples() {
  return <details>
    <summary>조사 결과 업로드용 JSON 예시 · API v2</summary>
    <div className="pp-stack">
      <p>모델별로 UTF-8 JSON 파일을 하나씩 작성하세요. ZIP의 <code>examples</code> 폴더에도 같은 예시가 있습니다.
        예시를 실제 결과로 바꾼 뒤 출원번호 폴더에서 <code>input.json</code>의 <code>resultFile</code>에 지정된 이름으로 저장하세요.
        출원번호와 모델명은 배정 정보에서 가져옵니다.</p>
      <ul>
        <li><code>documents</code>에 문헌을 추천 순서대로 넣으세요. 문헌 수는 <code>maxDocuments</code>를 넘을 수 없습니다. 특허는 <code>number</code>, 비특허는 <code>title</code>이 필요합니다.</li>
        <li>관련 청구항 <code>relatedClaims</code>, 문헌별 보고서 <code>reportMarkdown</code>, 종합 보고서 <code>overallReportMd</code>는 선택 사항입니다.</li>
        <li><code>documents</code> 배열은 필수입니다. <strong>빈 배열을 보내도 납품이 완료됩니다.</strong> 조사를 마친 후 관련 문헌이 없을 때만 사용하세요.</li>
      </ul>
      {uploadExamples.map(({ file, label, code }) => <Example key={file} label={label} code={code.trim()} />)}
    </div>
  </details>;
}

async function downloadPcKit() {
  const target = await chooseSaveFile('PriorArtPortal-PC.zip', 'application/zip', 'zip');
  if (!target) return;
  const [{ default: JSZip }, client, sync, guide, metadata] = await Promise.all([
    import('jszip'), import('../../frontier/client.py?raw'), import('../../frontier/pc_sync.py?raw'),
    import('../../frontier/PC_SYNC.md?raw'), import('../../frontier/portal-prior-art/agents/openai.yaml?raw'),
  ]);
  const zip = new JSZip();
  zip.file('client.py', client.default);
  zip.file('pc_sync.py', sync.default);
  zip.file('PC_SYNC.md', guide.default);
  for (const { file, code } of uploadExamples) zip.file('examples/' + file, code);
  zip.file('portal-prior-art/SKILL.md', researchSkill);
  zip.file('portal-prior-art/agents/openai.yaml', metadata.default);
  await writeChosenFile(target, await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }));
}

const instructions = researchSkill.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();

function ResearchSetup() {
  const [queue, setQueue] = useState('');
  const path = queue.trim().replace(/^진행 목록\s+/, '').replace(/^"(.*)"$/, '$1');
  const location = path ? '진행 목록은 "' + path + '"을 사용해. ' : '';
  const task = '담당 의뢰를 접수순으로 조사하고 지정된 결과 파일에 저장해 줘. 보류한 건은 이유를 알려 줘.';
  const invalid = !!path && !/(^|[\\/])queue\.json$/i.test(path);
  return <>
    <section className="pp-setup-step">
      <h3><span>3</span>공통 조사 지침 설치하기</h3>
      <p>Windows 탐색기에서 아래 경로를 열고 ZIP의 <code>portal-prior-art</code> 폴더를 통째로 복사해 넣으세요.
        두 앱을 모두 쓰면 각각 설치하세요. <code>skills</code> 폴더가 없으면 먼저 만드세요.</p>
      <dl>
        <div><dt>ChatGPT · Codex</dt><dd><code>%USERPROFILE%\.codex\skills</code></dd></div>
        <div><dt>Claude Code</dt><dd><code>%USERPROFILE%\.claude\skills</code></dd></div>
      </dl>
      <p>설치한 뒤 <code>skills\portal-prior-art\SKILL.md</code>가 있는지 확인하세요.
        스킬을 설치하지 않아도 다음 단계에서 공통 지침을 직접 복사할 수 있습니다.</p>
    </section>
    <section className="pp-setup-step">
      <h3><span>4</span>각 앱에서 조사 예약하기</h3>
      <p>PowerShell에 표시된 <strong>진행 목록</strong> 경로를 붙여 넣으면 두 실행 문구에 함께 반영됩니다.
        Codex는 <code>research.chatgpt</code>, Claude는 <code>research.claude</code> 목록을 읽습니다.</p>
      <label>진행 목록 경로 (권장)
        <input type="text" autoComplete="off" spellCheck={false} value={queue} onChange={event => setQueue(event.target.value)}
          aria-invalid={invalid} aria-describedby="pp-queue-help" placeholder="D:\선행기술조사\a1b2c3d4e5f6\queue.json" />
      </label>
      {invalid ? <p id="pp-queue-help" role="alert">파일 이름까지 포함한 <code>queue.json</code> 경로를 입력하세요.</p> : <>
        <p id="pp-queue-help">{path
          ? '두 앱에서 이 진행 목록이 있는 폴더를 작업 폴더로 여세요.'
          : '비워 두면 현재 작업 폴더, 사용자 홈의 PriorArtPortal 순으로 queue.json을 찾습니다. 목록이 여러 개라면 전체 경로를 지정하세요.'}</p>
        <p>각 앱의 로컬 예약 작업에 아래 문구를 붙여 넣고 웹 검색과 작업 폴더 읽기·쓰기를 허용하세요.
          조사 주기는 앱마다 따로 정합니다. 예를 들어 두 앱 모두 30분마다 실행하도록 예약할 수 있습니다.</p>
        <div className="pp-schedule-prompts">
          <Example label="ChatGPT · Codex 실행 문구" code={'$portal-prior-art 실행. ' + location + 'ChatGPT ' + task} />
          <Example label="Claude Code 실행 문구" code={'/portal-prior-art ' + location + 'Claude ' + task} />
        </div>
        <details className="pp-research-text">
          <summary>스킬 설치 없이 공통 지침 복사하기</summary>
          <p>아래 지침을 예약 작업에 붙여 넣고, 사용할 모델의 담당 의뢰를 조사하라고 요청하세요.</p>
          <Example label="선행기술조사 지침" code={(location ? location + '\n\n' : '') + instructions} />
        </details>
      </>}
    </section>
  </>;
}

function psQuote(value: string) {
  return "'" + value.replace(/['‘’‚‛]/g, '$&$&') + "'";
}

function PcSync({ origin, bureau }: { origin: string; bureau: string }) {
  const { run, busy } = usePortal();
  const [out, setOut] = useState('');
  const [includePdf, setIncludePdf] = useState(true);
  const [checkReports, setCheckReports] = useState(false);
  const folder = out.trim().replace(/^"(.*)"$/, '$1');
  const command = 'python -X utf8 .\\pc_sync.py --url ' + psQuote(origin) + ' --bureau ' + psQuote(bureau) + ' --interval 60' +
    (folder ? ' --out ' + psQuote(folder) : '') + (includePdf ? '' : ' --no-pdf') + (checkReports ? ' --check-reports' : '');
  return <div className="pp-stack pp-pc-guide">
    <div className="pp-head">
      <div>
        <h2>PC에서 선행기술조사 시작하기</h2>
        <p>Python이 의뢰와 공보를 내려받습니다. Codex와 Claude가 조사 결과를 저장하면 Python이 자동으로 납품합니다.</p>
      </div>
      <button type="button" className="pp-primary" disabled={busy} onClick={() => run(downloadPcKit)}>
        <AppIcon name="document-download" size={20} />프로그램과 조사 지침 받기 (ZIP)
      </button>
    </div>
    <section className="pp-setup-step">
      <h3><span>1</span>PC용 키와 프로그램 준비하기</h3>
      <p>이 PC에서 쓸 <strong>{bureau}</strong> 업무 공간의 키가 없다면 화면 상단에서 <strong>API 키 발급</strong>을 누르세요.
        키는 발급할 때만 보이므로 복사해 보관하세요. PC마다 다른 키를 사용하세요.</p>
      <p>Python 3.10 이상이 설치된 PC에서 ZIP을 풀어 주세요. 동기화 프로그램, <code>portal-prior-art</code> 조사 지침,
        사용 설명서(<code>PC_SYNC.md</code>), 결과 JSON 예시가 들어 있습니다. 추가 패키지는 필요 없습니다.</p>
    </section>
    <section className="pp-setup-step">
      <h3><span>2</span>Python 동기화 시작하기</h3>
      <p><code>pc_sync.py</code>와 <code>client.py</code>가 있는 폴더에서 PowerShell을 열고 아래 명령을 실행하세요.
        <strong> 포털 자동화 API 키</strong> 입력 안내가 나오면 키를 붙여 넣으세요. AI에는 키를 전달하지 마세요.</p>
      <div className="pp-sync-options">
        <label>의뢰 저장 폴더 (선택)
          <input type="text" autoComplete="off" spellCheck={false} placeholder="D:\선행기술조사"
            value={out} onChange={event => setOut(event.target.value)} />
          <small>비워 두면 사용자 홈의 PriorArtPortal 아래에 PC별로 저장합니다.</small>
        </label>
        <div>
          <label className="pp-check">
            <input type="checkbox" checked={includePdf} onChange={event => setIncludePdf(event.target.checked)} />
            공개공보 PDF도 출원번호 폴더에 자동 저장
          </label>
          <label className="pp-check">
            <input type="checkbox" checked={checkReports} onChange={event => setCheckReports(event.target.checked)} />
            납품 전 공개일, 원문 링크, 관련 청구항과 보고서 추가 검사
          </label>
        </div>
      </div>
      {!includePdf && <p className="pp-hint" role="status">공보 링크만 받습니다. PDF가 없는 의뢰는 AI 조사 목록에 나오지 않습니다.
        자동 조사를 하려면 공개공보 자동 저장을 켜세요.</p>}
      <Example label="PC 동기화 실행" code={command} />
      <p><strong>PowerShell 창을 켜 두세요.</strong> 첫 실행부터 의뢰를 접수순으로 최대 5건까지 받습니다.
        60초마다 완료된 결과를 먼저 올리고 빈자리를 채웁니다. 여러 모델이 맡은 의뢰도 한 건으로 셉니다.</p>
    </section>
    <ResearchSetup />
    <section className="pp-setup-step">
      <h3><span>5</span>조사 진행과 납품 확인하기</h3>
      <p><code>queue.json</code>의 <code>inputFile</code>에 적힌 출원번호 폴더를 열어 확인하세요. 두 모델은 같은 의뢰를 독립적으로 조사합니다.</p>
      <dl>
        <div><dt>의뢰 수신</dt><dd><code>input.json</code>에서 보정된 청구항과 담당 모델을 확인하세요.
          공개공보는 포털의 KIPRIS 키로 받아 <code>publication.pdf</code>로 저장합니다.</dd></div>
        <div><dt>조사 중</dt><dd><code>chatgpt.tmp</code> 또는 <code>claude.tmp</code>가 생깁니다. 3시간 이상 갱신되지 않으면
          Python이 동기화할 때 삭제하고 다음 예약에서 다시 조사할 수 있습니다.</dd></div>
        <div><dt>조사 완료</dt><dd>AI가 <code>chatgpt.json</code> 또는 <code>claude.json</code>을 저장하면 다음 동기화 때 해당 결과를 올립니다.</dd></div>
        <div><dt>납품 완료</dt><dd>포털에서 결과를 접수하면 <code>chatgpt.receipt.json</code> 또는 <code>claude.receipt.json</code>이 생깁니다.</dd></div>
      </dl>
      <p>동기화를 멈추려면 <kbd>Ctrl+C</kbd>를 누르세요. 같은 키와 저장 폴더로 다시 실행하면 기존 배정부터 이어집니다.</p>
    </section>
    <UploadExamples />
  </div>;
}

export function ApiGuide({ bureau }: { bureau: string }) {
  const [reference, setReference] = useState(false);
  // Accounts is only mounted after the browser receives a valid signed-in identity.
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const api = origin + '/api/v1';
  const connect = `$api = '${api}'
$scope = 'bureau=${encodeURIComponent(bureau)}'
$key = Read-Host '포털 API 키' -AsSecureString
$auth = @{ Authorization = 'Bearer ' + [Net.NetworkCredential]::new('', $key).Password }
$options = @{ MaximumRedirection = 0; ContentType = 'application/json; charset=utf-8'; ErrorAction = 'Stop' }
$list = Invoke-RestMethod @options -Headers $auth -Uri "$api/jobs?$scope&state=queued"
$list | ConvertTo-Json -Depth 6`;
  return <section className="pp-card pp-api">
    <div className="pp-guide-tabs" role="group" aria-label="API 안내">
      <button aria-pressed={!reference} onClick={() => setReference(false)}>사용 방법</button>
      <button aria-pressed={reference} onClick={() => setReference(true)}>지원 API <span>{endpoints.length}</span></button>
    </div>
    <div hidden={reference}><PcSync key={bureau} origin={origin} bureau={bureau} /></div>
    {reference && <div className="pp-stack">
      <h2 className="ui-sr-only">지원 API</h2>
      <p>발급한 심사국의 AI 검색 전용입니다. 모든 경로에 <code>?bureau={bureau}</code>를 붙이고 <code>Authorization: Bearer &lt;API 키&gt;</code> 헤더를 보내세요.</p>
      <UploadExamples />
      <details>
        <summary>개별 작업 연결 방법 · API v1</summary>
        <div className="pp-stack">
          <dl>
            <div><dt>기본 주소</dt><dd><code>{api}</code></dd></div>
            <div><dt>필수 쿼리</dt><dd><code>bureau={bureau}</code> <small>모든 요청에 한 번만 지정</small></dd></div>
            <div><dt>인증 헤더</dt><dd><code>Authorization: Bearer &lt;API 키&gt;</code></dd></div>
            <div><dt>본문 형식</dt><dd><code>Content-Type: application/json</code> <small>UTF-8</small></dd></div>
          </dl>
          <p>PowerShell 7에서 아래 명령을 실행하고 ‘포털 API 키’에 발급받은 키를 붙여 넣으세요.</p>
          <Example label="연결 확인 · 대기 작업 조회" code={connect} />
          <p>응답에 <code>items</code>가 있으면 연결된 것입니다. <code>[]</code>은 대기 작업이 없다는 뜻입니다. 키가 남지 않도록 작업 후 PowerShell 세션을 종료하세요.</p>
          <Workflow />
        </div>
      </details>
      <div className="pp-table" tabIndex={0} role="region" aria-label="지원 API 목록">
        <table>
          <thead><tr><th scope="col">기능</th><th scope="col">메서드</th><th scope="col">경로</th><th scope="col">사용 방법</th></tr></thead>
          <tbody>{endpoints.map(([method, path, name, help]) => <tr key={path}>
            <th scope="row">{name}</th><td><span data-method={method}>{method}</span></td><td><code>{path}</code></td><td>{help}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <p>착수·납품·수정 요청마다 <code>Idempotency-Key</code> 헤더에 새 UUID를 넣으세요. 재전송할 때는 같은 키와 본문을 사용하세요.</p>
      <details>
        <summary>오류 코드별 해결 방법</summary>
        <ul>
          <li><b>400</b> 심사국, 필수 헤더, JSON 형식과 문헌 정보를 확인하세요.</li>
          <li><b>401</b> 인증 헤더의 Bearer 뒤 공백, 키 발급 심사국과 폐기 여부를 확인하세요.</li>
          <li><b>403</b> 지원 경로와 조사 권한을 확인하세요. 청구항과 공개공보는 현재 맡은 작업만 받을 수 있습니다.</li>
          <li><b>409</b> 작업 상세에서 담당 여부와 버전을 확인하세요. 같은 재전송 키로 다른 본문을 보내도 충돌합니다.</li>
          <li><b>413</b> 요청 본문을 1,750,000바이트 이하로 줄이세요.</li>
        </ul>
        <p>문의할 때는 응답의 <code>requestId</code>와 오류 메시지만 전달하세요. 키나 인증 헤더는 공유하지 마세요.</p>
      </details>
    </div>}
  </section>;
}
