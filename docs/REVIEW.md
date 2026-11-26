# 코드 리뷰 — 2026-11-12

사용자 요청: 「디렉토리 구조 및 모듈화 상태, 버그 여부 한번 싹 리뷰하고 가자」.
범위: `src` · `bin` · `web` · `test` 전체. 커밋: `de0507a`(버그) · `0ba3819`(구조 1단계 · 폴더) · 구조 2단계(모듈 나누기 · 이 문서).

## 1. 고친 버그

| # | 증상 | 원인 | 고침 | 시험 |
|---|---|---|---|---|
| 1 | `/clear` · 새 대화 직후 첫 메시지가 Fable 한도에 걸리면 자동 전환이 안 됨 | 새 기록 파일의 첫 읽기는 요약만 만들고 새 줄로 넘기지 않았다 | 지금도 막고 있고 아직 모르는 한도면 새 줄로 넘김 · 지난 한도는 무시 (`engine/records.js` `catchInitialLimit`) | `auto.test.js` |
| 2 | 래퍼 등록 순간 프로세스 조회(PowerShell)가 실패하면 다음 재시작까지 래퍼 탭이 「기존 탭」으로 보임 | 시작 시각 없이 등록하고 다시 묻지 않았다 | 점검마다 다시 읽음 (`engine/wrappers.js` `retryAdopt`) | `review.test.js` |
| 3 | 래퍼가 다시 띄울 때 탭 제목이 슬롯 id(`main` · `wt1`)로 바뀜 | 실행 계획에 이름이 없었다 | 계획에 `title` (`claude/launchplan.js` · `bin/tab.js`) | `review.test.js` |
| 4 | 빼기 · 세션도 종료에서 끄기가 실패하면 예외가 새고 종료 의도가 남음 (나중에 그 탭이 엉뚱하게 닫힐 수 있음) | 끄기 실패를 받지 않았다 | 의도를 거두고 실패로 답함 · 목록에서도 빼지 않음 | `review.test.js` |
| 5 | 재시작 한 시간 횟수 제한 경고가 처음 한 번만 나옴 | 경고 키가 고정 | 한 시간에 한 번씩 | `review.test.js` |
| 6 | 공백 정리 · 토큰 글자 정규식이 틀림 (`/s+/` · `/.0$/`) | 셸 heredoc 이 역슬래시를 먹었다 | 고침 · 역슬래시가 든 코드는 heredoc 으로 쓰지 않는다 | — |
| 7 | 로그 「더 보기」에서 같은 밀리초에 쓴 이벤트가 페이지 경계에서 빠짐 | 커서가 시각(ms)뿐이었다 | 커서 = 시각 + 번호 (`lib/store.js` · `server/api.js` · 화면 `web/js/api.js`) | `store.test.js` |
| 8 | (미리 막음) 처리 결과에 화면용 `status` 글자가 있으면 HTTP 상태 코드로 오인해 500 | 결과의 `status` 가 참이면 상태 코드로 봤다 | 숫자이고 `body` 가 있을 때만 (`server/http.js` `isReply`) | `http.test.js` |
| 9 | 슬롯 설정 저장이 실패해도 메모리의 슬롯 목록은 바뀜 | 저장 전에 배열을 고쳤다 | 사본을 저장한 뒤 바꿈 (`engine/slot-actions.js`) | — |
| 10 | SPEC 17 의 실행 명령에 역슬래시가 빠짐 (`srcdaemon.js`) | 6 과 같음 | 문서 고침 | — |

보안 확인: 화면에 넣는 값은 모두 `esc()` 를 거친다 (XSS 없음). 끄기 · 콘솔 입력 · 외부 노출 규칙은 `test/safety.test.js` 가 그대로 지킨다.

## 2. 구조

### 리뷰 전
- `src` 아래 파일 22개가 한 폴더
- `monitor.js` 960줄: 점검 루프 + 래퍼 API + 대시보드 동작 + 기존 탭 교체 + 셸 + 답 대기 + 작업 명령 + 업데이트 + 화면 상태가 한 클래스
- `restarter.js` 가 재시작 대기열과 「끄기 전 확인 · 끄기」를 같이 가짐
- 환경 변수 정리(`cleanEnv`)가 `launchplan.js` 에 · 모델 이름표가 네 곳(monitor · tab.js · mode.js · models.js 는 안 씀)
- 아래 층이 위 층에 기댐: `claude/launchplan.js` · `win/launcher.js` → `engine/slots.js`
- 쓰지 않는 설정 값 `transcriptTailBytes` · 아무 데서도 안 쓰는 export 30개쯤

### 리뷰 후
- 층별 폴더와 의존 방향 — 기준은 **`src/README.md`** (파일마다 하는 일 · 「어디를 고치나」)
- `test/structure.test.js` 가 지킨다: 의존 방향 · require 고리 없음 · 파일 하나 500줄까지 · README 에 모든 파일
- `engine/monitor.js` 960 → 332줄: 점검 루프 · 화면용 묶음 · 밖에서 부르는 것(API 가 쓰는 메서드)만. 일은 기능 모듈이 한다
  - `records.js` 기록 · 한도 감지 · `wrappers.js` 래퍼 · `slot-actions.js` 슬롯 동작 · `cutover.js` 교체 · `shells.js` 셸 · `asks.js` 답 대기 · `commands.js` 작업 명령 · `updates.js` 업데이트 · `views.js` 화면 상태
- 끄기는 `win/kill.js` 한 곳 (확인 함수 3개 + `killTree` + `exitZero`) · `restarter.js` 는 대기열만
- `slots.js` 를 `src` 바로 아래로 (모든 층이 쓰는 관리 목록)
- 공용으로 뺌: `lib/env.js` (`cleanEnv`) · `lib/format.js` (`dur` · `kTok`) · `claude/models.js` `FAMILY_LABEL` · `claude/launchspec.js` `launchText`
- 화면 상태(`views.js`)는 값만 받아 값만 돌려준다 → 상태 이름 우선순위 · 래퍼 판별 · 적용 대기를 단위 시험 (`views.test.js`)
- export 는 다른 파일이나 시험이 쓰는 것만

### 바뀌지 않은 것
API · 화면 · 상태 파일 형식 · 동작. 실제 세션 데이터의 **복사본**으로 옛 코드(`0ba3819`)와 새 코드를 같이 점검해(dry-run · 저장 · 끄기 · 입력 · 띄우기 없음) 화면 상태가 3번 모두 같음을 확인했다 (슬롯 8개).

## 3. 2차 정리 (같은 날 · 사용자: 「지금은 프로젝트 퀄리티업이 기능개발보다 우선」)

| 커밋 | 한 일 | 같음을 어떻게 확인했나 |
|---|---|---|
| `ca1331d` | `web/app.js` 1176줄 → ES 모듈 12개 (`web/js` · 빌드 없음): state · fmt · api · frame · dialogs · actions · events · main · screens(세션 · 폴더 · 로그 · 설정). 클릭 처리 안에 있던 확인 창들을 이름 있는 동작으로 | 같은 가짜 데이터로 옛 화면과 새 화면을 66개 시나리오(폰 · PC · 창 · 메뉴 · 키 · 고르기 칸)에서 다뤄 DOM · 포커스 · 주소 · 테마가 모두 같음. 새 화면은 실제 서버 코드(STATIC · CSP · MIME)로 서빙. 운영 반영 뒤 폰 · PC · 다크 화면 오류 없음 |
| `52e7347` | `claude/transcripts.js` 459줄 → `projects.js`(기록 파일 찾기) · `transcript-lines.js`(줄 분류 · 요약 · 값만 · 형식이 바뀌면 고칠 곳) · `transcripts.js`(따라 읽기 · 168줄). `normDir` 두 벌 → `lib/paths.js` | 실제 기록 파일로 옛 코드와 비교: 이어 읽기 · 처음 읽기(끝에서 거꾸로) 모두 화면 상태 같음 |
| `1cc41bb` | **시험의 안전 빈틈**: 몇몇 시험이 Monitor 를 만들 때 끄기 · 콘솔 입력 · 탭 띄우기 · 프로세스 조회를 넘기지 않아, 조건이 맞으면 실제 taskkill 이 가짜 pid 에 돌 수 있는 구조였다 (지금 시험들은 그 경로에 닿지 않았음). `test/kit.js` makeMonitor 가 바깥 함수를 모두 가짜로 채우고, 8개 시험 파일의 중복 준비 코드를 이것으로 | 안전 시험: 시험 파일의 `new Monitor(` 금지 · 시험의 Restarter 는 kill · endZero 필수 · Monitor 에 새 인자가 생기면 바깥 함수인지 분류하게. 위반 파일을 넣어 잡는 것을 확인 |
| `94f1acd` | 사람이 읽는 `README.md` (어디에 무엇이 · 명령 · 운영 반영 절차 · 시험 규칙) · CLAUDE.md 읽을 것에 코드 지도 · WORKPLAN 진행 기록 | — |
| (이 커밋) | 화면 비교 도구를 저장소로: `tools/ui-compare/` (꾸민 데이터 · 66개 시나리오 · 옛 화면은 정적 서버 · 지금 화면은 실제 서버 코드). Edge 다루는 코드는 `tools/edge.js` 하나 (`tools/shot.js`도 이것으로) | 꾸민 데이터로 다시: 나누기 전 `app.js` 화면과 지금 모듈 화면 66개 모두 같음 · 모든 단계가 누를 요소를 찾음 |

| (이 커밋) | **시험이 없던 곳 채움** (Node 내장 커버리지로 찾음): 대시보드 슬롯 동작(설정 · 재시작 요청 · 빼기 · 폴더 추가 · 빠진 세션 띄우기)이 Monitor 수준에서 한 번도 시험되지 않았다 — API 시험은 가짜 monitor 를 썼다. 데몬 단일 실행 잠금 · 상태 파일 읽기 · API 로그 · 폴더 읽기도 | 새 시험 13개가 모두 처음부터 통과 (동작은 설계대로). 줄 커버리지 90.2% → 93.7% · `slot-actions.js` 43% → 100% · `state.js` 74% → 100% · `api.js` 85% → 96%. 남은 곳은 `daemon.js` start · main (포트 · 타이머를 여는 통합 부분) |

시험: 182 → 200개. 화면 모듈도 구조 시험(고리 없음 · 500줄 · 그리는 모듈은 서버 · 동작을 모름)과 파일 목록 시험(모든 import 가 STATIC 에 있음)을 받는다.

## 4. 남은 제안 (이번에 안 함)
- 기능 모듈이 monitor 객체(`m`)를 통째로 받는다. 무엇을 쓰는지는 각 생성자 주석에 적어 두었다. 더 커지면 필요한 것만 넘기는 방식으로
- 트레이 아이콘 (WORKPLAN Phase 9 · 작업 스케줄러 등록이라 승인 필요)

## 5. 검증 (1차)
- `npm test` 168 → 182개 통과 (새 시험: 화면 상태 6 · 구조 5 · 로그 커서 1 · 응답 형식 1 · 그 밖)
- 실제 데이터 비교: 위 「바뀌지 않은 것」
- 운영 반영 2026-11-12 10:07 KST: 대기 중인 재시작 · 교체가 없는 것을 보고 데몬만 다시 띄움 (`Stop-ScheduledTask` → `Start-ScheduledTask` · 세션 탭은 그대로). 슬롯 8개 모두 래퍼 탭 · 상태 그대로 · 경고 없음 · `띄우기 안 함 · 같은 로그인` · 업데이트 확인 2.1.322(최신) · 로그 더 보기 커서 동작 확인
