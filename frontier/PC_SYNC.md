# PC에서 선행기술조사 시작하기

Windows에서 `start.cmd`를 더블클릭하고, ChatGPT 또는 Claude에 **`work` 폴더만** 연결합니다. Python이 의뢰 수신과 결과 납품을 맡습니다. 두 앱은 조사 지침을 폴더에서 읽으므로 스킬을 따로 설치할 필요가 없습니다.

## 1. 내 PC용 ZIP 받기

- 포털 **API 키 → 사용 방법 → 새 API 키 발급 및 ZIP 받기**를 누르세요. 현재 업무 공간의 주소, 심사국, 발급된 키가 `pc-settings.json`에 자동으로 들어갑니다.
- 발급한 키는 버튼 바로 아래에 표시됩니다. 필요하면 **키 복사**를 누르세요. ZIP을 저장하지 못했다면 **같은 키로 ZIP 다시 받기**를 누르세요. **확인 후 닫기**를 누르면 포털에서 키 원문을 다시 볼 수 없습니다. PC마다 별도 키를 사용하세요.
- **ZIP과 `pc-settings.json`에 키가 평문으로 저장됩니다.** 본인만 접근할 수 있는 위치에 두세요. ZIP이나 설정 파일을 다른 사람과 공유하거나 AI에 첨부하지 마세요.

## 2. 압축을 풀고 start.cmd 실행하기

1. Python 3.10 이상이 설치된 PC에서 ZIP 전체를 새 폴더에 풉니다. 별도 Python 패키지는 필요 없습니다.
2. `start.cmd`를 더블클릭하고 실행 창을 켜 두세요. 첫 실행부터 의뢰를 접수순으로 최대 5건까지 받습니다. 60초마다 완료된 결과를 먼저 올리고 빈자리만큼 새 의뢰를 받습니다.
3. 실행 창에 표시된 `work` 폴더에 [조사 지침](work/RESEARCH.md)과 `queue.json`이 모두 있으면 예약할 준비가 됐습니다. 대기 의뢰가 없어도 첫 동기화가 끝나면 목록 파일이 생깁니다.

```text
start.cmd           ← 더블클릭해서 실행
pc-settings.json    ← 개인 설정과 키
pc_sync.py
client.py
PC_SYNC.md
examples/
work/               ← 앱에서 선택할 폴더
  RESEARCH.md       ← 공통 조사 지침
  queue.json        ← 첫 동기화 후 생성
  10-2024-0000001/  ← 의뢰를 받으면 생성
```

## 3. ChatGPT 또는 Claude에서 조사 예약하기

사용하는 앱의 데스크톱 버전에서 웹 검색과 `work` 폴더의 읽기·쓰기를 허용하세요. **두 앱을 쓰면 같은 `work` 폴더에 각각 예약합니다.** 예약 시각에 PC가 깨어 있고 앱이 실행 중이어야 합니다. 메뉴 이름은 버전이나 조직 설정에 따라 달라질 수 있습니다.

**앱마다 예약 하나면 됩니다.** 의뢰가 여러 건이면 각 앱의 예약 대화가 접수순으로 의뢰마다 새 서브 에이전트를 하나씩 배정합니다. 각 에이전트는 한 건만 조사하고 그 건의 결과 파일을 저장합니다. 동시에 실행할 수 있는 수만큼 병렬로 조사하므로 완료 순서는 다를 수 있습니다. 예약 대화에는 건별 저장 경로와 문헌 수 또는 보류 사유가 표시됩니다.

- 예를 들어 두 모델에 같은 3건이 배정되면 [Codex](https://developers.openai.com/codex/subagents/)와 [Claude Code](https://code.claude.com/docs/en/sub-agents)가 각각 3개의 서브 에이전트에 조사를 맡깁니다. 각 의뢰 폴더에 `chatgpt.json`과 `claude.json`이 따로 생깁니다.
- 서브 에이전트를 사용할 수 없는 환경에서는 새 대화마다 첫 한 건만 조사하고 나머지는 다음 실행에 맡깁니다.
- **기존 예약을 업데이트하려면** 진행 중인 조사가 끝난 뒤 포털 **API 키 → 사용 방법 → 3단계**에서 **RESEARCH.md 받기**로 기존 `work/RESEARCH.md`를 교체하세요. 두 앱에서 사용하는 예약 문구도 아래 내용으로 바꾸세요. 키를 다시 발급할 필요는 없습니다.

### ChatGPT · Codex

1. ChatGPT 데스크톱 앱에서 Codex를 열고 [Ctrl+O로 폴더 열기](https://learn.chatgpt.com/docs/reference/commands?shortcut-platform=windows&surface=app)를 실행하세요. 압축을 푼 위치에서 `work` 폴더를 선택하세요.
2. 사이드바의 **예약(Scheduled)** 에서 매번 새 대화로 실행되는 독립 작업을 만들고 프로젝트로 `work`를 선택하세요. 실행 위치를 묻는 경우 로컬을 선택합니다.
3. 아래 문구를 붙여 넣고 반복 주기를 매시간 등 원하는 간격으로 설정한 뒤 저장하세요. [ChatGPT 예약 도움말](https://developers.openai.com/codex/app/automations/)

```text
현재 작업 폴더의 RESEARCH.md를 읽고 queue.json의 research.chatgpt만 확인해 줘. 두 파일 중 하나라도 없거나 목록이 비면 종료해. 조사할 건이 여러 건이면 접수순으로 의뢰마다 새 서브 에이전트를 하나씩 만들어 독립적으로 병렬 조사해. 각자 한 건만 맡아 지정된 resultFile에 저장하고, 모두 끝나면 건별 상태를 요약해 줘. 이 폴더 밖의 로컬 파일은 열지 마.
```

### Claude · Code

1. Claude 데스크톱 앱의 **Code → Scheduled → New task**를 열고 수동 설정 메뉴가 보이면 선택하세요.
2. **Advanced settings → General**에서 **Only on this computer**를 켜세요. **Local folder**에 `work`를 지정합니다. Local과 Cloud 중 선택하는 화면이 나오면 Local을 선택하세요.
3. 아래 문구를 붙여 넣고 **Trigger**에서 반복 주기를 정한 뒤 **Create**를 누르세요. [Claude Code 예약 도움말](https://code.claude.com/docs/en/desktop-scheduled-tasks)

```text
현재 작업 폴더의 RESEARCH.md를 읽고 queue.json의 research.claude만 확인해 줘. 두 파일 중 하나라도 없거나 목록이 비면 종료해. 조사할 건이 여러 건이면 접수순으로 의뢰마다 새 general-purpose 서브 에이전트를 하나씩 만들어 독립적으로 병렬 조사해. 각자 한 건만 맡아 지정된 resultFile에 저장하고, 모두 끝나면 건별 상태를 요약해 줘. 이 폴더 밖의 로컬 파일은 열지 마.
```

**Cowork를 사용한다면** **Scheduled → New task → Set up manually**에서 위 Claude 문구와 주기를 입력하세요. 폴더로 `work`를 선택하고 **Require this computer**가 켜졌는지 확인한 뒤 저장하세요. 로컬 폴더를 선택할 수 없다면 Code 탭을 사용하세요. [Cowork 예약 도움말](https://support.claude.com/en/articles/13854387-schedule-recurring-tasks-in-claude-cowork)

## 4. 조사 진행과 납품 확인하기

- 먼저 예약 작업을 한 번 실행해 보세요. `work` 아래 출원번호 폴더에 조사 중에는 모델별 `.tmp`, 조사 완료 후에는 `.json`, 포털이 접수하면 `.receipt.json`이 생깁니다.
- **모든 담당 모델의 납품이 끝나면** 출원번호 폴더가 통째로 `work/완료된 건/10-2024-0000001/`처럼 이동합니다. 일부만 접수됐거나 전송 대기 중인 건은 원래 위치에 남습니다. 같은 출원번호의 완료 폴더가 이미 있으면 `work/완료된 건/repeat/<배정 ID>/<출원번호>/`에 따로 보관합니다.
- 기존 PC에서는 **API 키 → 사용 방법 → 4단계**에서 **pc_sync.py 업데이트 받기 (ZIP)** 를 누르세요. 동기화를 멈추고 ZIP의 `pc_sync.py`만 교체한 뒤 `start.cmd`를 다시 실행하면 이전에 납품한 폴더도 정리합니다. API 키와 예약은 그대로 사용합니다.
- `Ctrl+C`로 동기화를 멈출 수 있습니다. 다음에는 같은 폴더에서 `start.cmd`를 다시 실행하세요. 기존 배정과 파일이 유지됩니다.
- 다른 키를 사용하려면 ZIP을 새 폴더에 풀고 앱에서 새 `work`를 지정하세요. 기존 작업이 남은 폴더에 다른 PC 설정을 덮어쓰지 마세요.

## 직접 실행할 때 사용하는 옵션

`start.cmd`는 `pc_sync.py --pc`를 실행합니다. 이 모드에서는 프로그램 옆의 `pc-settings.json`과 `work`를 사용합니다. 아래의 주소·심사국·저장 위치 옵션과 환경변수는 `--pc` 없이 직접 실행할 때만 적용됩니다. 이때 키는 실행 중 입력하거나 환경변수 `PRIOR_ART_API_KEY`에 설정합니다.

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

- **진행 목록**인 `queue.json`의 `items`를 접수순으로 읽습니다. 최대 5건입니다. 폴더가 남아 있어도 진행 목록에 있는 의뢰만 처리합니다.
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
- 같은 출원번호의 작업 폴더가 남아 있는 상태에서 다른 의뢰가 배정되면 `repeat/<새 배정 ID>/<출원번호>/`에 받습니다. 작업 위치는 항상 `queue.json`의 `inputFile`을 따르세요.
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

각 문헌의 `reportMarkdown`은 관련 청구항과 핵심 한정을 한 줄로 요약한 뒤 구성대비표를 넣습니다. 구성마다 선행문헌의 대응 내용, 확인 여부, 근거 위치를 한 행에 적습니다. 관련 항 번호는 `relatedClaims`와 일치해야 합니다. `overallReportMd`는 주인용 선정 이유와 보완점, 미확인 사항 및 검색 종료 근거를 3문장, 300자 이내로 정리합니다.

조사가 중단되어 **마지막 수정 후 3시간 이상** 지난 임시 파일은 Python이 다음 동기화 때 자동으로 삭제합니다. 현재 배정된 미완료 모델의 파일만 정리하며, 다음 AI 예약 실행에서 해당 건을 다시 조사할 수 있습니다. 동기화 프로그램이 꺼져 있었다면 다시 실행할 때도 같은 기준을 적용합니다.

**완성된 JSON은 다음 동기화 때 해당 모델의 정식 결과로 납품됩니다.** 납품 오류가 나면 실행 창의 안내에 따라 해당 결과 파일을 확인하세요.

`--check-reports`를 사용하면 표준 조사 지침에 맞춰 문헌 5건 이내, 검색 기준일 이전 공개일, 제목·원문 링크·관련 청구항·문헌별 보고서(1,000자 이내)와 종합 보고서를 추가로 검사합니다. 빈 배열에도 조사 종료 사유가 담긴 종합 보고서가 필요합니다. 아래의 간단한 수동 납품 예시는 기본 검사 기준입니다.

## 공개공보 PDF 받기

기본 설정에서는 포털 서버가 사이트의 KIPRIS 키로 공개공보를 가져오고, 동기화 도구가 의뢰별로 한 번씩 `input.json` 옆에 `publication.pdf`를 저장합니다. **공개 이후 보정된 청구항은 `input.json`의 `claims`를 기준으로 조사하세요.** PDF는 조사에 참고하는 원문이며 결과와 함께 올리지 않습니다.

- `queue.json`의 각 항목과 `input.json`에 `publicationUrl`과 `publicationFile`이 있습니다. `publicationFile`은 `input.json`과 같은 폴더에 있는 파일 이름입니다. 아직 받지 못했으면 `null`입니다.
- 직접 실행할 때 `--no-pdf`를 붙이면 공보 링크만 받습니다. 이 옵션을 빼고 다시 실행하면 이미 배정된 의뢰의 누락된 PDF도 받습니다.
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
      "title": "조도 센서를 이용한 조명 제어 장치",
      "publicationDate": "2010-02-01",
      "url": "https://example.com/patent",
      "relatedClaims": [1],
      "reportMarkdown": "**관련 청구항** 제1항(조도 측정과 밝기 제어)\n\n| 청구항 구성 | 선행문헌 대응 내용 | 판단 | 근거 위치 |\n| --- | --- | --- | --- |\n| 1-A 조도 측정 | 센서로 주변 밝기를 측정 | 확인 | 문단 [0012] |\n| 1-B 재실 감지 | 재실 감지에 관한 기재를 찾지 못함 | 미확인 | — |\n| 1-C 재실 시 조도에 따라 출력 조절 | 조도에 따라 조절하나 재실 조건은 기재 없음 | 일부 확인 | 문단 [0016], 도 2 |\n\n조도에 따른 제어는 일치하나 재실 여부와 연동하는 조건은 확인되지 않았다."
    },
    {
      "kind": "non-patent",
      "title": "재실 감지 센서를 이용한 실내 조명 제어",
      "authors": "가상 조명 연구팀",
      "publication": "조명 기술 연구",
      "publicationDate": "2020-03",
      "pages": "15-22",
      "relatedClaims": [1],
      "reportMarkdown": "**관련 청구항** 제1항(재실 조건)\n\n| 청구항 구성 | 선행문헌 대응 내용 | 판단 | 근거 위치 |\n| --- | --- | --- | --- |\n| 1-A 조도 측정 | 주변 밝기 측정에 관한 기재를 찾지 못함 | 미확인 | — |\n| 1-B 재실 감지 | 인체 감지 센서로 재실을 판별 | 확인 | 17쪽, 그림 2 |\n| 1-C 재실 시 조도에 따라 출력 조절 | 재실 감지 시 점등하나 조도에 따른 조절은 없음 | 일부 확인 | 18쪽, 그림 3 |\n\n재실 조건은 보완하지만 두 신호를 함께 쓰는 제어는 확인되지 않았다.",
      "url": "https://example.com/paper"
    }
  ],
  "overallReportMd": "D1이 조도 측정과 출력 제어를 함께 보여 주어 가장 가깝다. D2는 재실 조건을 보완한다. 인용문헌과 제어 방식별 검색에서도 두 조건을 함께 쓰는 더 가까운 문헌은 찾지 못했다."
}
```

- `documents` 배열은 필수입니다. `input.json`의 `maxDocuments`건까지 넣을 수 있습니다. 특허는 `number`, 비특허는 `title`을 기재합니다.
- `relatedClaims`에는 입력 청구범위에 있는 항 번호만 넣습니다. 관련 청구항과 원문 링크 `url`, 문헌별 보고서 `reportMarkdown`, 종합 보고서 `overallReportMd`는 선택 사항입니다.
- 문헌별 보고서는 최대 30,000자, 종합 보고서는 최대 120,000자, 요청은 UTF-8 기준 최대 1,750,000바이트입니다.
- 납품 성공 시 같은 폴더에 해당 모델의 `.receipt.json`이 생깁니다. 마지막 모델까지 납품되면 그 의뢰가 진행 목록에서 빠지고 다음 대기 의뢰가 들어옵니다. Python은 배정과 접수증을 대조해 완료한 폴더를 `완료된 건`으로 옮깁니다. 이동이 실패하면 다음 동기화 때 다시 시도합니다. 실행 창의 `archived`는 이번에 옮긴 폴더 수입니다.

## 중단과 복구

- 연결이 끊기면 `outbox`에 보관한 같은 내용으로 재시도합니다. 접수증을 받기 전에는 해당 결과나 전송 대기 파일을 바꾸지 마세요.
- 형식 오류로 거절된 결과는 해당 모델의 결과 파일을 수정하세요. 다른 모델의 납품은 계속됩니다. 이미 납품된 결과는 포털에서 수정하세요.
- 포털에서 담당자가 반납하거나 관리자가 회수한 작업은 이전 폴더의 결과로 납품할 수 없습니다. PC를 사용하지 못하면 관리자가 미완료 작업을 회수합니다. 프로그램 종료와 키 폐기만으로는 다른 PC에 재배정되지 않습니다.
- `401` 또는 `403`이면 프로그램이 멈춥니다. 포털에서 요청을 거부했다면 키와 담당 심사국, 발급 권한을 확인하세요.
- 구버전의 `HTTP 403 담당 권한을 확인하세요.`는 포털에 도달하기 전 [Cloudflare 오류 1010](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1010/)으로 차단된 경우에도 표시됩니다. 포털의 **API 키 → 지원 API → 오류 코드별 해결 방법 → client.py 업데이트 받기**에서 ZIP을 받으세요. 동기화를 멈추고 `start.cmd` 옆의 `client.py`만 최신 파일로 교체한 다음 다시 실행하세요. 기존 `pc-settings.json`과 `work` 폴더를 유지하면 키를 다시 발급할 필요가 없습니다.
- 진행 목록, 결과, 보고서는 업무용 PC의 접근이 제한된 폴더에 보관하세요.

## 직접 연동할 때

모든 요청에 `Authorization: Bearer <PC용 포털 API 키>` 헤더를 넣습니다. JSON을 전송하는 `POST` 요청에는 `Content-Type: application/json`도 지정합니다. 아래는 로컬 샘플용 경로입니다. 심사국은 URL 인코딩합니다.

| 경로 | 본문과 응답 |
| --- | --- |
| `POST /api/v2/assignments/sync?bureau=샘플` | `{"limit":5,"knownAssignmentIds":[]}`로 배정과 조회를 함께 요청합니다. 응답 `items`의 각 항목에 `assignmentId`, `requestId`, `requestedAt`, `applicationNumber`, `publicationUrl`, `models`, `input`이 있습니다. 로컬에 저장된 배정 ID를 알려 주면 그 항목의 `input`만 생략합니다. |
| `GET /api/v2/assignments/{assignmentId}/publication?bureau=샘플` | `publicationUrl`에 해당합니다. 본문 없이 요청하고 HTTP 200 응답의 `application/pdf` 데이터를 저장합니다. 샘플에서는 연습용 PDF를 받습니다. |
| `POST /api/v2/assignments/{assignmentId}/jobs/{jobId}/deliveries?bureau=샘플` | 위 결과 JSON을 전송합니다. 납품마다 고유한 `Idempotency-Key` 헤더를 넣고 재시도 시 같은 키와 본문을 보냅니다. HTTP 201 응답의 `deliveryId`, `version`, `deliveredAt`을 보관합니다. |
