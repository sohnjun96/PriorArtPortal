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

async function downloadSyncTool() {
  const target = await chooseSaveFile('PriorArtPortal-PC.zip', 'application/zip', 'zip');
  if (!target) return;
  const [{ default: JSZip }, client, sync, guide] = await Promise.all([
    import('jszip'), import('../../frontier/client.py?raw'), import('../../frontier/pc_sync.py?raw'),
    import('../../frontier/PC_SYNC.md?raw'),
  ]);
  const zip = new JSZip();
  zip.file('client.py', client.default);
  zip.file('pc_sync.py', sync.default);
  zip.file('PC_SYNC.md', guide.default);
  for (const { file, code } of uploadExamples) zip.file('examples/' + file, code);
  await writeChosenFile(target, await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }));
}

async function downloadResearchSkill() {
  const target = await chooseSaveFile('portal-prior-art.zip', 'application/zip', 'zip');
  if (!target) return;
  const [{ default: JSZip }, metadata] = await Promise.all([
    import('jszip'), import('../../frontier/portal-prior-art/agents/openai.yaml?raw'),
  ]);
  const zip = new JSZip();
  zip.file('portal-prior-art/SKILL.md', researchSkill);
  zip.file('portal-prior-art/agents/openai.yaml', metadata.default);
  await writeChosenFile(target, await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }));
}

const instructions = researchSkill.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();

function ResearchSkill() {
  const { run, busy } = usePortal();
  const [queue, setQueue] = useState('');
  const path = queue.trim().replace(/^"|"$/g, '');
  const location = path ? `진행 목록은 "${path}"을 사용해. ` : '';
  const task = '담당 의뢰를 접수순으로 조사하고 지정된 결과 파일에 저장해 줘. 보류한 건은 이유를 알려 줘.';
  return <details>
    <summary>ChatGPT와 Claude로 선행기술조사 예약하기</summary>
    <div className="pp-stack">
      <div className="pp-head">
        <strong>공통 조사 지침</strong>
        <button type="button" disabled={busy} onClick={() => run(downloadResearchSkill)}>
          <AppIcon name="document-download" size={20} />조사 지침 받기 (ZIP)
        </button>
      </div>
      <p>PC 동기화 프로그램을 켜 두면 Python이 공보를 받고 모델별로 조사할 의뢰를 정리합니다.
        두 AI는 같은 공보와 청구항을 읽고 각자 <code>chatgpt.json</code>과 <code>claude.json</code>을 작성합니다.
        <strong> 완성된 결과는 다음 동기화 때 자동 납품됩니다.</strong></p>
      <ol>
        <li>ZIP 안의 <code>portal-prior-art</code> 폴더를 사용자 홈의 Codex용 <code>.codex/skills</code> 또는 Claude Code용 <code>.claude/skills</code>에 넣으세요. 둘 다 사용하면 각각 설치하세요.</li>
        <li>동기화 폴더를 열고 아래 모델별 문구로 실행하거나 각 앱에서 로컬 작업으로 예약하세요. 웹 검색과 로컬 파일 읽기·쓰기가 필요합니다.</li>
      </ol>
      <p>조사 중 임시 파일이 3시간 이상 갱신되지 않으면 Python이 동기화할 때 삭제합니다. 다음 예약 실행에서 해당 건을 다시 조사할 수 있습니다.</p>
      <label>진행 목록 경로 (선택)
        <input type="text" autoComplete="off" value={queue} onChange={event => setQueue(event.target.value)}
          placeholder="동기화 프로그램에 표시된 queue.json 전체 경로" />
      </label>
      <p>저장 폴더를 바꿨거나 진행 목록이 여러 개라면 경로를 입력하세요.</p>
      <Example label="ChatGPT · Codex 실행 문구" code={`$portal-prior-art 실행. ${location}ChatGPT ${task}`} />
      <Example label="Claude Code 실행 문구" code={`/portal-prior-art ${location}Claude ${task}`} />
      <details className="pp-research-text">
        <summary>스킬 설치 없이 공통 지침 복사하기</summary>
        <Example label="선행기술조사 지침" code={(location ? location + '\n\n' : '') + instructions} />
      </details>
    </div>
  </details>;
}

function PcSync({ origin, bureau }: { origin: string; bureau: string }) {
  const { run, busy } = usePortal();
  const [includePdf, setIncludePdf] = useState(true);
  const [checkReports, setCheckReports] = useState(false);
  const command = `python -X utf8 .\\pc_sync.py --url '${origin}' --bureau '${bureau}' --interval 60` +
    (includePdf ? '' : ' --no-pdf') + (checkReports ? ' --check-reports' : '');
  return <>
    <div className="pp-head">
      <h2>PC 자동 동기화</h2>
      <button type="button" className="pp-primary" disabled={busy} onClick={() => run(downloadSyncTool)}>
        <AppIcon name="document-download" size={20} />Python 프로그램 받기 (ZIP)
      </button>
    </div>
    <p>60초마다 완료된 결과를 먼저 납품하고, {bureau}의 대기 의뢰를 접수순으로 받습니다.
      한 PC에서 최대 5건을 맡으며, 한 의뢰에 모델이 여러 개여도 한 건으로 셉니다.</p>
    <ol>
      <li>PC마다 키를 하나씩 발급하세요. 같은 키를 쓰면 의뢰 목록도 같습니다.</li>
      <li>Python 3.10 이상이 설치된 PC에 ZIP을 풀고, 해당 폴더의 PowerShell에서 아래 명령을 실행한 뒤 키를 입력하세요.</li>
    </ol>
    <label className="pp-check">
      <input type="checkbox" checked={includePdf} onChange={event => setIncludePdf(event.target.checked)} />
      공개공보 PDF도 출원번호 폴더에 자동 저장
    </label>
    <label className="pp-check">
      <input type="checkbox" checked={checkReports} onChange={event => setCheckReports(event.target.checked)} />
      납품 전 AI 조사 지침에 따라 공개일, 원문 링크, 관련 청구항과 보고서도 검사
    </label>
    <Example label="PC 동기화 실행" code={command} />
    <p>실행 직후 의뢰가 배정됩니다. <code>queue.json</code>의 <code>inputFile</code> 경로를 따라 출원번호 폴더에서 <code>input.json</code>을 열면
      선택한 청구범위의 모든 청구항과 모델 목록을 볼 수 있습니다.</p>
    <p>포털이 서버의 KIPRIS 키로 공보를 가져옵니다. {includePdf
      ? <>여러 모델이 같은 <code>publication.pdf</code>를 사용합니다.</>
      : <>위 명령의 <code>--no-pdf</code> 옵션을 사용하면 공보 링크만 받습니다.</>}
      {' '}<code>queue.json</code>과 <code>input.json</code>의 <code>publicationUrl</code>은 조사 중에 같은 PC 키로 요청하세요.
      공개 이후 보정된 청구항은 <code>input.json</code>을 기준으로 조사하세요.</p>
    <p>예를 들어 <code>10-2024-0000001</code> 폴더에 <code>chatgpt.json</code>과 <code>claude.json</code>을 각각 저장하면
      다음 동기화 때 완성된 결과부터 자동으로 납품됩니다. 접수증은 <code>chatgpt.receipt.json</code>처럼 같은 폴더에 생성됩니다.</p>
    <ResearchSkill />
    <UploadExamples />
  </>;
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
      <button aria-pressed={!reference} onClick={() => setReference(false)}>API 연결 방법</button>
      <button aria-pressed={reference} onClick={() => setReference(true)}>지원 API <span>{endpoints.length}</span></button>
    </div>
    {!reference ? <div className="pp-stack" key="connect">
      <h2 className="ui-sr-only">API 연결 방법</h2>
      <PcSync origin={origin} bureau={bureau} />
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
    </div> : <div className="pp-stack" key="reference">
      <h2 className="ui-sr-only">지원 API</h2>
      <p>발급한 심사국의 AI 검색 전용입니다. 모든 경로에 <code>?bureau={bureau}</code>를 붙이고 <code>Authorization: Bearer &lt;API 키&gt;</code> 헤더를 보내세요.</p>
      <UploadExamples />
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
