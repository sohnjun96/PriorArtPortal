import { useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { usePortal } from './common';

const endpoints = [
  ['GET', '/jobs', '작업 목록', 'q(출원번호·발명의 명칭), state, model, limit(1~80)으로 조회합니다. includeModels=1이면 모델 목록도 받습니다. 다음 페이지는 cursor에 nextCursor 값을 넣으세요.'],
  ['GET', '/jobs/{jobId}', '작업 상세', '모델, 청구범위 ID, 대상 청구항, 최대 문헌 수, 작업 상태'],
  ['POST', '/jobs/{jobId}/claim', '작업 착수', '대기 작업을 맡고 응답의 jobId와 leaseId를 저장하세요.'],
  ['GET', '/jobs/{jobId}/claims', '청구범위 조회', '의뢰자가 선택한 버전의 청구항, 검색 기준일, 요청 사항(JSON)'],
  ['GET', '/jobs/{jobId}/publication', '공개공보 받기', '담당 작업의 공개공보 원문(PDF)'],
  ['POST', '/jobs/{jobId}/release', '작업 반납', 'leaseId를 보내면 작업이 대기 상태로 돌아갑니다.'],
  ['POST', '/jobs/{jobId}/failure', '실패 기록', 'leaseId와 실패 사유 reason(최대 500자)을 보내세요. 관리자가 재배정할 수 있습니다.'],
  ['POST', '/jobs/{jobId}/results', '검색 결과 납품', 'leaseId와 payload를 보내고 응답의 resultId와 version을 저장하세요.'],
  ['PUT', '/results/{resultId}', '수정 납품', '본인이 납품한 결과만 평가 전에 수정할 수 있습니다. 현재 version과 전체 payload를 보내세요.'],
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
$job | Select-Object model, prompt, versionLabel, claimSetId, maxCitations`;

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
        <li>모델과 프롬프트 버전은 작업의 <code>prompt</code>에서 가져옵니다. <code>searchedAt</code>을 생략하면 최초 납품 시각을 사용합니다.</li>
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

export function ApiGuide({ bureau }: { bureau: string }) {
  const [reference, setReference] = useState(false);
  // Accounts is only mounted after the browser receives a valid signed-in identity.
  const api = (typeof window === 'undefined' ? '' : window.location.origin) + '/api/v1';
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
    </div> : <div className="pp-stack" key="reference">
      <h2 className="ui-sr-only">지원 API</h2>
      <p>발급한 심사국의 AI 검색 전용입니다. 의뢰, 보고서 열람·평가, 통계, 키·사용자 관리는 포털에서 이용하세요.</p>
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
