# PC에서 선행기술조사 시작하기

포털 **API 키 → 사용 방법**에서 받은 ZIP 하나로 Python 동기화와 Codex·Claude 조사를 준비할 수 있습니다. Python이 의뢰와 공보를 내려받고 결과를 납품합니다. 각 AI는 자신이 맡은 의뢰를 조사하고 결과를 PC에 저장합니다.

## 1. PC용 키와 프로그램 준비하기

- AI 프론티어 또는 총괄 관리자가 담당 심사국의 **API 키 발급**을 누릅니다. 발급할 때만 키를 볼 수 있으니 안전하게 보관하세요. PC마다 키를 하나씩 사용하세요. 같은 키를 쓰면 같은 의뢰를 받습니다.
- Python 3.10 이상이 설치된 PC에 ZIP을 풉니다. 추가 패키지는 필요 없습니다. `pc_sync.py`와 `client.py`는 같은 폴더에 두세요.
- ZIP의 [공통 조사 지침](portal-prior-art/SKILL.md)은 두 앱에서 함께 사용합니다. `examples` 폴더에는 결과 JSON 예시가 있습니다.

## 2. Python 동기화 시작하기

1. 포털의 **의뢰 저장 폴더**에 원하는 위치를 입력합니다. 예를 들어 `D:\선행기술조사`를 넣으면 실행 명령에 `--out 'D:\선행기술조사'`가 붙습니다. 비워 두면 사용자 홈의 `PriorArtPortal`을 사용합니다. 이 폴더 안에 주소·심사국·키에 따라 하위 폴더가 생깁니다.
2. **공개공보 PDF도 출원번호 폴더에 자동 저장**을 켠 상태로 **PC 동기화 실행** 명령을 복사합니다. ZIP을 푼 폴더에서 PowerShell을 열고 명령을 실행하세요.
3. **포털 자동화 API 키** 입력 안내가 나오면 이 PC의 키를 붙여 넣으세요. 환경변수 `PRIOR_ART_API_KEY`가 있으면 그 값을 우선 사용합니다. 키를 AI나 예약 문구에 넣지 마세요.
4. PowerShell에 표시되는 **진행 목록** 줄을 복사해 두세요. 첫 실행부터 대기 의뢰를 접수순으로 최대 5건까지 받습니다. 창을 켜 두면 기본 60초마다 결과를 올리고 빈자리를 채웁니다.

## 3. 공통 조사 지침 설치하기

ZIP의 `portal-prior-art` 폴더를 아래 위치로 통째로 복사하세요. 두 앱을 사용하면 각각 설치합니다. Windows 탐색기 주소창에 아래 경로를 입력할 수 있습니다. `skills` 폴더가 없으면 먼저 만드세요.

| 앱 | 폴더를 복사할 위치 | 조사 목록 |
| --- | --- | --- |
| ChatGPT · Codex | `%USERPROFILE%\.codex\skills` | `research.chatgpt` |
| Claude Code | `%USERPROFILE%\.claude\skills` | `research.claude` |

설치 후 `skills\portal-prior-art\SKILL.md`가 있어야 합니다. 스킬을 설치하지 않으려면 포털의 **스킬 설치 없이 공통 지침 복사하기**를 열어 예약 작업에 지침을 직접 붙여 넣으세요.

## 4. 각 앱에서 조사 예약하기

1. 포털의 **진행 목록 경로**에 PowerShell에서 복사한 줄을 붙여 넣습니다. `진행 목록`이라는 글자를 포함해도 됩니다. 두 실행 문구에 같은 `queue.json` 경로가 반영됩니다.
2. 각 앱에서 진행 목록이 있는 폴더를 열고 웹 검색과 로컬 파일 읽기·쓰기를 허용합니다. 포털에서 해당 앱의 문구를 복사해 로컬 예약 작업에 붙여 넣으세요.
3. 원하는 주기를 설정하세요. 예를 들어 Python은 60초마다 동기화하고 두 AI는 각각 30분마다 조사하도록 설정할 수 있습니다. Python을 실행해도 AI 예약이 자동으로 등록되지는 않습니다.

경로를 생략하면 현재 작업 폴더의 `queue.json`을 먼저 찾고, 그다음 사용자 홈의 `PriorArtPortal` 바로 아래 PC별 폴더를 확인합니다. 목록이 여러 개라면 전체 경로를 명시하세요. 아래 문구를 쓸 때는 예시 경로를 실제 경로로 바꾸세요.

**ChatGPT · Codex**

```text
$portal-prior-art 실행. 진행 목록은 "D:\선행기술조사\a1b2c3d4e5f6\queue.json"을 사용해. ChatGPT 담당 의뢰를 접수순으로 조사하고 지정된 결과 파일에 저장해 줘. 보류한 건은 이유를 알려 줘.
```

**Claude Code**

```text
/portal-prior-art 진행 목록은 "D:\선행기술조사\a1b2c3d4e5f6\queue.json"을 사용해. Claude 담당 의뢰를 접수순으로 조사하고 지정된 결과 파일에 저장해 줘. 보류한 건은 이유를 알려 줘.
```

## 5. 조사 진행과 납품 확인하기

출원번호 폴더에 모델별로 조사 중에는 `.tmp`, 완료하면 `.json`, 포털이 접수하면 `.receipt.json`이 생깁니다. 3시간 이상 갱신되지 않은 미완료 작업의 임시 파일은 동기화할 때 정리합니다. 다음 예약에서 해당 모델이 다시 조사할 수 있습니다.

`Ctrl+C`로 동기화를 종료해도 배정은 유지됩니다. 같은 주소, 심사국, 키, 저장 위치로 다시 실행하면 이어집니다.

## 동기화 실행 옵션

로컬 개발 서버의 샘플 업무 공간에서 한 번만 실행하는 예입니다.

```powershell
python -X utf8 .\pc_sync.py --url 'http://localhost:8790' --bureau '샘플' --once
```

| 옵션 | 동작 |
| --- | --- |
| `--url`, `--bureau` | 포털 기본 주소와 담당 심사국. 생략하면 `PRIOR_ART_URL`, `PRIOR_ART_BUREAU`를 사용합니다. |
| `--interval 60` | 동기화가 끝나면 지정한 초만큼 기다립니다. 최소 10초입니다. |
| `--limit 5` | PC가 맡을 의뢰 수를 0~5 사이로 정합니다. 줄여도 이미 맡은 의뢰를 반납하지 않습니다. |
| `--limit 0` | 완료 파일과 기존 배정만 동기화합니다. 키 교체 전에 기존 의뢰를 마칠 때 사용하세요. |
| `--no-pdf` | 공개공보 링크를 받고 자동 다운로드를 생략합니다. 이미 저장된 PDF는 유지합니다. |
| `--check-reports` | AI 조사 지침을 사용할 때 문헌별 근거, 공개일, 관련 청구항과 종합 보고서도 검사합니다. |
| `--once` | 한 번 실행 후 종료합니다. 오류가 있으면 종료 코드가 0이 아닙니다. |
| `--out 경로` | 기본값은 사용자 홈의 `PriorArtPortal`입니다. 주소·심사국·키마다 하위 폴더를 구분합니다. |

## 조사 프로그램과 파일 연결

동기화 도구가 포털과 파일을 주고받습니다. AI 조사 실행과 결과 작성은 각 PC의 조사 프로그램에서 담당합니다. 별도 프로그램에 포털 키를 전달할 필요가 없습니다.

- **진행 목록**인 `queue.json`의 `items`를 접수순으로 읽습니다. 최대 5건입니다. 완료된 폴더도 남으므로 진행 목록에 있는 의뢰만 처리합니다.
- 각 항목의 `inputFile`은 진행 목록 폴더를 기준으로 한 상대 경로입니다. 출원번호 폴더의 `input.json`에는 출원번호 `applicationNumber`, 청구범위 버전 `versionLabel`, 청구항 전체 `claims`(각 항의 `number`, `text`), 검색 기준일 `searchReferenceDate`, 요청 사항 `searchNotes`, 모델별 최대 문헌 수 `maxDocuments`, 모델 목록 `models`가 있습니다. 프롬프트는 내려받거나 업로드하지 않습니다.
- `models` 중 `assigned`가 참인 모델만 조사합니다. 모델명은 `name`이고 결과 파일명은 `resultFile`입니다. 작업을 구분할 때는 `assignmentId`와 `jobId`를 함께 사용합니다.
- 모델별로 검토가 끝난 결과를 **해당 입력 파일과 같은 폴더**에 저장합니다. 작성 중에는 `chatgpt.tmp`처럼 임시 이름을 쓰고, 완료 후 `chatgpt.json`으로 변경하세요. 다음 동기화 때 완성된 모델부터 바로 납품합니다.

예를 들어 한 의뢰에 ChatGPT와 Claude가 배정되면 다음과 같이 파일이 생깁니다.

```text
queue.json
10-2024-0000001/
  input.json             ← 동기화 도구가 받은 의뢰
  publication.pdf        ← 같은 의뢰의 모든 모델이 함께 쓰는 공개공보
  chatgpt.json           ← 조사 프로그램이 작성한 결과
  chatgpt.receipt.json   ← 포털 접수 후 자동 생성
  claude.json
  claude.receipt.json
outbox/
```

- 결과 파일명은 모델명의 영문을 소문자로 바꾸고 `.json`을 붙입니다. `input`, Windows 예약 이름, 접수증 이름과 충돌하는 모델에는 앞에 `_`를 붙입니다. 조사 프로그램에서는 `resultFile` 값을 그대로 사용하세요.
- 같은 출원번호가 다른 의뢰로 다시 배정되면 기존 파일과 섞이지 않도록 `repeat/<새 배정 ID>/<출원번호>/`에 받습니다. 작업 위치는 항상 `queue.json`의 `inputFile`을 따르세요.
- 이전 버전에서 업그레이드하면 진행 중인 의뢰를 출원번호 폴더에 다시 받습니다. 기존 배정 ID 폴더는 보존합니다. 옛 폴더에 아직 보내지 않은 결과가 있으면 배정 ID와 모델을 확인하고 새 폴더에 해당 모델명으로 저장하세요. 이미 전송 대기 중인 `outbox` 파일은 자동으로 재시도합니다.

### 조사할 파일과 결과 위치

`queue.json`의 `items`는 PC가 맡은 전체 의뢰입니다. Python이 그중 공보가 준비되고 아직 완료하지 않은 작업을 골라 `research`에 모델별로 정리합니다. 결과 파일·접수증·전송 대기 파일이 있으면 해당 모델의 목록에서 제외합니다. 모든 경로는 `queue.json` 기준입니다. 다음은 `research` 부분의 예시입니다.

```json
{
  "research": {
    "chatgpt": [
      {
        "inputFile": "10-2024-0000001/input.json",
        "publicationFile": "10-2024-0000001/publication.pdf",
        "resultFile": "10-2024-0000001/chatgpt.json"
      }
    ],
    "claude": [
      {
        "inputFile": "10-2024-0000001/input.json",
        "publicationFile": "10-2024-0000001/publication.pdf",
        "resultFile": "10-2024-0000001/claude.json"
      }
    ]
  }
}
```

두 AI는 같은 공보와 보정 청구항을 독립적으로 조사하고 각자 지정된 결과만 작성합니다. `chatgpt.tmp`와 `claude.tmp`는 작업 중인 파일입니다. 긴 조사는 한 시간에 한 번 이상 해당 파일의 수정 시각을 갱신합니다.

조사가 중단되어 **마지막 수정 후 3시간 이상** 지난 임시 파일은 Python이 다음 동기화 때 자동으로 삭제합니다. 현재 배정된 미완료 모델의 파일만 정리하며, 다음 AI 예약 실행에서 해당 건을 다시 조사할 수 있습니다. 동기화 프로그램이 꺼져 있었다면 다시 실행할 때도 같은 기준을 적용합니다.

**완성된 JSON은 다음 동기화 때 해당 모델의 정식 결과로 납품됩니다.** 납품 오류가 나면 실행 창의 안내에 따라 해당 결과 파일을 확인하세요.

`--check-reports`를 사용하면 표준 조사 지침에 맞춰 문헌 5건 이내, 검색 기준일 이전 공개일, 제목·원문 링크·관련 청구항·문헌별 보고서(1,000자 이내)와 종합 보고서를 추가로 검사합니다. 빈 배열에도 조사 종료 사유가 담긴 종합 보고서가 필요합니다. 아래의 간단한 수동 납품 예시는 기본 검사 기준입니다.

## 공개공보 PDF 받기

기본 설정에서는 포털 서버가 사이트의 KIPRIS 키로 공개공보를 가져오고, 동기화 도구가 의뢰별로 한 번씩 `input.json` 옆에 `publication.pdf`를 저장합니다. **공개 이후 보정된 청구항은 `input.json`의 `claims`를 기준으로 조사하세요.** PDF는 조사에 참고하는 원문이며 결과와 함께 올리지 않습니다.

- `queue.json`의 각 항목과 `input.json`에 `publicationUrl`과 `publicationFile`이 있습니다. `publicationFile`은 `input.json`과 같은 폴더에 있는 파일 이름입니다. 아직 받지 못했으면 `null`입니다.
- 포털에서 **공개공보 PDF도 출원번호 폴더에 자동 저장**을 해제하고 실행 명령을 복사하면 `--no-pdf`가 붙습니다. 나중에 이 옵션을 빼고 실행하면 이미 배정된 의뢰의 누락된 PDF도 받습니다.
- `publicationUrl`에는 키가 없습니다. 같은 PC의 포털 키를 인증 헤더에 넣어야 합니다. 이 키로 맡은 모델이 하나라도 조사 중일 때만 받을 수 있습니다. 마지막 모델 납품, 배정 회수, 키 폐기 후에는 다시 받을 수 없습니다. PC에 저장된 파일은 남습니다.
- 공보를 받지 못해도 의뢰와 청구항은 저장하고 결과를 납품할 수 있습니다. 연속 실행 중에는 1분부터 최대 15분까지 대기 시간을 늘리며 동기화할 때 재시도합니다. 한 번에 최대 32 MiB까지 받습니다. `pdfs`는 이번에 새로 저장한 공보 수입니다.

링크만 받아 둔 경우, 아래 Python 예시로 진행 목록 첫 의뢰의 공보를 별도로 받을 수 있습니다. ZIP을 푼 폴더에서 실행하며, 동기화에 사용한 포털 주소·심사국·PC 키를 각각 환경변수에 설정합니다. 저장 위치를 바꿨다면 `Path.home() / "PriorArtPortal"`도 같은 `--out` 경로로 바꾸세요.

```python
import os
from pathlib import Path
from client import Client, read, write
from pc_sync import Queue, assignment_id

pc = Client(os.environ["PRIOR_ART_URL"], os.environ["PRIOR_ART_BUREAU"],
            os.environ["PRIOR_ART_API_KEY"], Path.home() / "PriorArtPortal", version="v2")
items = read(pc.output / "queue.json")["items"]
if items:
    item = items[0]
    path = f"/assignments/{assignment_id(item['assignmentId'])}/publication"
    if item["publicationUrl"] != pc.api_url(path):
        raise ValueError("포털 주소와 배정 정보를 확인하세요.")
    target = Queue(pc).folder(item) / "publication.pdf"
    if not target.exists():
        write(target, pc.api(path, pdf=True, retry=False))
    print(target)
```

동기화 도구가 다음 주기에 파일을 확인하고 `publicationFile`을 갱신합니다. 조사 프로그램이 파일만 읽는다면 기본 자동 저장을 사용하고 포털 키는 동기화 도구에서만 관리하세요.

## 업로드용 JSON 예시

ZIP의 `examples` 폴더에는 아래 세 파일이 있습니다. 파일 이름을 그대로 두면 자동으로 전송되지 않습니다.

| 파일 | 용도 |
| --- | --- |
| [upload.json](examples/upload.json) | 특허와 비특허 문헌, 관련 청구항, 문헌별 보고서, 종합 보고서를 함께 납품하는 예시 |
| [upload-minimal.json](examples/upload-minimal.json) | 특허 문헌 한 건만 납품하는 최소 형식 |
| [upload-empty.json](examples/upload-empty.json) | 조사를 마쳤으나 관련 문헌을 찾지 못한 경우. **빈 배열도 정식 납품입니다.** |

모델 하나당 아래와 같은 UTF-8 JSON 파일 하나를 작성합니다. 문헌 순서가 추천 순위입니다. 예시의 문헌과 보고서는 형식 설명용이므로 실제 조사 결과로 바꾸세요. 출원번호, 모델명, 작업 ID는 배정 정보로 확인하므로 JSON 본문에 넣지 않습니다.

```json
{
  "documents": [
    {
      "kind": "patent",
      "number": "KR20100001234A",
      "relatedClaims": [1],
      "reportMarkdown": "청구항 1의 조도 센서와 조명 출력 제어부에 대응합니다."
    },
    {
      "kind": "non-patent",
      "title": "재실 감지 센서를 이용한 실내 조명 제어",
      "authors": "가상 조명 연구팀",
      "publication": "조명 기술 연구",
      "publicationDate": "2020-03",
      "pages": "15-22",
      "relatedClaims": [1],
      "reportMarkdown": "재실 여부에 따라 조명을 제어하는 방법을 설명합니다."
    }
  ],
  "overallReportMd": "## 청구항 1 검토\n\n두 센서의 신호를 함께 사용하는지 확인해야 합니다."
}
```

- `documents` 배열은 필수입니다. `input.json`의 `maxDocuments`건까지 넣을 수 있습니다. 특허는 `number`, 비특허는 `title`을 기재합니다.
- `relatedClaims`에는 입력 청구범위에 있는 항 번호만 넣습니다. 관련 청구항과 원문 링크 `url`, 문헌별 보고서 `reportMarkdown`, 종합 보고서 `overallReportMd`는 선택 사항입니다.
- 문헌별 보고서는 최대 30,000자, 종합 보고서는 최대 120,000자, 요청은 UTF-8 기준 최대 1,750,000바이트입니다.
- 납품 성공 시 같은 폴더에 해당 모델의 `.receipt.json`이 생깁니다. 나머지 모델까지 납품되면 그 의뢰가 진행 목록에서 빠지고 다음 대기 의뢰가 들어옵니다. 완료 파일과 접수증은 PC에 남습니다.

## 중단과 복구

- 연결이 끊기면 `outbox`에 보관한 같은 내용으로 재시도합니다. 접수증을 받기 전에는 해당 결과나 전송 대기 파일을 바꾸지 마세요.
- 형식 오류로 거절된 결과는 해당 모델의 결과 파일을 수정하세요. 다른 모델의 납품은 계속됩니다. 이미 납품된 결과는 포털에서 수정하세요.
- 포털에서 담당자가 반납하거나 관리자가 회수한 작업은 이전 폴더의 결과로 납품할 수 없습니다. PC를 사용하지 못하면 관리자가 미완료 작업을 회수합니다. 프로그램 종료와 키 폐기만으로는 다른 PC에 재배정되지 않습니다.
- `401` 또는 `403`이면 프로그램이 멈춥니다. 키, 담당 심사국, 발급 권한을 확인하세요. 진행 목록, 결과, 보고서는 업무용 PC의 접근이 제한된 폴더에 보관하세요.

## 직접 연동할 때

모든 요청에 `Authorization: Bearer <PC용 포털 API 키>` 헤더를 넣습니다. JSON을 전송하는 `POST` 요청에는 `Content-Type: application/json`도 지정합니다. 아래는 로컬 샘플용 경로입니다. 심사국은 URL 인코딩합니다.

| 경로 | 본문과 응답 |
| --- | --- |
| `POST /api/v2/assignments/sync?bureau=샘플` | `{"limit":5,"knownAssignmentIds":[]}`로 배정과 조회를 함께 요청합니다. 응답 `items`의 각 항목에 `assignmentId`, `requestId`, `requestedAt`, `applicationNumber`, `publicationUrl`, `models`, `input`이 있습니다. 로컬에 저장된 배정 ID를 알려 주면 그 항목의 `input`만 생략합니다. |
| `GET /api/v2/assignments/{assignmentId}/publication?bureau=샘플` | `publicationUrl`에 해당합니다. 본문 없이 요청하고 HTTP 200 응답의 `application/pdf` 데이터를 저장합니다. 샘플에서는 연습용 PDF를 받습니다. |
| `POST /api/v2/assignments/{assignmentId}/jobs/{jobId}/deliveries?bureau=샘플` | 위 결과 JSON을 전송합니다. 납품마다 고유한 `Idempotency-Key` 헤더를 넣고 재시도 시 같은 키와 본문을 보냅니다. HTTP 201 응답의 `deliveryId`, `version`, `deliveredAt`을 보관합니다. |
