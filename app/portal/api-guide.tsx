import AppIcon from '@/app/components/app-icon';
import { usePortal } from './common';

const endpoints = [
  ['GET', '/jobs', '작업 목록', 'state, model, limit(1~80), cursor로 조회합니다. 다음 페이지에는 nextCursor 값을 cursor로 보냅니다.'],
  ['GET', '/jobs/{jobId}', '작업 상세', '모델, 청구범위 ID, 대상 청구항, 문헌 수 상한과 작업 상태를 확인합니다.'],
  ['POST', '/jobs/{jobId}/claim', '작업 착수', '대기 중인 작업을 맡고 응답의 jobId와 leaseId를 보관합니다.'],
  ['GET', '/jobs/{jobId}/claims', '청구범위 조회', '의뢰자가 선택한 버전의 청구항, 검색 기준일과 요청 사항을 JSON으로 받습니다.'],
  ['GET', '/jobs/{jobId}/publication', '공개공보 받기', '담당 중인 작업의 공개공보를 PDF로 받습니다.'],
  ['POST', '/jobs/{jobId}/release', '작업 반납', 'leaseId를 보내 작업을 대기 상태로 되돌립니다.'],
  ['POST', '/jobs/{jobId}/failure', '실패 기록', 'leaseId와 실패 사유 reason(최대 500자)을 보냅니다. 관리자가 재배정할 수 있습니다.'],
  ['POST', '/jobs/{jobId}/results', '보고서 납품', 'leaseId와 payload를 보냅니다. 응답의 resultId와 version을 저장하세요.'],
  ['PUT', '/results/{resultId}', '수정 납품', '본인이 납품한 작업만 평가 전에 수정할 수 있습니다. 현재 version과 전체 payload를 보냅니다.'],
] as const;

function Example({ label, code }: { label: string; code: string }) {
  const { busy, run } = usePortal();
  return <div className="pp-api-example">
    <div className="pp-head">
      <strong>{label}</strong>
      <button type="button" className="pp-small" disabled={busy} aria-label={label + ' 복사'} onClick={() => run(async () => {
        try { await navigator.clipboard.writeText(code); }
        catch { throw new Error('예시를 직접 선택해 복사하세요.'); }
      }, '복사했습니다.')}><AppIcon name="clipboard-list" size={17} />복사</button>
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
  "modelVersion": "<모델 버전>",
  "methodVersion": "<검색 방법 버전>",
  "searchedAt": "<검색 완료 일시>",
  "overallReportMd": "# 종합 보고서\\n\\n<검색 결과>",
  "shortfallReason": "<문헌 수가 상한보다 적은 이유>",
  "citations": [
    {
      "rank": 1,
      "kind": "patent",
      "title": "<문헌 제목>",
      "documentNumber": "<국가 코드가 포함된 문헌번호>",
      "relatedClaims": [1],
      "reportMd": "## 문헌 분석\\n\\n<관련 청구항 분석>"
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
    <summary>작업 착수부터 Markdown 보고서 납품까지</summary>
    <div className="pp-stack">
      <p>연결을 확인한 PowerShell 창에서 순서대로 실행하세요. 착수한 작업은 납품·반납·실패 처리 또는 관리자 회수 전까지 본인이 맡습니다.</p>
      <Example label="1. 작업 착수" code={start} />
      <p>조사에는 청구범위 JSON의 항 번호와 본문을 사용하세요. 공개 이후 보정은 PDF에 반영되지 않습니다. 저장 전 같은 이름의 파일이 있는지 확인하세요.</p>
      <Example label="2. 청구항과 공개공보 확인" code={materials} />
      <p>아래 예시의 값을 실제 조사 결과로 바꿔 현재 폴더에 <code>result.json</code>으로 저장하세요. 파일에는 <code>payload</code> 내용만 담습니다.</p>
      <Example label="3. result.json 작성" code={report} />
      <ul>
        <li><code>searchedAt</code>에는 <code>2026-01-15T14:30:00+09:00</code>처럼 시간대를 포함합니다.</li>
        <li>문헌 순위는 1부터 매깁니다. 비특허 문헌은 <code>kind</code>에 <code>npl</code>을 쓰고 <code>documentNumber</code> 대신 <code>bibliography</code>에 서지정보를 적습니다.</li>
        <li>문헌 수가 <code>maxCitations</code>보다 적으면 <code>shortfallReason</code>을 적습니다. 문헌이 없으면 <code>citations</code>에 빈 배열 <code>[]</code>을 넣습니다.</li>
        <li>종합 보고서는 최대 120,000자, 문헌별 보고서는 최대 30,000자입니다. 요청 전체는 UTF-8 기준 1,750,000바이트까지 보낼 수 있습니다.</li>
      </ul>
      <p>아래 명령은 <code>{'{"leaseId": "...", "payload": {...}}'}</code> 형식으로 즉시 납품합니다. 검토를 마친 보고서만 전송하세요.</p>
      <Example label="4. 보고서 납품" code={deliver} />
      <p>수정할 때는 <code>PUT /results/{'{resultId}'}</code>로 <code>{'{"version": 1, "payload": {...}}'}</code> 형태의 본문을 보냅니다. 직전 응답의 <code>resultId</code>와 <code>version</code>을 사용하세요.</p>
    </div>
  </details>;
}

export function ApiGuide({ bureau }: { bureau: string }) {
  // Accounts is only mounted after the browser receives a valid signed-in identity.
  const api = (typeof window === 'undefined' ? '' : window.location.origin) + '/api/v1';
  const connect = `$api = '${api}'
$scope = 'bureau=${encodeURIComponent(bureau)}'
$key = Read-Host '포털 API 키' -AsSecureString
$auth = @{ Authorization = 'Bearer ' + [Net.NetworkCredential]::new('', $key).Password }
$options = @{ MaximumRedirection = 0; ContentType = 'application/json; charset=utf-8'; ErrorAction = 'Stop' }
$list = Invoke-RestMethod @options -Headers $auth -Uri "$api/jobs?$scope&state=queued"
$list | ConvertTo-Json -Depth 6`;
  return <>
    <section className="pp-card pp-stack pp-api">
      <h2>API 연결 방법</h2>
      <dl>
        <div><dt>기본 주소</dt><dd><code>{api}</code></dd></div>
        <div><dt>필수 쿼리</dt><dd><code>bureau={bureau}</code> <small>모든 요청에 한 번만 지정</small></dd></div>
        <div><dt>인증 헤더</dt><dd><code>Authorization: Bearer &lt;API 키&gt;</code></dd></div>
        <div><dt>본문 형식</dt><dd><code>Content-Type: application/json</code> <small>UTF-8</small></dd></div>
      </dl>
      <p>PowerShell 7에서 아래 명령을 실행한 뒤 ‘포털 API 키’ 입력창에 발급받은 키를 붙여 넣으세요. 대기 목록만 조회하며 작업 상태는 바뀌지 않습니다.</p>
      <Example label="PowerShell · 연결 확인" code={connect} />
      <p>응답에 <code>items</code>가 있으면 연결된 것입니다. 빈 배열 <code>[]</code>은 대기 작업이 없다는 뜻입니다. 작업을 마치면 키가 남지 않도록 PowerShell 세션을 종료하세요.</p>
    </section>
    <section className="pp-card pp-stack pp-api">
      <div className="pp-head"><h2>자동화 키로 지원하는 API</h2><span className="pp-status">{bureau} · {endpoints.length}개</span></div>
      <p>자동화 키는 발급한 심사국의 AI 검색 전용입니다. 의뢰 등록, 보고서 열람·평가, 통계 조회, 키·사용자 관리는 포털에서 로그인 후 이용하세요.</p>
      <div className="pp-table" tabIndex={0} role="region" aria-label="지원 API 목록">
        <table>
          <thead><tr><th scope="col">기능</th><th scope="col">메서드</th><th scope="col">경로</th><th scope="col">사용 방법</th></tr></thead>
          <tbody>{endpoints.map(([method, path, name, help]) => <tr key={path}>
            <th scope="row">{name}</th><td><span data-method={method}>{method}</span></td><td><code>{path}</code></td><td>{help}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <p>착수·납품·수정 요청마다 <code>Idempotency-Key</code> 헤더에 새 UUID를 넣습니다. 응답이 끊겨 재전송할 때는 같은 키와 본문을 그대로 사용하세요.</p>
      <Workflow />
      <details>
        <summary>연결과 납품 오류 해결</summary>
        <ul>
          <li><b>400</b> 심사국, 필수 헤더, JSON 형식과 문헌 정보를 확인하세요.</li>
          <li><b>401</b> 인증 헤더의 Bearer 뒤 공백, 키 발급 심사국과 폐기 여부를 확인하세요.</li>
          <li><b>403</b> 지원 경로와 조사 권한을 확인하세요. 청구항과 공개공보는 현재 맡은 작업만 받을 수 있습니다.</li>
          <li><b>409</b> 작업 상세에서 담당 여부와 버전을 확인하세요. 같은 재전송 키로 다른 본문을 보내도 충돌합니다.</li>
          <li><b>413</b> 요청 본문을 1,750,000바이트 이하로 줄이세요.</li>
        </ul>
        <p>문의할 때는 응답의 <code>requestId</code>와 오류 메시지만 전달하세요. 키나 인증 헤더는 공유하지 마세요.</p>
      </details>
    </section>
  </>;
}
