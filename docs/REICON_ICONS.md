# Reicon 아이콘

[Reicon 아이콘 목록](https://reicon.dev/icons/)에서 고른 SVG를 [AppIcon](../app/components/app-icon.tsx)으로 표시합니다. [고정한 원본 데이터](https://github.com/dqev/reicon/blob/a4b274828f1e6e09b137b7b613c77c5ccfa6206e/data/icon-data.json)에서 필요한 도형만 JSX로 옮겨 외부 요청 없이 사용합니다. [MIT 라이선스 원문](../public/licenses/reicon-MIT.txt)을 함께 배포합니다.

- 기본 아이콘은 20px 선형(Outline)입니다. 색은 `currentColor`를 따릅니다.
- 포털 메뉴는 22px로 표시합니다. 현재 메뉴는 `aria-current="page"`를 지정하고 `filled` 속성으로 채움형(Filled)을 표시합니다. 메뉴에 쓸 수 있는 `SelectableIconName`은 두 형태가 모두 있는 아이콘으로 한정합니다.
- 운영 현황의 조사 의뢰, 납품 완료, 평가 완료, 심사관별 한도, 심사국별 한도에는 채움형을 사용합니다.
- 아이콘은 장식 요소로 처리합니다. 버튼과 링크에는 텍스트나 `aria-label`로 기능을 명시합니다.

| 원본 카테고리 | Outline | Filled |
| --- | --- | --- |
| arrows | `arrow-down`, `arrow-down2`, `arrow-left`, `arrow-left2`, `arrow-right`, `arrow-right-up`, `arrow-right2`, `arrow-up`, `refresh`, `restart`, `sort-v` | — |
| arrows-action | `logout` | — |
| building | — | `building` |
| business | `chart-bar-trend-up`, `chart-square` | `chart-bar-trend-up` |
| devices | `cpu`, `printer` | `cpu` |
| files | — | `file-send` |
| folders | `folder`, `folder-files` | `folder-files` |
| messages | — | `inbox-in` |
| newicons | `arrow-swap-horizontal`, `document-download`, `document-text`, `edit2`, `element4`, `hierarchy`, `receipt-search`, `sidebar-left2`, `sidebar-right2` | `element4` |
| notes | `clipboard-list` | `clipboard-check`, `clipboard-list` |
| notifications | `bell`, `notification` | — |
| school | `book-open` | `book-open` |
| search | `search`, `search4` | `search4` |
| security | `eye`, `eye-off`, `key`, `shield-user` | `key` |
| settings | `tuning4` | — |
| time | `calendar`, `clock-circle` | — |
| ui | `copy`, `download3`, `home`, `info-circle`, `menu`, `plus`, `x` | — |
| users | `user`, `user-circle`, `users`, `users3` | `user`, `user-circle`, `users3` |
