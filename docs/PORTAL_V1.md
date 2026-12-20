# AI 선행기술조사 포털 v1 운영 안내

Cloudflare Pages에서 화면과 `/api/v1`을 함께 제공한다. 운영 D1은 `prior-art-portal-db`이며 바인딩 이름은 `DB`다. 의뢰 원문과 Markdown을 D1에 저장한다. 입력용 공개공보 PDF는 작업별 권한을 확인한 뒤 KIPRIS Plus에서 받아 전달한다. 이 포털에는 별도 Workers 프로젝트나 R2 버킷이 필요 없다.

## 로컬에서 샘플 한 건 처리하기

샘플은 로컬 서버의 `/샘플/portal`에서만 제공한다. 운영과 미리보기 배포에서는 샘플 화면, `bureau=샘플` API, 기존 특허 도구의 `demo=1` 요청에 404를 반환한다. 로컬 D1에 가상 자료만 넣어 검증한다. 예시 출원, 문헌, PDF는 KIPRIS와 외부 AI를 호출하지 않는다. 연습용 공유코드 `sample`과 가상의 아이디로 처음 등록하거나 아래의 역할별 버튼으로 시작한다.

1. **심사관**으로 들어가 **새 조사 의뢰 → 출원 조회**를 누른다. 예시 번호가 이미 접수됐다면 **다른 연습 번호**를 사용한다. 청구항과 기준일을 확인하고 접수한다.
2. **역할 변경 → AI 프론티어**에서 해당 번호의 모델 하나를 골라 **조사 착수 → 결과 납품 → 연습용 보고서 채우기**를 누른다. 내용을 확인하고 납품한다.
3. 다시 **심사관**으로 전환해 **보고서 평가하기**를 누른다. 전체 보고서와 문헌별 근거를 읽고 인용 여부와 점수를 저장한다. 다른 모델의 납품을 기다리지 않고 평가할 수 있다.
4. **총괄 관리자**의 **통계**에서 심사과별 진행, 모델별 인용률과 활용률, 품질 점수 분포를 확인한다. 진행 상세에서 계정별 진행과 출원별 AI 문헌 평가를 전환한다. **운영 관리**에서 정한 모델, 의뢰 한도, 문헌 수 상한은 이후 의뢰에 적용된다.

## 운영 서비스 시작하기

- Pages의 Production 환경에서 `DB` 바인딩과 `KIPRIS_API_KEY` Secret을 확인한다. 별도의 서지·PDF용 키를 쓰는 경우에만 `KIPRIS_SERVICE_KEY`를 지정한다. `OPENAI_API_KEY`는 기존 특허 요약 기능에서 사용한다.
- Pages Production의 암호화된 Secret에 참여자용 `PORTAL_SHARED_CODE`(12~256자)와 총괄 관리자 전용 `PORTAL_ADMIN_CODE`(32~256자)를 서로 다른 무작위 값으로 지정하고 재배포한다. 공개 저장소, 브라우저 코드, 로그에는 코드를 남기지 않는다. 각 Secret이 없으면 D1의 `portal_access_codes`에서 해당 용도(`shared` 또는 `admin`)의 SHA-256 검증값을 확인한다. 두 곳 모두 비어 있으면 해당 로그인이 차단된다. Secret으로 관리하다 D1으로 전환할 때는 예전 검증값이 다시 활성화되지 않도록 주의한다.
- 홈에서 **공유코드**와 **아이디**를 입력한다. 전 심사국이 같은 아이디 목록을 쓴다. 아이디는 2~32자로 한글·영문·숫자로 시작하며 점, 밑줄, 하이픈을 쓸 수 있다. 영문 대소문자는 구분하지 않는다. 관리자는 같은 입력란에 관리자 전용 코드와 아이디 `admin`을 입력한다.
- 처음 쓰는 아이디이면 **심사국 → 심사과 → 등록 후 로그인**을 선택한다. 일반 사용자는 심사관으로 등록된다. 다음 로그인부터 소속 업무 공간으로 바로 이동한다. 기존에 개인 접속코드를 받았다면 첫 등록에서 같은 소속을 선택하고 **기존 계정 연결**에 그 코드를 입력한다. 의뢰·평가·담당 범위는 그대로 유지되고 개인 코드는 폐기된다. 개인 접속코드만으로 로그인하거나 새 개인 코드를 발급할 수 없다.
- **공유코드는 개인의 신원을 증명하지 않는다.** 공유코드를 아는 사람이 다른 참여자의 아이디를 입력하면 그 사람의 의뢰·평가 및 프론티어 권한까지 사용할 수 있다. 참여자에게만 코드를 전달하고 다른 사람이 추측하기 어려운 아이디를 사용한다. 프론티어 지정 전에는 담당자를 별도로 확인한다. 권한은 **운영 관리 → 사용자 권한**에서 아이디별로 부여한다.
- 사용자의 **내 정보**에서 소속을 변경해도 프론티어 담당 범위는 유지된다. 이전 심사국의 본인 자료는 해당 공간에 접근할 권한이 있을 때만 열 수 있다. 인사 이동 시 담당 범위와 미평가 건을 먼저 검토한다.
- 브라우저 세션은 8시간이다. 공유코드 변경 시 일반 참여자는 다시 로그인한다. 담당에서 제외하면 해당 심사국의 자동화 키도 폐기된다. 사용자를 중지하면 세션과 키가 모두 폐기되고 그 아이디로 다시 가입할 수 없다. 관리자 코드 변경 시 관리자 세션과 관리자 발급 자동화 키도 무효가 된다.
- 기존 월별 평가 자료는 자동 이관하지 않는다. 기존 평가 화면에서 운영 계정을 선택하려면 같은 심사국의 일치하는 포털 사용자 ID 또는 관리자 세션이 필요하다. 구형 샘플 행은 보존하고 새로운 연습 공간에는 가상 자료만 넣는다. 기존 특허 조회·요약도 운영 로그인 후 사용한다.

## 조사와 평가 기준

- [공개공보 검증 기록](PORTAL_CLAIMS.md)에 따라 국내 특허 출원의 공개번호, 공개일, 공보 원문을 확인한다. 보정 이력만 확인된 경우 공보 기준임을 명시한다. 우선권은 별도로 검토해 검색 기준일을 입력한다.
- 조회 유효시간은 15분이다. 접수 시 서버가 원문과 정책을 고정하고 모델별 작업을 한꺼번에 생성한다. 같은 사람이 동일 출원·청구범위를 중복 접수할 수 없다. 기본 한도는 시범 운영 기간 1인당 총 4건이다. 한 모델이라도 착수하기 전까지 취소하면 한도가 복구된다.
- 기본 모델은 `chatgpt`와 `claude`다. 착수한 작업은 납품, 반납, 실패 등록 또는 관리자 회수까지 본인이 맡는다. 관리자는 **조사 작업**에서 출원번호를 눌러 진행 중인 다른 사람의 작업을 회수하거나 실패한 작업을 재배정할 수 있다. [기존 담당권 전환](../migrations/0007_indefinite_jobs.sql) 때 이미 만료된 작업은 대기 상태로 돌리고 유효한 작업은 담당자를 유지한다. 이전 클라이언트의 `renew` 호출은 제거해야 한다.
- 모델당 기본 문헌 수는 최대 5건이다. 0건을 포함해 기준보다 적으면 사유를 남긴다. 전체 보고서와 각 문헌 보고서는 Markdown으로 작성한다. 납품본 수정 시 새 버전을 만들고 최초 평가 후에는 수정 납품을 차단한다. 평가 자체는 의뢰인이 수정할 수 있다.
- 보고서 열람 시 HTML과 원격 이미지를 차단한다. 개별 MD, 통합 MD, MD 파일을 묶은 ZIP을 내려받을 수 있다. 다운로드한 파일을 다른 뷰어에서 열 때도 외부 콘텐츠 자동 로드를 제한한다.
- 통계는 한국 시간 신청월 기준이며 취소 건은 제외한다. 납품 완료와 평가 완료를 구분한다. 문헌 인용률은 전체 평가 문헌 기준과 인용 여부 확정분 기준을 함께 표시한다. 모델 쌍 비교에서는 두 모델이 모두 평가된 의뢰만 사용한다. 평가한 검색 결과가 0건이면 문헌별 점수와 인용률은 집계하지 않는다.

## API 사용

모든 경로 앞에 `/api/v1`을 붙이고 `?bureau=샘플`처럼 업무 공간을 지정한다. JSON은 UTF-8이며 날짜는 ISO 8601을 사용한다. 브라우저는 세션 쿠키, 자동화 프로그램은 `Authorization: Bearer <키>`로 인증한다. PC 키는 한 심사국의 작업 처리와 본인의 수정 납품에만 쓸 수 있다. [Python 도구 사용법](../frontier/README.md)과 [샘플 프로그램](../frontier/sample_agent.py)에 실행 예제가 있다.

| 작업 | 메서드와 경로 |
|---|---|
| 로그인, 최초 등록 및 로그아웃 | `POST /auth/login`, `POST /auth/register`, `POST /auth/logout` |
| 소속과 권한 | `GET /organizations`, `GET /me`, `PUT /me/profile` |
| 개인별 자동화 키 | `GET·POST /me/api-keys`, `DELETE /me/api-keys/{id}`. POST 본문을 생략하면 이름을 자동 지정한다. 키 원문은 발급 응답에만 포함된다. |
| 출원 확인과 의뢰 | `POST /applications/lookup`, `GET·POST /requests`, `GET /requests/{id}`, `POST /requests/{id}/cancel` |
| 작업 목록 및 상세 | `GET /jobs`, `GET /jobs/{id}` |
| 담당권 | `POST /jobs/{id}/claim`, `release`, `failure`. 착수 응답의 `leaseId`는 반납·실패 등록·납품 시 사용한다. |
| 입력 자료 | `GET /jobs/{id}/publication`, `GET /jobs/{id}/claims` |
| 납품과 열람 | `POST /jobs/{id}/results`, `GET·PUT /results/{id}` |
| 보고서와 평가 | `GET /results/{id}/download`, `GET·PUT /results/{id}/evaluation` |
| 참여 관리 | `GET /admin/users`, `DELETE /admin/users/{id}`, `PUT·DELETE /admin/users/{id}/frontier` |
| 운영 기준 및 재배정 | `GET·PUT /admin/bureaus/{bureau}/policy`, `POST /admin/jobs/{id}/retry` |
| 진행 중인 작업 회수 | `POST /admin/jobs/{id}/recall`. 관리자가 조회한 현재 `assignmentRevision`을 본문에 넣는다. 배정 변경 시 409로 거부한다. |
| 통계 | `GET /stats/monthly`. 필터는 `month`, `division`, `model`, `cpc`다. `summary=1`은 요약만 반환한다. |
| 관리자 통계 | `all=1`로 전체 심사국, `examiner`로 심사관 ID를 지정한다. `detail=applications&page=1`은 출원별 모델 평가를 50개씩 반환한다. |

홈의 `bureau=portal`은 로그인·등록·로그아웃과 `GET /me`에서만 쓴다. 로그인 본문은 `{sharedCode, loginId}`다. 새 아이디이면 세션 없이 `needsRegistration`과 허용된 소속 목록을 반환한다. 등록 요청에는 같은 로그인 정보와 `bureau`, `division`을 보낸다. 기존 계정을 연결할 때만 `legacyCode`를 추가한다. 관리 API의 `{id}`는 화면에 표시하는 아이디와 구분되는 내부 식별자다.

목록의 `nextCursor`를 다음 요청의 `cursor`로 보낸다. 최초 의뢰, 착수, 납품 및 수정 납품에는 `Idempotency-Key`가 필요하다. 같은 계정, 심사국, 경로와 키로 동일 본문을 재전송하면 최초 응답을 돌려준다. 재시도 중에는 JSON 속성 순서까지 그대로 유지한다. 본문이 달라지면 409를 반환한다. 작업별 `resultId`는 `jobId`와 같으며 `resultVersionId`는 매번 새로 발급된다.

- 첫 납품 본문은 `{leaseId, payload}`, 수정은 `{version, payload}`다. `payload`의 예시는 샘플 프로그램을 참고한다. 전체 보고서는 최대 120,000자, 각 문헌 보고서는 최대 30,000자다. 서버는 UTF-16 코드 단위로 길이를 확인하고 전체 요청은 UTF-8 1,750,000바이트까지 허용한다.
- 보고서 내려받기는 `format=md|zip`과 `part=overall|citation|combined`를 사용한다. 개별 문헌에는 `rank`가 필요하며 이전 납품본은 `version`을 지정한다.
- 평가는 `{resultVersionId, ratings, comment}`로 보낸다. 각 평가 대상은 `citationId`, `rank`, `score`(1~5), `cited`(true, false 또는 null)를 사용한다.
- 오류 응답은 `error`, `code`, `requestId`를 포함한다. 401이면 인증, 403이면 권한, 409이면 담당권·버전과 재전송 키, 410이면 조회 유효시간을 확인한다. 422이면 공개 여부나 원문을 확인할 수 없어 접수를 보류한다.

## 배포와 검증

신규 테이블과 인덱스는 API가 처음 실행될 때 필요한 범위부터 생성한다. [초기 D1 마이그레이션](../migrations/0005_portal.sql)과 [공유코드 로그인 마이그레이션](../migrations/0006_shared_login.sql)은 같은 SQL을 담고 있다. 기존 테이블을 삭제하거나 덮어쓰지 않는다. 운영 보존 기간과 PC 자료 삭제 절차는 기관에서 정한다. 실제 자료를 AI에 전송하기 전에 공개 여부와 이용 조건을 확인한다.

아래 명령은 Node.js 22.13 이상과 Python 3.10 이상에서 실행한다. 로컬 검증 DB는 운영과 분리한다.

```powershell
node scripts/portal-schema.mjs
node scripts/test-portal-auth.mjs
node scripts/test-portal-kipris.mjs
python -X utf8 -B -m unittest discover -s frontier -v
npm.cmd run build:pages
npx.cmd wrangler pages dev dist/pages --d1 DB --ip 127.0.0.1 --port 8796 --persist-to .wrangler/v1-pages-local
```

별도 터미널에서 아래 명령을 실행한다. 테스트용 샘플 DB에서 운영 기준 저장, 배정 회수, 납품과 평가, 통계와 접근 권한을 검증한다.

```powershell
$env:PORTAL_TEST_URL = 'http://127.0.0.1:8796'
node scripts/test-portal-flow.mjs
```
