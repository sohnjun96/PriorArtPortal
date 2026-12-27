# PC에서 조사 의뢰 받기와 결과 자동 납품

포털의 **API 키** 화면에서 AI 프론티어 또는 총괄 관리자가 담당 심사국을 선택하고 PC마다 키를 하나씩 발급합니다. PC 이름을 적어 두면 키를 구분하기 쉽습니다. 같은 키를 두 PC에서 사용하면 같은 의뢰를 받습니다. 여러 PC가 키 하나를 공유하지 않도록 하세요.

## 시작하기

1. Python 3.10 이상이 설치된 PC에서 ZIP을 풀고 `pc_sync.py`와 `client.py`를 같은 폴더에 둡니다. 추가 패키지는 필요 없습니다.
2. 그 폴더에서 PowerShell을 열고 포털의 **PC 동기화 실행** 명령을 복사해 실행합니다. 키 입력 안내가 나오면 이 PC의 키를 입력합니다. 환경변수 `PRIOR_ART_API_KEY`가 있으면 그 값을 우선 사용합니다.
3. 화면에 표시되는 `queue.json` 경로를 조사 프로그램에 지정합니다. 프로그램이 실행 중인 동안 기본 60초마다 완료 파일을 올리고, 빈자리만큼 오래된 대기 의뢰를 받습니다. 처음 실행할 때도 바로 배정됩니다.
4. `Ctrl+C`로 종료합니다. 배정은 유지됩니다. 같은 주소, 심사국, 키, 저장 위치로 다시 실행하면 이어집니다.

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

## Codex에서 선행기술조사를 예약하려면

포털 **API 키 → Codex로 선행기술조사 예약하기**에서 `portal-prior-art.zip`을 받습니다. Windows 기본 설치의 경우 ZIP 안의 `portal-prior-art` 폴더를 사용자 홈의 `.codex\skills`에 넣습니다. 설치 후 `$HOME\.codex\skills\portal-prior-art\SKILL.md`가 있어야 합니다. `CODEX_HOME`을 설정한 PC에서는 그 경로 아래의 `skills`를 사용하세요.

1. 공개공보 자동 저장을 켜고 `pc_sync.py`를 실행해 둡니다. 동기화 프로그램이 표시한 `queue.json`의 전체 경로를 확인합니다.
2. Codex를 다시 열고 진행 목록이 있는 폴더에서 아래 문구로 한 번 실행하거나 로컬 예약 작업의 지시문으로 사용합니다. 실행 주기는 PC 동기화 주기와 별개입니다. 의뢰가 있는 경우 공개 문헌 웹 검색과 로컬 PDF 판독을 사용할 수 있어야 합니다.

```text
$portal-prior-art 실행. 이 PC의 미완료 ChatGPT 의뢰를 접수순으로 조사하고 결과를 저장해 줘. 보류한 건은 이유를 알려 줘.
```

기본 폴더에 진행 목록이 하나만 있으면 자동으로 찾습니다. `--out`을 지정했거나 진행 목록이 여러 개라면 지시문에 `진행 목록은 "D:\선행기술조사\a1b2c3d4e5f6\queue.json"을 사용해.`처럼 **실제 경로**를 추가하세요. 경로를 환경변수 `PRIOR_ART_QUEUE`로 지정해도 됩니다. 실행 전에 목록만 보려면 Codex에 `$portal-prior-art 대기 현황만 확인해 줘.`라고 요청합니다.

3. 스킬은 실행을 시작할 때 목록에 있는 ChatGPT 작업만 확인합니다. 이미 결과·접수증·전송 대기 파일이 있는 건은 건너뜁니다. Claude 등 다른 모델 작업은 각 모델의 조사 프로그램이 따로 처리해야 합니다.
4. 기존 평가 사이트의 기본 표준 검색 프롬프트가 스킬에 포함됩니다. 의뢰별로 프롬프트나 키를 전달하지 않습니다. **스킬이 검증한 결과를 `chatgpt.json`으로 저장하면 다음 동기화 때 정식 납품됩니다.** 공보 판독이나 검색에 실패하면 결과를 만들지 않고 보류합니다.

이미 조사 중인 예약 작업이 있으면 다음 실행은 중복 작업을 시작하지 않습니다. 비정상 종료 시 마지막 저장 또는 시작 후 3시간 뒤 다시 시작할 수 있습니다. `.portal-prior-art` 폴더에는 실행 상태와 임시 초안만 저장합니다. API 키는 동기화 프로그램에서만 관리하세요.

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
