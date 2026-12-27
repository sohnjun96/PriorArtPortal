import { type ReactNode, useState } from 'react';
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
        <li>예약 조사에서는 각 문헌에 관련 청구항 요약과 구성대비표를 넣습니다. 종합보고서는 핵심 판단만 3문장, 300자 이내로 정리합니다.</li>
        <li><code>documents</code> 배열은 필수입니다. <strong>빈 배열을 보내도 납품이 완료됩니다.</strong> 조사를 마친 후 관련 문헌이 없을 때만 사용하세요.</li>
      </ul>
      {uploadExamples.map(({ file, label, code }) => <Example key={file} label={label} code={code.trim()} />)}
    </div>
  </details>;
}

const instructions = researchSkill.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim() + '\n';

async function downloadInstructions() {
  const target = await chooseSaveFile('RESEARCH.md', 'text/markdown', 'md');
  if (target) await writeChosenFile(target, new Blob([instructions], { type: 'text/markdown;charset=utf-8' }));
}

export async function downloadPcKit(bureau: string, getKey: () => Promise<string>) {
  // Ask for a destination first. Cancelling the picker must not use up an API key.
  const target = await chooseSaveFile('PriorArtPortal-PC.zip', 'application/zip', 'zip');
  if (!target) return null;
  const [{ default: JSZip }, client, sync, guide, launcher] = await Promise.all([
    import('jszip'), import('../../frontier/client.py?raw'), import('../../frontier/pc_sync.py?raw'),
    import('../../frontier/PC_SYNC.md?raw'), import('../../frontier/start.cmd?raw'),
  ]);
  const zip = new JSZip();
  zip.file('start.cmd', launcher.default.replace(/\r?\n/g, '\r\n'));
  zip.file('client.py', client.default);
  zip.file('pc_sync.py', sync.default);
  zip.file('PC_SYNC.md', guide.default);
  zip.file('work/RESEARCH.md', instructions);
  for (const { file, code } of uploadExamples) zip.file('examples/' + file, code);
  // Only the browser ever assembles the personalized ZIP. Keep credentials outside the AI project.
  const apiKey = await getKey();
  zip.file('pc-settings.json', JSON.stringify({ url: window.location.origin, bureau, apiKey }, null, 2));
  return writeChosenFile(target, await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }));
}

async function downloadProgramUpdate(file: 'client.py' | 'pc_sync.py') {
  const filename = file === 'pc_sync.py' ? 'PriorArtPortal-PC-sync-update.zip' : 'PriorArtPortal-PC-update.zip';
  const target = await chooseSaveFile(filename, 'application/zip', 'zip');
  if (!target) return;
  const [{ default: JSZip }, source] = await Promise.all([
    import('jszip'), file === 'pc_sync.py' ? import('../../frontier/pc_sync.py?raw') : import('../../frontier/client.py?raw'),
  ]);
  const zip = new JSZip();
  zip.file(file, source.default);
  await writeChosenFile(target, await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }));
}

function taskFor(model: 'chatgpt' | 'claude') {
  const agent = model === 'claude' ? 'general-purpose 서브 에이전트' : '서브 에이전트';
  return '현재 작업 폴더의 RESEARCH.md를 읽고 queue.json의 research.' + model +
    '만 확인해 줘. 두 파일 중 하나라도 없거나 목록이 비면 종료해. ' +
    '조사할 건이 여러 건이면 접수순으로 의뢰마다 새 ' + agent + '를 하나씩 만들어 독립적으로 병렬 조사해. ' +
    '각자 한 건만 맡아 지정된 resultFile에 저장하고, 모두 끝나면 건별 상태를 요약해 줘. 이 폴더 밖의 로컬 파일은 열지 마.';
}

function ScheduleHelp() {
  const { run, busy } = usePortal();
  return <section className="pp-setup-step">
    <h3><span>3</span>ChatGPT 또는 Claude에서 조사 예약하기</h3>
    <p>사용하는 데스크톱 앱에서 <strong>압축을 푼 폴더 안의 <code>work</code>만</strong> 선택하세요.
      두 앱을 쓰면 같은 폴더를 각각 지정하세요. 웹 검색과 해당 폴더의 읽기·쓰기가 필요합니다.</p>
    <p><strong>앱마다 예약 하나면 됩니다.</strong> 의뢰가 여러 건이면 각 앱이 접수순으로 건마다 새 서브 에이전트를 배정합니다.
      동시에 실행할 수 있는 수만큼 병렬로 조사하고, 예약 대화에는 건별 처리 결과를 요약합니다.
      서브 에이전트를 사용할 수 없는 환경에서는 새 대화마다 한 건씩 조사합니다.</p>
    <details>
      <summary>이미 예약했다면 조사 지침과 예약 문구 업데이트하기</summary>
      <p>진행 중인 조사가 끝나면 아래 파일로 기존 <code>work/RESEARCH.md</code>를 교체하세요.
        각 앱에서 기존 예약을 열고 아래의 새 문구로 바꿔 저장하세요. API 키는 그대로 사용합니다.</p>
      <button type="button" className="pp-small" disabled={busy} onClick={() => run(downloadInstructions)}>
        <AppIcon name="document-download" size={17} />RESEARCH.md 받기
      </button>
    </details>
    <div className="pp-schedule-prompts">
      <div>
        <h4>ChatGPT · Codex</h4>
        <ol>
          <li>ChatGPT 데스크톱 앱에서 <b>Codex</b>를 열고 <kbd>Ctrl+O</kbd>를 누르세요. 압축을 푼 위치에서 <code>work</code> 폴더를 선택하세요.</li>
          <li>사이드바의 <b>예약(Scheduled)</b>에서 매번 새 대화로 실행되는 독립 작업을 만들고 프로젝트로 <code>work</code>를 선택하세요.</li>
          <li>아래 문구를 붙여 넣고 반복 주기를 정해 저장하세요. 실행 위치를 묻는 경우 <b>로컬</b>을 선택하세요.</li>
        </ol>
        <Example label="ChatGPT 예약 문구" code={taskFor('chatgpt')} />
        <a className="pp-text" href="https://developers.openai.com/codex/app/automations/" target="_blank" rel="noopener noreferrer">ChatGPT 예약 도움말</a>
      </div>
      <div>
        <h4>Claude · Code</h4>
        <ol>
          <li>Claude 데스크톱 앱의 <b>Code → Scheduled → New task</b>를 여세요. 수동 설정 메뉴가 보이면 선택하세요.</li>
          <li><b>Advanced settings → General</b>에서 <b>Only on this computer</b>를 켜고 <b>Local folder</b>에 <code>work</code>를 지정하세요. Local과 Cloud 중 고르는 화면에서는 Local을 선택하세요.</li>
          <li>아래 문구를 붙여 넣고 <b>Trigger</b>에서 반복 주기를 정한 뒤 <b>Create</b>를 누르세요.</li>
        </ol>
        <Example label="Claude 예약 문구" code={taskFor('claude')} />
        <a className="pp-text" href="https://code.claude.com/docs/en/desktop-scheduled-tasks" target="_blank" rel="noopener noreferrer">Claude Code 예약 도움말</a>
      </div>
    </div>
    <details>
      <summary>Claude에서 Cowork를 사용하는 경우</summary>
      <p><b>Scheduled → New task → Set up manually</b>에서 위 Claude 문구와 주기를 입력하세요.
        폴더로 <code>work</code>를 선택하고 <b>Require this computer</b>가 켜졌는지 확인한 뒤 저장하세요.
        로컬 폴더를 선택할 수 없다면 위의 Code 탭을 사용하세요.{' '}
        <a className="pp-text" href="https://support.claude.com/en/articles/13854387-schedule-recurring-tasks-in-claude-cowork" target="_blank" rel="noopener noreferrer">Cowork 예약 도움말</a></p>
    </details>
    <p>처음에는 매시간 한 번으로 설정하고 한 번 직접 실행해 보세요. 예약 시각에 PC가 절전 상태에 들어가지 않도록 하고
      <strong> 동기화 창과 사용하는 앱을 켜 두세요.</strong></p>
  </section>;
}

function PcSync({ children }: { children: ReactNode }) {
  const { run, busy } = usePortal();
  return <div className="pp-stack pp-pc-guide">
    <div>
      <h2>PC에서 선행기술조사 시작하기</h2>
      <p>Windows에서 <code>start.cmd</code>를 실행하고 ChatGPT 또는 Claude에 <code>work</code> 폴더를 연결하세요.
        조사 지침은 폴더에 들어 있어 따로 설치할 필요가 없습니다.</p>
    </div>
    <section className="pp-setup-step">
      <h3><span>1</span>내 PC용 ZIP 받기</h3>
      {children}
    </section>
    <section className="pp-setup-step">
      <h3><span>2</span>압축을 풀고 start.cmd 실행하기</h3>
      <ol>
        <li>Python 3.10 이상이 설치된 PC에서 ZIP을 새 폴더에 모두 풀고 <strong>start.cmd</strong>를 더블클릭하세요.</li>
        <li>실행 창에 표시된 <strong>work</strong> 폴더에 <code>RESEARCH.md</code>와 <code>queue.json</code>이 있으면 예약할 준비가 된 것입니다.</li>
      </ol>
      <p>Python은 바로 의뢰와 공개공보를 받고, 이후 60초마다 완료된 결과를 먼저 올립니다.
        접수순으로 PC당 최대 5건을 유지합니다.</p>
    </section>
    <ScheduleHelp />
    <section className="pp-setup-step">
      <h3><span>4</span>조사 진행과 납품 확인하기</h3>
      <p><code>work</code> 아래 출원번호 폴더에서 진행 상황을 확인하세요. Codex는 <code>chatgpt</code>, Claude는 <code>claude</code> 이름으로 각각 저장합니다.</p>
      <dl>
        <div><dt>의뢰 수신</dt><dd><code>input.json</code>에 청구항과 모델 목록이, <code>publication.pdf</code>에 공개공보가 저장됩니다.</dd></div>
        <div><dt>조사 중</dt><dd><code>chatgpt.tmp</code> 또는 <code>claude.tmp</code>가 3시간 이상 갱신되지 않으면 동기화 때 정리하고 다음 예약에서 다시 조사합니다.</dd></div>
        <div><dt>조사 완료</dt><dd><code>chatgpt.json</code> 또는 <code>claude.json</code>이 생기면 Python이 다음 동기화 때 자동으로 납품합니다.</dd></div>
        <div><dt>모델별 접수</dt><dd>포털이 접수하면 <code>chatgpt.receipt.json</code> 또는 <code>claude.receipt.json</code>이 생깁니다.</dd></div>
        <div><dt>납품 완료</dt><dd>담당 모델이 모두 접수되면 Python이 출원번호 폴더를 통째로 <strong>work/완료된 건</strong>으로 옮깁니다. 일부만 접수된 건은 원래 위치에 남습니다.</dd></div>
      </dl>
      <details>
        <summary>기존 PC에 완료 폴더 자동 정리 기능 추가하기</summary>
        <p>동기화 창에서 <kbd>Ctrl+C</kbd>를 누르고 아래 ZIP의 <code>pc_sync.py</code>만 기존 파일과 교체한 뒤{' '}
          <code>start.cmd</code>를 다시 실행하세요. 기존 키와 설정은 유지됩니다. 이전에 납품한 건도 접수증을 확인해 정리합니다.</p>
        <button type="button" className="pp-small" disabled={busy} onClick={() => run(() => downloadProgramUpdate('pc_sync.py'))}>
          <AppIcon name="document-download" size={17} />pc_sync.py 업데이트 받기 (ZIP)
        </button>
      </details>
      <p>동기화를 멈추려면 <kbd>Ctrl+C</kbd>를 누르세요. 다시 시작할 때는 같은 폴더에서 <code>start.cmd</code>를 실행하세요.</p>
    </section>
    <UploadExamples />
  </div>;
}

export function ApiGuide({ bureau, children }: { bureau: string; children: ReactNode }) {
  const { run, busy } = usePortal();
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
    <div hidden={reference}><PcSync>{children}</PcSync></div>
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
          <li><b>403</b> 포털에서 거부했다면 키를 발급한 심사국과 조사 권한을 확인하세요.
            구버전에서 “담당 권한을 확인하세요”가 뜨면 먼저 동기화를 멈추고 아래 ZIP의 <code>client.py</code>만
            기존 파일과 교체한 뒤 <code>start.cmd</code>를 다시 실행하세요. 기존 키와 작업 폴더는 유지됩니다.
            <div><button type="button" className="pp-small" disabled={busy} onClick={() => run(() => downloadProgramUpdate('client.py'))}>
              <AppIcon name="document-download" size={17} />client.py 업데이트 받기 (ZIP)
            </button></div>
          </li>
          <li><b>409</b> 작업 상세에서 담당 여부와 버전을 확인하세요. 같은 재전송 키로 다른 본문을 보내도 충돌합니다.</li>
          <li><b>413</b> 요청 본문을 1,750,000바이트 이하로 줄이세요.</li>
        </ul>
        <p>문의할 때는 응답의 <code>requestId</code>와 오류 메시지만 전달하세요. 키나 인증 헤더는 공유하지 마세요.</p>
      </details>
    </div>}
  </section>;
}
