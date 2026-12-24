# AI 선행기술조사 포털

홈에서 공유코드를 입력하고 심사국과 심사과를 선택한 다음 아이디를 입력합니다. 다른 심사과에서는 같은 아이디를 사용할 수 있습니다. 처음 사용하는 계정은 같은 화면에서 등록합니다. 로그인 후 왼쪽 업무 메뉴에서 내 의뢰를 열고 새 조사 의뢰를 선택합니다. 특허 출원번호는 앞자리, 출원연도, 일련번호를 나눠 입력하거나 전체 번호를 붙여넣을 수 있습니다.

운영 서비스는 Cloudflare Pages와 기존 D1을 사용합니다. [초기 관리자 설정과 API 안내](docs/PORTAL_V1.md), [KIPRIS 공개공보 검증 기록](docs/PORTAL_CLAIMS.md), [프론티어 PC 연결 방법](frontier/README.md)을 참고하세요.

## 기존 월별 평가와 특허 조회

월별 평가 화면은 기존 주소에서만 열 수 있습니다. 포털 메뉴에는 표시하지 않습니다. 운영 데이터는 포털 로그인과 권한 검사를 거쳐 접근합니다. 샘플 화면과 API는 로컬 검증 환경에서만 사용할 수 있습니다.

UI·UX는 공식 `krds-uiux@1.1.0` 컴포넌트·토큰과 Pretendard GOV를 적용했습니다. PDF 중복·해외 혼합 처리, 오류 복구, 역할별 진입, 작업 위치 복원과 키보드 조작을 보완했습니다. 요청한 Toss UX 라이팅 점검안도 모두 반영했습니다. 최신 문구·동작·검증 결과는 [UX 라이팅 적용 결과](docs/UX_WRITING_APPLIED.md), 앞선 디자인 변경은 [KRDS UI·UX 수정 결과](docs/KRDS_UI_UX_IMPLEMENTATION.md)에 있습니다. 이전 [UI·UX 점검 기록](docs/UI_UX_REVIEW.md)은 수정 전 상태를 기록한 문서입니다.

기존 KIPRIS Plus 사건 조회·명세서·청구항·행정이력·패밀리·AI 요약은 `/patent`에 보존했습니다.

## 사용 안내 자료

[HTML 사용 안내 모음](docs/user-guides/index.html)에서 [심사관용](docs/user-guides/심사관_사용안내.html), [AI 담당자용](docs/user-guides/AI담당자_사용안내.html), [관리자용](docs/user-guides/관리자_사용안내.html) 설명서를 각각 엽니다. 2026-11-01 현재 절차를 확인했고, 2026-10-31 화면 캡처를 총 43곳에 배치했습니다. 각 HTML에는 이미지가 포함되어 있어 인터넷 없이 열 수 있으며, 목차 이동·캡처 확대·인쇄와 PDF 저장을 지원합니다. 이름·배정·결과·평가는 교육용 예시입니다.

[심사관·AI 담당자용 PPT](docs/user-guides/기획국_AI검색결과평가_사용안내.pptx)는 사용자 선택, 대상 선정, AI 결과 입력·공개, 문헌 평가와 평가 종료를 화면 캡처 13개와 짧은 설명으로 안내하는 16쪽 자료입니다. 실제 심사부서명과 공개 출원번호를 사용했으며 인물·담당 배정·입력 결과·평가는 교육용 예시입니다.

[심사국별 관리 페이지 설정 PPT](docs/user-guides/심사국별_관리페이지_설정안내.pptx)는 2026-10-31 현재 관리 화면을 기준으로 심사관 등록·그룹 설정·AI 종류와 여러 AI 담당자 배정·월별 진행 전환·표준 검색 프롬프트 수정과 저장을 캡처와 함께 안내하는 20쪽 자료입니다. 대상 출원·공지·운영 현황과 심사국 공통 설정·월별 설정·월 전체 마감의 적용 범위도 설명합니다. 인물·담당 배정·운영 수치는 교육용 예시입니다.

## 개편한 화면

홈에서 선택할 수 있는 업무 공간은 `/기획국`, `/융합국`, `/전기국`, `/화학국`, `/기계국`, `/반도체단`입니다. 각 주소 뒤에 `/rhksfl`을 붙이면 해당 공간의 계정·AI 종류·월별 배정을 관리합니다. 계정과 평가 자료는 업무 공간별로 분리하며 기존 공용 자료는 보존합니다. AI 담당 업무의 목록에서는 대상별 공개공보 PDF를 바로 받고, 실패 시 오류 토스트를 확인할 수 있습니다. 자세한 사용법과 저장 범위는 [심사국별 업무 안내](docs/BUREAU_WORKSPACES.md)에 있습니다.

각 심사국 관리 페이지의 **공지사항 관리**에서 마크다운 공지를 작성하고 미리본 뒤 저장할 수 있습니다. 공지는 해당 심사국의 초기 사용자 선택 화면에만 표시되며, 운영월에 관계없이 관리합니다. 내용을 비워 저장하거나 **공지 내리기**를 누르면 게시가 종료됩니다.

AI 담당자의 **선행기술 문헌**에서 특허·비특허문헌을 직접 추가하거나 **자동 입력**에 AI가 작성한 JSON을 붙여 넣어 최대 7문헌을 한꺼번에 등록합니다. 인식한 문헌을 미리 확인한 뒤 **목록에 추가**하면 기존 입력 뒤에 추가되며, 잘못된 형식·중복·7건 초과는 전체 반영 전에 안내합니다. **검색 프롬프트에 추가할 결과 포맷팅 프롬프트**에서 AI에 전달할 문구를 복사할 수 있습니다.

특허는 `KR20100001234A`처럼 국가코드·번호·공보 기호로 입력합니다. 비특허문헌은 저자명, 논문명·문서명, 간행물명, 발행장소, 발행처, 발행연월일, 권수, 호수, 페이지를 각각 입력하며, 발행일 불명 시 입수일과 기재 사유를 추가합니다. 확인되지 않은 항목은 비워 두고 외국어 간행물은 원어 표기를 유지합니다. 문헌별 원문 URL과 최대 30,000자의 마크다운 보고서를 저장하고 미리 볼 수 있습니다. 보고서의 **표 삽입**으로 청구항 구성·대응 내용·근거 위치 표를 추가할 수 있고, 직접 붙여 넣은 GFM 마크다운 표도 미리보기와 심사관 화면에 표시합니다. 넓은 표는 표 영역 안에서 가로로 스크롤합니다.

자동 입력은 다음 구조의 JSON 객체 또는 문헌 배열을 받습니다. 보고서의 줄바꿈은 JSON 문자열 안에서 `\n`으로 작성합니다.

```json
{"documents":[{"kind":"patent","number":"KR20100001234A","url":"https://example.com/patent","reportMarkdown":"## 관련성\n\n청구항과 관련된 근거"},{"kind":"non-patent","authors":"Kim, J.","title":"문헌 제목","publication":"간행물명","publicationPlace":"서울","publisher":"발행기관","publicationDate":"2020-03","volume":"제10권","issue":"제2호","pages":"pp 101-110","acquiredDate":"","dateNote":"","url":"https://example.com/paper","reportMarkdown":"## 문헌 검토\n\n관련 구절과 페이지"}]}
```

AI 결과 입력 창은 변경 후 약 0.8초가 지나면 초안을 **자동 저장**합니다. 입력 중인 문헌번호·URL·보고서와 목록에 아직 반영하지 않은 JSON도 다음에 창을 열면 복원합니다. 저장 중에도 계속 입력할 수 있으며 하단에서 저장 대기·저장 중·완료·실패 상태를 확인합니다. 실패 시 입력은 유지되며 다시 저장할 수 있습니다. 자동 저장한 내용은 심사관에게 공개되지 않고 **입력 완료** 후 심사관 평가 화면에서 문헌별 URL, 서지정보와 보고서를 확인할 수 있습니다. 공개된 서지정보·URL·보고서를 수정하면 기존 평가는 재확인 대상으로 표시하며, 순서만 바꾸면 평가를 유지합니다. 엑셀 내보내기에도 URL과 보고서를 포함합니다. 이전에 등록한 특허번호·논문·DOI·URL은 기존 문헌으로 유지되고 계속 수정할 수 있습니다. 원문 URL을 입력하지 않은 문헌은 종전처럼 특허·학술 검색 또는 DOI 링크를 제공합니다.

| 경로 | 용도 |
|---|---|
| `/` | 심사과·이름 선택, 내 심사 업무, AI 담당 업무 |
| `/admin` | 사용자 선택 없이 관리자 통계·현황, 사용자·그룹·조사 방식·월별 배정 관리 |
| `/documents` | 국내 문헌 전문 PDF 개별 저장·최대 50건 ZIP 저장 |
| `/patent` | 기존 KIPRIS 사건 조회 화면 (`?applicationNumber=...` 연결 지원) |
| `/fulltext` | 기존 전문 XML 읽기 화면 |

관리자 화면에서 사용자·그룹과 공통 AI 담당 배정을 설정합니다. 월별 운영은 2026년 10월·11월·12월과 2027년 1월을 표로 표시하며, 단계 상태를 드롭다운으로 관리합니다. 운영월을 누르면 기한 설정 모달이 열리고 첫째·둘째·셋째 금요일이 기본 기한으로 적용됩니다. 일반사용자는 본인을 선택해 대상을 임시저장·선정 확정하고, AI 담당자는 맡은 그룹과 조사 방식에 문헌을 최대 7개 입력합니다. 심사관의 대상 건 선정은 출원번호·CPC·선행기술조사 보고서 표로 표시합니다. **출원 추가**를 누르거나 기존 행의 **수정**을 누르면 해당 행에서 출원번호 앞자리·연도·일련번호를 나누어 입력하고 CPC와 보고서 유무를 기록합니다. 보고서 유무는 **있음 / 없음** 토글로 입력합니다. 행의 **추가 / 저장 / 삭제**는 목록 전체를 자동 저장하며 기존 제출 상태를 유지합니다. **취소**하면 입력 전 목록을 유지하고, 입력 중에는 다른 행 작업과 목록 확정을 막아 미완성 입력의 누락을 방지합니다. 새 항목은 없음으로 시작하며, 기존 미기록 항목은 임의로 있음·없음으로 바꾸지 않습니다. 보고서가 있는 건은 공개된 AI 결과와 선행기술조사 보고서를 비교하고, 없는 건은 AI 방식끼리만 순위를 매깁니다. 보고서 유무를 변경하면 문헌 점수는 유지하고 품질 순위를 다시 확인합니다. 월별 비교 AI 선택은 필요하지 않으며, 미납품 AI가 있어도 납품된 결과의 평가를 마칠 수 있습니다. 평가 후 새 AI 결과가 공개되거나 문헌이 변경되면 재확인을 표시합니다.

AI 담당 업무의 출원 옆에서 공개·등록공보 전문 PDF를 바로 저장할 수 있습니다. 검색 문헌은 ‘검색 문헌 PDF 모으기’로 전달한 후 **출원번호·공개번호·등록번호를 직접 구분**해 받습니다. PDF는 실제 KIPRIS 파일을 검증해 반환하며 XML을 PDF로 바꾸거나 확장자를 바꾸지 않습니다. PDF API와 실연동 확인 결과는 [연동 문서](docs/KIPRIS_PDF_INTEGRATION.md)에 기록했습니다.

엑셀은 실제 `.xlsx`이며, 번호·사용자 입력은 수식으로 실행되지 않는 텍스트로 보존합니다. 저장 대화상자를 지원하는 브라우저에서는 폴더와 파일명을 선택하고 취소할 수 있습니다. 미지원 브라우저에서는 파일명을 입력한 후 브라우저 다운로드 설정을 따르며, 화면에서도 전체 저장 경로를 확인할 수 없음을 안내합니다.

평가 자료는 D1의 `evaluation_workspace`에 저장합니다. 목록 확정·결과 공개·평가 저장은 한 번의 원자적 갱신으로 처리하며, 다른 화면의 저장과 충돌하면 409를 반환하고 입력을 유지합니다. 현재 충돌 검사는 전체 업무 공간의 revision 단위이므로 다른 출원을 동시에 저장한 경우에도 최신 자료 새로고침이 필요할 수 있습니다. 사용자 선택과 관리자 직접 진입은 요구사항에 따른 간편 업무 진입 방식이며 별도의 인증을 제공하지 않습니다.

문헌별 보고서와 미적용 자동 입력 원문은 심사국별 `evaluation_literature_reports`에 내용 해시로 중복 없이 저장하고 업무 자료에는 참조만 보관합니다. 긴 보고서가 쌓여도 업무 자료 한 행의 용량 제한에 걸리지 않도록 하며, 읽을 때 본문을 복원합니다. 기존 본문이 포함된 저장 자료도 계속 읽고 다음 저장 시 별도 본문으로 전환합니다. 본문 저장과 업무 자료 갱신은 같은 트랜잭션으로 처리합니다. 테이블은 런타임에서 자동 생성하고 스키마는 `migrations/0004_evaluation_literature_reports.sql`에 있습니다.

공보 PDF는 첫 다운로드 시 D1에 본문을 저장하고 이후에는 저장본을 재사용합니다. AI 담당 업무의 **전체 공개공보 ZIP 받기**로 선택한 운영월의 담당 출원을 일괄 다운로드하며, **원본 다시 조회**를 선택하면 저장본을 갱신합니다. 실패한 건은 화면과 ZIP의 결과 보고서에 표시합니다. PDF 캐시 테이블은 런타임에서 자동 생성하며 스키마는 `migrations/0003_patent_document_cache.sql`에 있습니다.

관리자의 **월별 운영**에서 대상 건 선정·AI 검색 결과 입력·평가를 각각 시작·중지·마감합니다. 중지·마감한 단계의 입력과 제출은 차단하며, 다시 시작하면 기존 자료를 유지한 채 재개합니다. 새 운영월은 대상 건 선정만 진행 중이며 AI 검색 결과 입력·평가는 중지 상태로 생성됩니다. 관리자가 선정 현황을 확인한 뒤 각 단계의 시작을 눌러 진행합니다. 각 단계는 독립적이고, 예정 기한이 지나도 진행 중인 단계는 제출할 수 있습니다. 월 전체 마감은 모든 단계에 우선합니다.

## 검증

가상 검증 자료를 불러오는 관리 기능과 API는 제공하지 않습니다. 자동 검증은 테스트 코드의 격리된 예시 자료를 사용하며, 기존에 저장된 샘플 자료는 그대로 유지합니다.

```powershell
node --experimental-strip-types scripts/test-evaluation.mjs
node scripts/test-structured-literature.mjs
node scripts/test-literature-editor.mjs
node scripts/test-evaluation-storage.mjs
node --test --experimental-strip-types scripts/test-patent-document.ts
node scripts/test-export-workbook.mjs
npx tsc --noEmit --incremental false
npm run build
```

빌드는 `package.json`의 지원 Node 버전(22.13 이상 22.x 또는 24.19 이상)이 필요합니다. 별도 UI 검증에는 `PATENT_DEV_STATE_PATH=.wrangler/evaluation-qa`를 지정하면 기존 로컬 D1 자료와 다른 저장소를 사용합니다.

## 기존 사건 조회 기능

KIPRIS Plus의 특허·실용신안 데이터를 출원번호 기준으로 모아 심사관이 사건 상태와 원문을 빠르게 검토할 수 있도록 정리한 대시보드입니다.

## 구현 범위

- 출원번호 검색과 로컬 검증용 샘플 사건(`10-2020-0093844`)
- 서지정보, 초록, 주 CPC·전체 CPC, 대표도면, 패밀리 상태
- 전문 XML의 명세서 장·문단과 전체 청구항 읽기 화면
- 서지상세정보에 포함된 행정처리 이력과 의견제출통지서 표시
- 의견제출통지서 PDF_V2 원문 인라인 조회
- OpenAI Responses API 기반 발명·청구범위·심사 포인트 구조화 요약
- D1 사건 캐시·AI 요약 캐시·KIPRIS API 누적 호출량 저장
- 선택한 가공 데이터를 검토용 ZIP으로 다운로드
- KRDS 디자인 원칙을 반영한 정부 서비스형 반응형 UI

로그인 기능은 사용하지 않습니다. KIPRIS와 OpenAI 키는 Cloudflare Pages Secret으로만 관리하며 브라우저나 D1에 저장하지 않습니다.

## API 호출과 캐시

`GET /api/patent?applicationNumber=출원번호`가 초기 대시보드에 필요한 API 4개를 병렬 호출합니다.

| 화면 데이터 | KIPRIS Plus 오퍼레이션 |
|---|---|
| 서지·초록·청구항 | `getBibliographyDetailInfoSearch` |
| CPC | `patentCpcInfo` |
| 대표도면 | `getReprsntFloorPlanInfoSearch` |
| 패밀리 | `patentFamilyInfo` |

행정처리는 서지상세 응답의 `legalStatusInfoArray`에서 구성하므로 별도의 통합이력 API를 호출하지 않습니다. 같은 출원번호는 D1 캐시를 우선 사용해 KIPRIS 호출량을 줄입니다.

- `GET /api/patent/fulltext?applicationNumber=...`: 전문을 열 때만 전문파일정보와 XML 원문을 조회합니다.
- `GET /api/patent/pdf?applicationNumber=...&sendNumber=...`: 통지서를 열 때만 PDF_V2를 조회합니다.
- `GET|POST /api/patent/summary?applicationNumber=...`: 저장된 AI 요약을 조회하거나 OpenAI로 생성합니다.
- `GET /api/patent/usage`: D1에 누적된 KIPRIS 호출량을 반환합니다.

OpenAI 요청에는 `store: false`를 사용합니다. AI 결과는 심사 결론이 아니라 원문 확인을 돕는 보조자료로 표시합니다.

## 로컬 실행

`npm run build`는 먼저 잠금파일의 의존성 참조를 검사합니다. `npm run check:lockfile`로 별도 실행할 수도 있습니다. Cloudflare의 npm 10.9.2와 로컬 npm 버전이 다르면 설치된 `node_modules`를 바탕으로 갱신한 잠금파일에서 다른 플랫폼의 선택 의존성이 누락될 수 있습니다. 의존성을 변경할 때는 별도 빈 폴더에서 `package.json`과 `package-lock.json`만 복사해 CI와 같은 npm 버전으로 `npm install --package-lock-only`를 실행하고, `npm ci`로 확인한 잠금파일을 반영하세요.

Node.js 22 LTS 또는 24.19 이상을 권장합니다.

1. `.env.example`을 프로젝트 루트의 `.env`로 복사합니다.
2. `KIPRIS_API_KEY`와 `OPENAI_API_KEY`를 입력합니다.
3. `npm run dev`로 실행합니다.

```env
KIPRIS_API_KEY=...
KIPRIS_SERVICE_KEY=...
OPENAI_API_KEY=...
OPENAI_MODEL=gpt-5.4-mini
```

## Cloudflare Git 배포

Cloudflare Pages 프로젝트 `priorartportal`은 `sohnjun96/PriorArtPortal` 저장소의 변경 사항을 자동 배포합니다.

| 항목 | 값 |
|---|---|
| 프로덕션 브랜치 | `main` |
| 루트 디렉터리 | `/` |
| 빌드 명령 | `npm run build:pages` |
| 빌드 출력 디렉터리 | `dist/pages` |

런타임 `Variables and Secrets`에 다음 값을 등록합니다.

- Secret: `KIPRIS_API_KEY`
- Secret: `KIPRIS_SERVICE_KEY` (별도 키가 있을 때만)
- Secret: `OPENAI_API_KEY`
- Variable: `OPENAI_MODEL` (선택, 통지서 분석 기본값 `gpt-5.4-mini`, 기존 특허 요약 기본값 `gpt-5-mini`)
- 공개 주소를 변경하면 `wrangler.jsonc`의 `env.production.vars.NEXT_PUBLIC_SITE_URL`도 함께 수정합니다.

`wrangler.jsonc`의 `env.production`에서 전용 D1 `prior-art-portal-db`를 `DB`에 연결합니다. 새 DB를 준비할 때는 `migrations`의 SQL 파일을 번호순으로 적용합니다. 미리보기 배포에는 운영 DB를 연결하지 않으므로 DB 기능을 시험하려면 별도의 미리보기 D1이 필요합니다.

`.node-version`은 Node.js 22를 지정합니다. Vite는 `wrangler.vite.jsonc`로 서버를 빌드하고, `scripts/build-pages.mjs`가 정적 파일과 Pages용 `_worker.js`를 구성합니다. 로컬 검증은 `npm run build:pages` 후 `npx wrangler pages dev dist/pages --d1 DB`로 실행합니다.

## 공개 배포 전 확인

- 사이트가 공개되어도 API 키는 서버 Secret에서만 사용됩니다.
- 공개 사용자가 KIPRIS·OpenAI 호출을 발생시킬 수 있으므로 Cloudflare Rate Limiting을 적용하는 것이 좋습니다.
- 원문 XML/PDF의 열람·보관·다운로드 정책을 확인해야 합니다.

관리 화면은 계정·AI 종류·그룹·월별 배정·대상 출원·운영 현황으로 나누었습니다. AI 담당 업무에서는 목록의 출원번호에 해당하는 공개공보 PDF를 받습니다. [관리 UX 개편과 검증 결과](docs/ADMIN_UX_REDESIGN.md)를 참고하세요.
