# 프론티어 PC 도구

담당 심사국의 의뢰를 접수순으로 최대 5건씩 받고 완료된 모델의 결과를 자동 납품하려면 [PC 동기화 안내](PC_SYNC.md)를 참고하세요. 포털의 **API 키** 화면에서 프로그램 ZIP과 실행 명령을 받을 수 있습니다. 직접 연동하는 경우 [PC API v2 명세](../docs/PORTAL_PC_V2.openapi.yaml)를 참고하세요.

PC 동기화 도구는 포털을 통해 공개공보를 `출원번호/publication.pdf`로 자동 저장합니다. `-NoPdf`를 붙이면 공보 링크만 받습니다. KIPRIS 키는 포털 서버에서만 사용합니다.

ChatGPT와 Claude에서 [공통 조사 지침](portal-prior-art/SKILL.md)을 사용합니다. [예약 방법](PC_SYNC.md#3-chatgpt-또는-claude에서-조사-예약하기)에 따라 앱마다 예약을 하나씩 등록하세요. 의뢰가 여러 건이면 각 앱에서 건마다 별도 서브 에이전트가 조사합니다. Windows PowerShell 5.1 동기화 프로그램이 의뢰와 PDF를 받고 `queue.json`에 모델별 작업 목록을 작성한 뒤 완성된 JSON을 자동 납품합니다.

포털 ZIP은 `start.cmd`로 실행하며 `logs/sync-YYYY-MM-DD.log`에 날짜별로 기록합니다. Python 설치가 필요 없습니다.

## 개발자용 개별 작업 도구 (기존 Python CLI)

Python 3.10 이상에서 표준 라이브러리만 사용합니다. 아래 PowerShell 명령은 저장소 루트에서 실행합니다.

## 로컬 샘플 실습

1. 로컬 서버의 `/샘플/portal`에서 심사관 역할로 연습 의뢰를 만듭니다. 운영 사이트에서는 샘플 화면과 API가 차단됩니다.
2. 프론티어 역할로 전환한 뒤 PC용 API 키를 발급합니다. 키가 한 번만 표시됩니다.
3. 로컬 개발 서버 주소를 확인하고 발급한 키를 입력합니다. 주소가 변경되는 응답은 중단합니다.

```powershell
$env:PRIOR_ART_URL = 'http://localhost:8790'
$env:PRIOR_ART_BUREAU = '샘플'
$key = Read-Host '포털 API 키' -AsSecureString
$env:PRIOR_ART_API_KEY = [System.Net.NetworkCredential]::new('', $key).Password
Remove-Variable key
python -X utf8 -B frontier/client.py list
$job = Read-Host '방금 만든 의뢰의 대기 중인 jobId'
python -X utf8 -B frontier/client.py demo --job $job
```

`demo`는 해당 작업을 맡고, 공개공보와 청구항을 내려받아 가상의 문헌 한 건과 Markdown 보고서를 즉시 납품합니다. 샘플 전용이며 외부 AI를 호출하지 않습니다. `list --model chatgpt`로 모델을 한정하거나 `list --cursor 값`으로 다음 페이지를 조회합니다.

## 직접 납품

아직 착수하지 않은 작업의 `jobId`를 사용합니다. 내려받는 위치는 사용자 홈의 `PriorArtPortal` 아래입니다. 저장 위치를 바꾸려면 모든 명령에서 하위 명령 앞에 `--out 경로`를 붙입니다.

```powershell
$job = Read-Host '작업 jobId'
python -X utf8 -B frontier/client.py claim $job
python -X utf8 -B frontier/client.py validate $job
python -X utf8 -B frontier/client.py submit $job
```

- `claim`이 출력한 폴더의 `job.json`, `claims.json`, `publication.pdf`를 검토하고 같은 폴더에 `result.json`을 UTF-8로 저장한 뒤 검증합니다. 별도 파일을 사용할 때는 검증과 납품 모두 `--file 경로`를 지정합니다.
- 의뢰자가 선택한 버전은 `claims.json`의 `versionLabel`에서 확인합니다. 조사와 인용에는 이 파일의 청구항 본문과 원래 항 번호를 사용합니다. 공개 이후에 보정된 내용은 `publication.pdf`에 반영되지 않습니다.
- `result.json` 작성 시 `job.json`의 `model`과 `claimSetId`를 그대로 사용합니다. 서버가 접수 당시 버전을 자동으로 기록하며 PC와 프롬프트를 주고받지 않습니다. `searchedAt`을 생략하면 최초 납품 시각을 사용합니다.
- 착수한 작업은 납품·반납·실패 처리 또는 관리자 회수 전까지 본인이 맡습니다. 다른 조사자가 맡도록 하려면 `release $job`을 실행합니다. 실패를 기록하려면 `failure $job --reason '공보 판독 실패'`처럼 민감한 정보가 없는 사유를 사용합니다.
- 착수 응답이나 다운로드가 끊기면 `list --state in_progress`에서 본인의 작업을 확인하고 `download $job`으로 복구합니다. 재배정된 작업은 착수별로 폴더를 분리합니다. 이전 작업 폴더의 결과를 다시 제출하지 마세요.
- 납품 응답이 끊기면 같은 파일로 `submit`을 다시 실행합니다. 같은 배정과 내용에 같은 요청 키를 사용하며 납품 응답은 `receipt.json`에 저장합니다.

## 검색 결과 형식

선행기술 목록은 `citations`에 순위순으로 입력합니다. 문헌별 보고서와 종합 보고서는 각각 선택 사항입니다. 아래는 두 종류의 문헌을 보고서 없이 등록하는 `result.json` 예시입니다.

```json
{
  "claimSetId": "demo-1020240000001",
  "model": "chatgpt",
  "citations": [
    {
      "rank": 1,
      "kind": "patent",
      "documentNumber": "KR20100001234A"
    },
    {
      "rank": 2,
      "kind": "npl",
      "title": "조도 감지형 조명 장치",
      "authors": "가상 연구팀",
      "publication": "조명 장치 실습 자료",
      "publicationPlace": "서울",
      "publisher": "가상 학회",
      "publicationDate": "2020-03",
      "volume": "제10권",
      "issue": "제2호",
      "pages": "pp 101-110",
      "url": "https://example.com/paper"
    }
  ]
}
```

- **특허문헌**은 `kind`를 `patent`로 지정하고 `documentNumber`에 국가코드, 번호, 공보종류 기호를 연결해 씁니다. 문헌명은 생략할 수 있습니다.
- **비특허문헌**은 `kind`를 `npl`로 지정하고 `title`에 논문명이나 문서 제목을 씁니다. 나머지 서지정보는 확인된 항목만 입력합니다. 발행일은 확인한 범위까지 `YYYY`, `YYYY-MM`, `YYYY-MM-DD`로 씁니다. 발행일이 불명확하면 `acquiredDate`에 입수일, `dateNote`에 그 사유를 기록합니다. 기존의 한 줄 서지정보인 `bibliography`도 사용할 수 있습니다.
- **공통 항목**인 `rank`는 1부터 연속으로 매깁니다. `url`에는 로그인 정보가 없는 HTTP(S) 원문 주소를, `relatedClaims`에는 관련 청구항 번호 배열을 선택적으로 넣습니다. 문헌은 `maxCitations`건까지 입력할 수 있습니다. 문헌이 없으면 `citations`를 `[]`로 두세요. 별도 사유는 필요 없습니다.
- **보고서**는 해당 문헌의 `reportMd`에 최대 30,000자, 결과 최상위의 `overallReportMd`에 최대 120,000자의 Markdown으로 작성합니다. 보고서를 포함한 예시는 [sample_agent.py](sample_agent.py)에 있습니다.

## 로컬 Python 프로그램 연동

```powershell
python -X utf8 -B frontier/client.py run --job $job --program frontier/sample_agent.py
```

`run`은 새 작업에 착수해 로컬 Python 프로그램을 실행합니다. 프로그램은 첫 인자로 받은 작업 폴더에서 입력 파일을 읽고 `result.json`을 만든 뒤 종료 코드 0을 반환해야 합니다. 포털 키를 자식 프로세스 환경에서 제거합니다. 다른 환경변수와 로컬 파일에는 접근할 수 있으므로 승인된 프로그램만 사용하세요.

기본 동작은 결과 검증 후 검토할 경로를 출력하는 것입니다. 검토 후 `submit`으로 납품합니다. 자동 납품이 승인되면 `--submit`을 추가합니다. `--job 작업ID` 대신 `--model chatgpt --submit --poll 300`을 주면 해당 모델을 순차 처리하고 대기 작업이 없으면 300초 후 재조회합니다. 오류나 중단 시 배정 상태를 확인하세요.

작업 파일은 PC에 남습니다. 접근이 제한된 폴더를 사용하고 보존 기간에 따라 정리하세요. 세션을 마치면 `Remove-Item Env:PRIOR_ART_API_KEY`를 실행하고 실습용 키는 포털에서 폐기합니다.

## 검증

`python -X utf8 -B -m unittest discover -s frontier -v`로 오프라인 테스트를 실행합니다. 분리된 로컬 Pages 서버가 `http://localhost:8790`에서 실행 중일 때만 `$env:FRONTIER_LOCAL_TEST = '1'`을 설정해 같은 명령으로 통합 테스트를 포함할 수 있습니다. 통합 테스트는 샘플에서 새 의뢰 한 건을 생성해 그 작업만 납품하고 임시 키를 폐기합니다.
