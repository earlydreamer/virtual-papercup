# 버추얼 종이컵 — 디자인 시스템 (Halogen Night Dashboard)

야간 운전석 컵 홀더의 종이컵과 가로등 할로겐 빛, 차가운 계기판 수위 표시를 기준으로 구성한 UI 규격입니다. 어두운 대시보드 배경 위에서 주요 행동은 할로겐 앰버로, 물과 센서 상태는 워터 시안으로 분리해 혼동을 줄입니다.

모든 색상은 WCAG 2.1 AA 기준(일반 텍스트 4.5:1 이상, 비텍스트 UI 3.0:1 이상)과 WCAG 3.0 APCA 기준(본문 |Lc| 60 이상, 제목 |Lc| 75 이상)을 충족하도록 검증했습니다.

## Tokens — Colors

### 표면과 잉크

| 역할 | 토큰 | 다크 값 (기본) | 라이트 값 | 사용처 |
|---|---|---:|---:|---|
| 캔버스 배경 | `--surface-canvas` | `#08090c` | `#f4f1ea` | 앱 루트, 2D 캔버스 배경, Android 시스템 바 |
| 드로어·시트 표면 | `--surface-panel` | `#0e1015` | `#eeeadf` | 설정 다이얼로그 배경, 슬라이더 썸 내부 |
| 오버레이 카드 | `--surface-card` | `#12141a` | `#fbfaf6` | 타이틀·기준 설정·결과 카드 |
| 설정 그룹 카드 | `--surface-group` | `#171a22` | `#fbfaf6` | `.settings-group`, 도움말 아코디언 |
| 오목 트랙·셀 | `--surface-well` | `#0b0d12` | `#e6e1d5` | `.segmented` 트랙, 결과 그리드, 보조 버튼 |
| 선택·상승 표면 | `--surface-elevated` | `#232834` | `#ffffff` | `.segmented__thumb`, 누름 상태 보조 버튼 |
| 글래스 계기판 | `--surface-glass` | `rgba(18, 20, 26, 0.84)` | `rgba(251, 250, 246, 0.90)` | `.chip`, `.stats`, `.settings-trigger`, `.water-shortcut` |
| 주 텍스트 | `--ink-primary` | `#f2efe9` | `#17191d` | 제목, 지표 수치, 선택된 세그먼트 레이블 |
| 보조 텍스트 | `--ink-secondary` | `#d6d1c7` | `#31353d` | 소개 문구, 고스트 버튼, 상태 칩 |
| 설명 텍스트 | `--ink-muted` | `#c4bfb5` | `#50545d` | 힌트, 토글 부설명, 비선택 세그먼트 |
| 미세 라벨 | `--ink-subtle` | `#b9b4aa` | `#595d66` | HUD 항목명, 슬라이더 눈금, 버전 |

### 경계선·할로겐·워터·경고

| 역할 | 토큰 | 다크 값 (기본) | 라이트 값 | 사용처 |
|---|---|---:|---:|---|
| 내부 구분선 | `--hairline` | `rgba(242, 239, 233, 0.08)` | `rgba(23, 25, 29, 0.08)` | 카드 내부 행 구분선, HUD `.stat` 세로선 |
| 카드 외곽선 | `--border-surface` | `rgba(242, 239, 233, 0.13)` | `rgba(42, 34, 22, 0.10)` | 카드, 그룹 박스, 글래스 HUD 테두리 |
| 림 하이라이트 | `--rim-highlight` | `rgba(240, 179, 84, 0.18)` | `rgba(166, 90, 0, 0.14)` | 상단 `inset 0 1px 0` 반사선 |
| 세그먼트 썸 경계 | `--seg-thumb-border` | `#b28742` | `#6d6a62` | 선택 세그먼트 썸 외곽선(3:1 이상) |
| 컨트롤 경계 | `--border-control` | `#6c727e` | `#75726a` | 보조 버튼(`.btn--ghost`, `.setting-button`), 글래스 액션(`.settings-trigger`, `.water-shortcut`) 외곽선(3:1 이상) |
| 스위치 OFF | `--switch-off-border` | `#767b87` | `#6d6b64` | 비활성 스위치 외곽선(4:1 이상) |
| 슬라이더 비활성 트랙 | `--slider-track-off` | `#626875` | `#8c887e` | 슬라이더 채움 바깥 구간, 진행 트랙 |
| 할로겐 강조 배경 | `--halogen` | `#f0b354` | `#a65a00` | 다크 주요 CTA, 안전 카드 좌측 바 |
| 할로겐 강조 전경 | `--halogen-fg` | `#1a1103` | `#ffffff` | 다크 주요 CTA 텍스트 |
| 주요 CTA 배경 | `--cta-bg` | `#f0b354` | `#1c1f26` | `.btn--primary` 배경 |
| 주요 CTA 전경 | `--cta-fg` | `#1a1103` | `#f7eedc` | `.btn--primary` 텍스트 |
| 할로겐 강조 텍스트 | `--halogen-text` | `#f4c16f` | `#8f4d00` | `.eyebrow`, 설정 섹션 제목, 톱니 아이콘 |
| 안전 카드 표면 | `--halogen-surface` | `rgba(240, 179, 84, 0.10)` | `#faf0d7` | `.safety-card` 배경 |
| 워터 강조 | `--water` | `#63d2f3` | `#00678c` | 스위치 ON, 슬라이더 채움, 포커스 링, 활성 LED |
| 워터 전경 | `--water-fg` | `#031e29` | `#ffffff` | 활성 스위치 노브 |
| 워터 텍스트·아이콘 | `--water-text` | `#72d9f7` | `#006184` | 슬라이더 출력, FPS 뱃지, 완료 뱃지 텍스트 |
| 위험·넘침 전경 | `--danger-fg` | `#ffa3a3` | `#a11b22` | `.btn--danger`, 넘침 뱃지 및 수치 |
| 위험 배경 | `--danger-bg` | `rgba(255, 107, 107, 0.15)` | `#fbeaea` | `.btn--danger`, 넘침 셀 배경 |

### 3D/2D 캔버스 조응 색상

- 2D 캔버스 배경(`src/render.ts`): 다크 `#08090c` 상단에 할로겐 방사광(`rgba(240, 179, 84, 0.10)`), 라이트 `#ede9e0`.
- 3D 캔버스 배경(`src/render-3d.ts`): 다크 `#0c0f14` 바닥 `#14181f` 및 할로겐 주광(`#fff1d8`, intensity 2.2), 라이트 `#e8e4db` 바닥 `#d5cfc2`.
- 기울기 게이지(`drawGauge`)와 수평계(`drawLevelDial`): 안정 `--water`, 주의 `--halogen`, 위험 `--danger`.

## Tokens — Typography

기본 폰트 스택은 `-apple-system, BlinkMacSystemFont, 'Pretendard', 'Apple SD Gothic Neo', 'Malgun Gothic', system-ui, sans-serif`를 사용합니다. 모든 수치 표시(`.stat strong`, `.resultGrid__cell strong`, `.range-label output`, `.fps-badge`, `.range-ticks`, `.title-version`)에는 `font-variant-numeric: tabular-nums`를 적용합니다. 최소 본문·라벨 글꼴 크기는 12px입니다.

| 토큰 | 크기 | 굵기 | 자간·행간 | 사용처 |
|---|---:|---:|---|---|
| `--text-2xl` | `28px` | `700` | `-0.025em` | 타이틀 제목 |
| `--text-xl` | `24px` | `700` | `-0.03em` | 설정 패널 제목, 결과 제목 |
| `result metric` | `23px` | `700` | `-0.02em` | 결과 그리드 4칸 수치 |
| `--text-lg` | `20px` | `700` | 기본 | 물 높이 출력값(`#fillLabel`) |
| `hud metric` | `18px` | `650` | `-0.01em` | HUD 물·넘침·경과 수치 |
| `--text-md` | `15px` | `650` | 기본 | `.btn` 기본 버튼 |
| `--text-base` | `14px` | `400~550` | `1.5~1.6` | 설정 항목 라벨, 종료 버튼 |
| `--text-sm` | `13px` | `400~650` | `1.52~1.75` | 카드 부제목, 세그먼트 항목, 안전 경고 |
| `--text-xs` | `12px` | `400~650` | `1.5~1.65` | 섹션 헤더, 힌트, 아이브로우, 눈금, 뱃지 |

## Tokens — Spacing & Shapes

- 간격 스케일: `--space-1` `4px`, `--space-2` `8px`, `--space-3` `12px`, `--space-4` `16px`, `--space-5` `20px`, `--space-6` `24px`, `--space-7` `28px`, `--space-8` `32px`.
- 모서리 곡률:
  - `--radius-sm` `8px`: 아코디언 `<summary>` 하이라이트
  - `--radius-md` `12px`: `.segmented`, `.safety-card`, `.setting-button`, `.graphics-notice`
  - `--radius-lg` `14px`: `.btn`, `.water-shortcut`, `.resultGrid__cell`
  - `--radius-xl` `18px`: `.settings-group`, `.settings-help`, `.levelBox`
  - `--radius-2xl` `24px`: `.card`, 모바일 바텀시트 상단 모서리
  - `--radius-pill` `999px`: `.settings-trigger`, `.chip`, `.fps-badge`, `.result-badge`, 스위치
- 모든 대화형 요소는 최소 `44px` 이상 높이를 유지하며(`.segmented__item` `44px`, `.btn` `50px`, `.water-shortcut`/`#btnStop` `48px`), 포인터 조작 중에는 불필요한 포커스 외곽선을 숨기고 키보드 탐색(`:focus-visible`) 시 `--water` 2px 외곽선을 표시합니다.

## Components

- **Primary Action (`.btn--primary`)**: 화면당 핵심 행동(시작, 다시 시작, 설정 닫기)에만 `--cta-bg`와 `--cta-fg`를 사용합니다. 다크에서는 할로겐 앰버(`#f0b354`), 라이트에서는 대시보드 차콜(`#1c1f26` 위 할로겐 크림 `#f7eedc`)을 사용해 명암비와 시인성을 확보합니다.
- **Ghost Action (`.btn--ghost`) / Destructive (`.btn--danger`)**: 보조 이동은 중립 `--ghost-bg`, 측정 종료는 `--danger-bg` + `--danger-fg` + `--danger-border`를 사용합니다.
- **Segmented Control (`.segmented`, `src/segmented-control.ts`)**: 2~3개 선택지(테마, 그래픽 모드, 3D 선명도, 프레임 제한)에 사용합니다. `role="radiogroup"`과 `role="radio"`, roving `tabIndex`, 좌우 화살표·`Home`·`End` 순환 탐색을 지원하며 `.segmented__thumb`가 선택 위치로 이동합니다.
- **Settings Group Card (`.settings-group`)**: 섹션 `h3` 아래 항목을 인셋 카드로 묶고 행 사이를 `--hairline` 1px로 나눕니다.
- **Toggle Switch (`.setting-toggle`) / Slider (`#fill`)**: 켜짐 상태와 실시간 수치(물 높이, 안정도 진행 바)에는 `--water`를 적용하고, 슬라이더 아래에 `30% · 60% · 92%` 눈금을 함께 표시합니다.
- **Safety Card (`.safety-card`)**: `::before` `3.5px` `--halogen` 좌측 직선 바, `--halogen-surface` 배경, 인라인 SVG 경고 아이콘으로 야간 주행 화면과 대비를 맞춥니다.
- **Overlay Cards (`#cardLevel`, `#cardResult`)**: 3단 접지·확산 그림자(`--card-shadow`)와 반투명 블러(`--overlay-bg`, `--overlay-glow`) 위에 안착시킵니다.
- **HUD & Bottom Bar**: 좌측 상태 칩·설정 알약 버튼과 우측 3열 `.stats` 패널에 `--surface-glass` + `backdrop-filter: blur(12px)`를 적용하고, 하단 `.water-shortcut`과 `#btnStop`을 높이 `48px` · 곡률 `14px`로 통일합니다. 비주행 상태에서는 `.hud`를 숨겨 오버레이 뒤에 얼룩이 비치지 않게 유지합니다.
- **측정 시작 알림 토스트 (`.run-toast`, `.run-toast__pill`)**: 측정 시작(`beginRunning`) 시 1회 표시되는 시각 전용(`aria-hidden="true"`) 글래스 알약으로 `--surface-glass`, `--water-border`, `--water` 점으로 구성하며, 좁은 화면에서는 `#gauge` 왼쪽에 맞춰 HUD·게이지·하단 바와 겹치지 않게 배치합니다.
- **Result Card (`#cardResult`)**: 상단에 상태 뱃지(`.result-badge`, 무사고 시 `완벽한 주행`, 넘침 시 `넘침 N회`)를 두고 첫 셀(`.resultGrid__cell--primary`)에 동일 의미 색을 반영합니다.

## Layout

- **타이틀 화면(모바일·데스크톱 공통)**: 떠 있는 모달 카드 테두리와 블러 분리감을 없애고 `--surface-canvas` 전체를 쓰는 단일 시네마틱 히어로 레이아웃을 사용합니다. 상단 풀폭 히어로 사진은 7단계 지수 커브 `--hero-fade` 그라디언트로 배경색(다크 `#08090c`, 라이트 `#f4f1ea`)에 용해되며 중앙 콘텐츠 컬럼(`max-width: 460px`)으로 이어집니다.
- 데스크톱·태블릿(`min-width: 601px`): 타이틀 히어로 높이 `clamp(300px, 48vh, 450px)`, 설정 패널은 우측 폭 `min(420px, 100%)` 드로어로 엽니다.
- 모바일(`max-width: 600px`): 타이틀 히어로 높이 `clamp(270px, 43vh, 380px)`, 설정 패널은 화면 높이 `88dvh` 하단 시트로 전환하며 상단 드래그 핸들을 표시합니다. 높이가 `520px` 이하인 가로 화면에서는 `100dvh` 전체 높이로 엽니다.
- HUD와 하단 제어 바, 우측 상단·하단 요소는 `env(safe-area-inset-*)` 여백을 반영합니다.
- 모바일 저장소의 개인정보처리방침·지원 로그 아코디언은 `mobile-ui.css`에서 `--surface-group`, `--border-surface`, `--ink-*` 토큰을 상속해 일체감을 유지합니다.

## Do's and Don'ts

- **주요 행동에만 CTA 토큰 적용**: 한 카드에서 두 개 이상의 버튼에 `--cta-bg`를 쓰지 않습니다.
- **물·센서와 경고 색 분리**: 수위·활성 토글·진행 바에는 `--water`를, 위험과 넘침 알림에만 `--danger-*`를 사용합니다.
- **구형 WebView 호환 유지**: Android WebView(Play 스토어로 갱신된 Chromium 기반)와 iOS 12 WebKit 호환을 위해 CSS 중첩 문법, `color-mix()`, `@starting-style`을 사용하지 않습니다. `max()` 여백과 `clamp()` 높이에는 앞줄에 고정/뷰포트 폴백을 두고, iOS 12 `flex gap` 보완은 모바일 `ios-legacy/iphone5s.css`에 유지합니다.
- **하드코딩 색상 금지**: `style.css`와 모바일 확장 CSS에 임의의 16진 색상이나 RGBA 값을 직접 넣지 않고 시맨틱 토큰을 참조합니다.
- **옵션 3D 마크업 계약 유지**: `#renderMode`의 3D 선택 버튼은 `<button class="segmented__item" type="button" role="radio" value="3d" ...>3D 입체</button>` 한 줄 구조를 유지해 iOS 12 2D 전용 빌드의 제거 정규식이 정상 동작하게 합니다.

## Agent Prompt Guide

새로운 화면, 모달, 설정 항목을 추가할 때는 `src/style.css` 상단의 1·2계층 토큰만 참조해 라이트·다크 테마가 자동으로 동시 반영되게 구성하세요. 2~3개 선택지는 네이티브 `<select>` 대신 `.segmented`와 `createSegmentedControl()`을 사용해 WAI-ARIA 라디오 그룹 계약을 유지하세요. CSS를 수정한 뒤에는 다크·라이트 실제 렌더링 대비(WCAG 2.1 AA + APCA)와 고대비(`forced-colors: active`) 규칙이 함께 통과하는지 확인하세요.

## Open questions

- iOS 12 Safari나 저사양 Android WebView에서 `backdrop-filter: blur(12px)`가 무시되더라도 `--surface-glass` 알파(다크 0.84, 라이트 0.90)로 가독성을 유지합니다. 추후 저사양 기기 프로파일링에 따라 블러 반경 축소 여부를 검토할 수 있습니다.
