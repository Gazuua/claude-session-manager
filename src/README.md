# src — 코드 지도

데몬(`daemon.js`) 하나와 탭에서 claude 를 띄우는 프로그램(`../bin/tab.js`)이 이 코드를 쓴다. 시험은 `../test/`.
탭의 첫 프로세스는 보통 PowerShell 7 이고(셸 탭 · `../bin/tab.ps1`), `tab.js`는 claude 를 띄우기 직전 · 끝난 직후에만 돈다 (`--step` · claude 는 셸이 바로 띄운다). PowerShell 7 이 없거나 `tabHost: wrapper`면 `tab.js`가 첫 프로세스다(래퍼 탭 · SPEC 10).
화면은 `../web/`(정적 파일): 빌드 없이 ES 모듈(`../web/js/` · 모듈 지도는 `../web/js/main.js` 머리). 그리는 모듈(`screens/` · `dialogs` · `fmt` · `state`)은 서버 · 동작 · 이벤트에 기대지 않는다 (`test/structure.test.js`).
기획은 `../docs/SPEC.md`(버전 이력 `../docs/SPEC-HISTORY.md`), 실제 데이터 형식은 `../docs/FINDINGS.md`, 리뷰 기록은 `../docs/REVIEW.md`.

## 층과 의존 방향

아래 층은 위 층을 모른다. `test/structure.test.js`가 지킨다 (고리 없음 · 파일 하나 500줄 · 32,000자까지 — `bin` 의 `.ps1` · `.cs` 와 `web/js` 도 · 이 문서에 모든 파일).

```
daemon.js · bin/tab.js      묶는 곳 (무엇이든 쓴다)
  ├─ server/                HTTP · API · 접근 검사      → lib · config · slots   (engine 은 monitor 객체로 받는다)
  └─ engine/                감시 · 판단 · 동작          → claude · win · lib · config · slots
       ├─ claude/           Claude Code 파일 · 명령     → win · lib · config · slots
       └─ win/              Windows 프로세스 · 터미널    → claude · lib · config · slots
            config.js · slots.js   설정 · 관리 목록      → lib
              lib/                 일반 도구            → (node 모듈만)
```

`claude/`와 `win/`은 같은 층(바깥과 닿는 곳)이라 서로 쓸 수 있다. 위 층(engine · server)은 쓰지 않는다.

## 위험한 일을 하는 곳 (여기 말고는 없다)

| 일 | 파일 | 지키는 시험 |
|---|---|---|
| 프로세스 끄기 (taskkill · 종료 코드 0) | `win/kill.js` (종료 코드 0 은 `win/native/exit-zero.js` 가 한다) — 끄기 직전 대상 확인(pid · 시작 시각 · cwd · 이름 · 부모)도 여기 · 백그라운드로 넘어간 대화는 끄지 않고 Claude Code 에 멈추게 한다 (`claude/jobs.js` — 멈출 대상 확인은 여기) | `test/safety.test.js` · `test/background.test.js` |
| Tortoise 아이콘 캐시 끄기 (폴더를 쥐고 있다 · 탐색기가 다시 띄운다) | `../bin/move-workspace.js` — 사람이 부르는 옮기기 도구에서만 · 데몬은 쓰지 않는다 | `test/safety.test.js` |
| 세션 탭 콘솔에 입력 (작업 명령 · 셸 탭 깨우는 키) | `win/console-input.js` (쓰는 것은 `win/native/console.js`) — 대상 탭(셸 · 래퍼) 확인도 여기 | `test/safety.test.js` |
| 외부 노출 | 없음. `server/http.js`는 127.0.0.1 에만 · tailscale serve 는 사람이 설정 | `test/safety.test.js` · `test/security.test.js` |
| 밖으로 보내기 (폰 알림) | `lib/webpush.js` — 정해 둔 푸시 서버(FCM · Mozilla · WNS · Apple)로만 · 내용은 그 기기만 풀 수 있게 암호화 | `test/webpush.test.js` |

`win/native/`는 Windows 함수를 바로 부른다 (`node:ffi`). 잘못되면 프로세스째 죽으므로 **데몬은 읽지 않는다** — `bin/win-helper.js`(늘 떠 있음 · 읽기와 탭)와 `bin/win-once.js`(한 번 하고 끝남 · 콘솔 입력 · 종료 코드 0) 프로세스만 (`test/structure.test.js`). 부르는 함수의 목록은 `test/helper.test.js`가 지킨다 (늘 떠 있는 쪽은 끄기 · 입력 · 쓰기 · 바깥 연결 없음).

`process.kill`은 신호 0(살아 있는지)으로만 쓴다. 셸을 거치는 실행(`exec` · `shell: true`)은 쓰지 않는다.

## 파일

### 묶는 곳
| 파일 | 하는 일 |
|---|---|
| `daemon.js` | 진입점: 설정 · 잠금 · 부모(작업 스케줄러) 감시 · HTTP · 첫 점검 · 기동 때 띄우기 · 점검 루프 (주기 + 세션 목록 폴더가 바뀌면 바로) — 이 차례대로 (SPEC 17 · 잠금 뒤에 실패하면 띄운 것을 거두고 잠금을 놓고 끝냄 · 다 뜨기 전에 받은 데몬 끄기는 다 뜬 뒤에) |
| `config.js` | 설정 읽기 · 검사 (틀리면 뜨지 않음 · SPEC 16) |
| `slots.js` | 관리 슬롯 목록 `data/slots.json` · 폴더 후보 · `slotPath` |

### lib/ — 일반 도구
| 파일 | 하는 일 |
|---|---|
| `lib/store.js` | 파일 저장(임시 파일 → 이름 바꾸기) · 이벤트 로그 (못 써도 던지지 않고 세어 두었다가 「로그 쓰기 실패」 한 줄) · 토큰 |
| `lib/schedule.js` | 시간대 계산 · 주간 초기화 시각 · 복귀 시각 · 현지 날짜 · 그날 0시 |
| `lib/env.js` | claude 에 넘길 환경 변수 정리 (세션 변수 빼기) |
| `lib/term.js` | 터미널 모드 되돌리기 글 — 강제로 끝난 claude 가 켜 둔 마우스 추적 · 포커스 알림 · 키보드 확장 해제 (`bin/tab.js` · 손으로 띄운 claude 를 끈 뒤 데몬 `win/console-input.js`) |
| `lib/format.js` | 로그 글자: 걸린 시간 · 토큰 수 |
| `lib/limits.js` | 계정 한도 (세션 · 주간 · Fable): 한도 오류가 어느 한도인지 · 풀렸는지 (초기화 시각 · 그 뒤의 응답) · 지금 걸려 있는 한도들 (값만 받아 값만 돌려줌 · SPEC 7.5) |
| `lib/paths.js` | 경로 비교 `normDir` (같은 폴더인지) · 슬롯 폴더 값의 모양 검사 `dirParts` · `normRel` (워크스페이스 기준 상대 경로 · 6단계까지 — 설정 · 슬롯 목록 · 대시보드가 같이 쓴다) |
| `lib/webpush.js` | Web Push 보내기: 내용 암호화(RFC 8291) · VAPID 서명(RFC 8292) · 정해 둔 푸시 서버 주소만 |
| `lib/git.js` | git 상태 읽기 (브랜치 · 앞뒤 커밋 · 바뀐 파일 수) · 오늘 만든 커밋 수 (reflog · 제목 앞 20칸만 — 18칸이면 첫 커밋이 빠졌다) — 인덱스 잠금을 안 잡고 저장소 설정의 프로그램(fsmonitor · clean · smudge 필터 · 서명 확인)을 안 띄움 · 파일 이름은 안 받음 · 그 파일을 git 이 무시하는지 (`gitIgnores` — 압축 훅을 넣어도 되는 폴더인지) |
| `lib/pcstat.js` | 이 PC 의 CPU · 메모리 · 디스크 (node 값만 · 1초마다 표본) · 지난 1시간 (30초 칸) · 메모리가 높은 채로 이어진 시각 — 계기판 · 자원 화면 |
| `lib/proctree.js` | 프로세스 표 셈: 뿌리 아래 프로세스 모으기 · 두 표 사이의 CPU · 이름으로 묶기 (값만) |
| `lib/woff2.js` | WOFF2 → TrueType (Brotli · glyf/loca 되돌리기) — PC 트레이 알림 창이 화면 글꼴을 쓰게 (`bin/tray-font.js`) |

### claude/ — Claude Code 를 아는 곳
| 파일 | 하는 일 |
|---|---|
| `claude/registry.js` | 세션 목록 `~/.claude/sessions/<pid>.json` 읽기 · 생존 확인 · 슬롯 짝짓기 (탭의 세션 · 그 대화가 백그라운드로 넘어간 것 — 미리 띄워 둔 빈 세션 · 따로 시킨 작업은 아니다) · 그 폴더 지켜보기 (바뀌면 알림) · 못 읽은 파일은 이어질 때만 |
| `claude/projects.js` | 기록 파일 찾기 `~/.claude/projects` (sessionId · 폴더의 최근 대화 — 기록 폴더 하나를 여러 폴더가 같이 쓸 수 있어 파일마다 앞부분의 cwd 를 견준다 · 옮긴 폴더의 기록은 기록 폴더 이름으로) · 이어 갈 대화 (백그라운드로 넘어가 이어진 쪽을 따라간다 — 기록 끝의 표지만 본다) |
| `claude/transcript-lines.js` | 기록 한 줄 → 작은 기록 → 요약 · 한도 판정 (값만 · **기록 형식이 바뀌면 고칠 곳**) · 모델에 요청을 보낸 줄인가(`isRequest` — 파싱하지 않는다) |
| `claude/transcripts.js` | 기록(jsonl) 따라 읽기: 처음엔 끝에서 거꾸로 · 그다음엔 새 줄만 (대화 내용은 안 읽음) · 버전마다 형식 점검 수 (표지가 맞는 줄 없이 표지 없는 대화 줄이 2000줄 넘게 이어지면 못 읽은 응답 줄로 센다) · 오늘 한 일 처음 세기 |
| `claude/models.js` | 모델 이름표 (`FAMILY_LABEL` · 화면 이름 · 계열) |
| `claude/autowindow.js` | 자동 압축 기준 `auto`가 그 세션에서 실제로 몇 토큰인가 (40만 · 탭에서 `/autocompact`로 저장한 크기 · 옛 버전은 100만) |
| `claude/launchspec.js` | 실행 사양(모델 · effort · 자동 압축 · Ultracode) → claude 인자 (`--settings` 하나로 · effort 는 `--effort` 로만) · 로그 글자 |
| `claude/local-settings.js` | 세션 폴더의 `.claude/settings.local.json` — 자동 압축 · 쉴 때 압축 (Claude Code 가 바로 다시 읽어 떠 있는 동안 바뀐다 · 데몬이 다루는 키만) · 압축 훅 하나를 넣고 빼기 (`ensureHook` — 남의 훅은 그대로) |
| `claude/trust.js` | 그 폴더에서 폴더 신뢰 창이 뜨는가 (`~/.claude.json` 의 신뢰 값 · `.git` — 멈춘 까닭을 적을 때만) |
| `claude/launchplan.js` | 래퍼가 무엇을 실행할지 (이어서 · 새 대화 · 첫 입력) |
| `claude/probe.js` | Fable 이 풀렸는지 확인 (`claude -p` · `data/probe/`) |
| `claude/releases.js` | 최신 버전 확인 · `claude update` |
| `claude/usage.js` | 사용량 파일 읽기 (statusline 이 남긴 rate_limits · 5시간 · 주간 사용률 · 초기화 시각 · 그 값을 가진 세션 · 그 기록 시각만) |
| `claude/auth.js` | 로그인 상태 `claude auth status` (로그인했는지 · 끝나는 시각만) |
| `claude/jobs.js` | Claude Code 의 백그라운드 세션 멈추기 `claude stop <작업 번호>` (대화는 남는다 · 번호는 16진수 8자리만) |
| `claude/exec.js` | 데몬이 claude 를 부르는 한 곳 (Fable 확인 · 로그인 · 버전 · 업데이트) · `claudePath` 가 스크립트(`.cmd` · `.bat` · `.ps1`)면 부르지 않고 `NOT_EXE` (셸 없이 못 띄운다 · 확장자 없는 값은 부른다) — 규칙은 설정 검사 · 탭(`bin/tab.js`)과 하나 (`config.js` `isScriptPath`) |
| `claude/shell-cmd.js` | 백그라운드 셸 명령줄 읽기 · 비밀 가리기 |

### win/ — Windows 를 아는 곳
| 파일 | 하는 일 |
|---|---|
| `win/helper.js` | Windows 도우미의 창구: `bin/win-helper.js` 하나를 띄워 두고 한 줄 묻고 한 줄 받는다 (JSON) — 못 물으면 null · 죽으면 늦춰서 다시 · 세 번이면 알린다 (SPEC 14.17) |
| `win/once.js` | Windows 일 하나: `bin/win-once.js` 를 띄워 묻고 받는다 (50ms) — 탭에 글 · 키 · 슬래시 명령 · 터미널 모드 되돌리기 · 종료 코드 0 · PATH 읽기 |
| `win/native/console.js` | (한 번 하고 끝나는 프로세스 안에서만) 다른 탭의 콘솔에 붙어 글 · 키 · 슬래시 명령 (화면의 입력칸을 보고) · 터미널 모드 되돌리기 |
| `win/native/exit-zero.js` | (한 번 하고 끝나는 프로세스 안에서만) 기존 탭의 cmd 를 종료 코드 0 으로 |
| `win/native/registry.js` | (한 번 하고 끝나는 프로세스 안에서만) 레지스트리의 PATH 읽기 |
| `win/native/ffi.js` | (도우미 안에서만) Windows 함수 바로 부르기 — `node:ffi` 를 부르는 단 한 곳 |
| `win/native/process.js` | (도우미 안에서만) 프로세스 표 · 명령줄 읽기 |
| `win/native/counters.js` | (도우미 안에서만) GPU · 네트워크 성능 카운터 |
| `win/native/uia.js` | (도우미 안에서만) UI Automation — COM 을 메서드 자리 번호로 |
| `win/native/tabs.js` | (도우미 안에서만) 탭으로 가기 · 탭을 슬롯 순서대로 옮기기 (탭 메뉴의 정해진 두 항목 · 입력 없음 · 손이 멎었을 때만) |
| `win/proc.js` | 프로세스 조회의 모양 · 앞문 `reader` (도우미에 묻고 못 물으면 PowerShell — 끌 대상 확인이 쓴다) |
| `win/kill.js` | 끌 대상 확인 · 끄기 (위 표) |
| `win/console-input.js` | 탭 확인(셸 · 래퍼) · 탭 콘솔에 글 · Enter · Esc · 슬래시 명령 · 깨우는 키(F24) |
| `win/prompt.js` | 화면에서 Claude Code 의 입력칸 읽기: 비었나 · 쓰던 글이 있나 · 다른 창이 떠 있나 · 명령의 결과 글 (값만) |
| `win/launcher.js` | `wt.exe` 로 창 · 탭 띄우기 (셸 탭 · 래퍼 탭 · 셸 찾기) |
| `win/focus.js` | 터미널 탭: 탭으로 가기 `focusTab` · 순서대로 옮기기 `arrangeTabs` — 이름을 골라 도우미에 묻는다 |
| `win/usage.js` | 자원 값: 프로세스 표 · GPU · 네트워크를 도우미에 묻는다 (읽기만 · 이름 · 숫자만) |
| `win/env-path.js` | 최신 PATH: claude 를 띄울 때마다 레지스트리의 시스템 · 사용자 PATH 를 다시 읽는다 |

### engine/ — 감시 · 판단 · 동작
`engine/monitor.js`가 점검 한 번을 차례대로 돌리고 기능 모듈을 묶는다. 기능 모듈은 monitor 객체(`m`)의 `cfg · slots · state · events`를 같이 쓴다 (점검은 한 번에 하나 — 겹쳐 돌지 않는다). 끄기 · 프로세스 조회 · 세션 파일 읽기는 감시가 받은 바깥 함수(`killFn · endZeroFn · procQuery · procTable · readSession` — 시험은 `test/kit.js` 의 가짜)를 바로 쓴다. 모듈마다 `m` 의 무엇을 쓰는지는 생성자 주석에 (`test/engine-deps.test.js` 가 코드와 맞춰 본다). 모듈 사이 호출(`m.restarter` · `m.mode` …)에 고리는 없다 — 기록 → 모드 → 사용량 · 멈춤 → 기록 · 장애는 한 방향이다.
| 파일 | 하는 일 |
|---|---|
| `engine/monitor.js` | 점검 한 번을 차례대로 (단계마다 `guard` — 던지면 경고 한 번 · 점검은 이어 간다) · 기능 모듈 묶기 · 화면이 읽을 때 오래된 점검이면 지금 한 번 (`freshen` · SPEC 14.5) · 누른 순간의 상태로 정할 때는 그 뒤에 시작한 점검을 기다린다 (`look` · 14.4) · 경고 한 번(`warnOnce`) — 풀린 것이 보이는 것(세션 겹침 · 세션 목록 · 기록 읽기 · 상태 저장 · 셸 확인 · git 상태 · 알림 읽기 · 저장)은 풀리면 지워(`clearWarns`) 다시 생기면 다시 남긴다 · 형식 경고 · 오류 글자는 데몬이 뜬 동안 한 번 |
| `engine/monitor-api.js` | 밖(API · 데몬)에서 부르는 메서드 — 대부분 기능 모듈로 넘기기만 (`Monitor` 가 이어받아 이름 그대로 · 모드 · 알림 · 자동 전환 값은 API 가 `monitor.mode` · `monitor.notify` · `monitor.state` 를 바로 쓴다) |
| `engine/snapshot.js` | 화면용 묶음(snap · `/api/status`): 슬롯마다 `views.js` 값에 감시만 아는 것(셸 · 답 대기 · 재시작 대기열 · 작업 명령 · git · 쉴 때 압축 · 오늘 한 일)을 더하고 · 묶음 전체를 만든다 |
| `engine/pace.js` | 점검 당기기: 지금 한 번 더 (사용자 동작 · 래퍼의 알림 · 세션 목록이 바뀜 — 몰려 와도 한 번 · 돌고 있는 점검이 끝난 뒤에) · 조금 뒤에 (재시작기가 기다리는 때) |
| `engine/records.js` | 슬롯 세션 기록 따라가기 · Fable 한도 감지 · 처음 뜰 때 모드 판단 · API 오류 → 장애 묶기 · 형식 점검 경고 · 오늘 한 일(작업 중 시간 · 압축 수) |
| `engine/mode.js` | 자동 전환(한도 → Opus · 초기화 → Fable) · 수동 전환 · probe |
| `engine/restarter.js` | 재시작 대기열 (쉴 때 · 지금 · 실행할 수 있는 것은 한꺼번에 · 횟수 제한은 자동 전환만) · 켜기(꺼진 세션 띄우기 — 새 탭 · 그 탭에서) · 재시작 전 압축 |
| `engine/live.js` | 떠 있는 세션에 명령 넣기 (SPEC 8.3) — 압축 `/compact` · 적용 `/model` · `/effort` · 폴더 설정 파일 (다시 띄우지 않아 캐시가 식지 않는다) · 넣은 명령의 결과 줄 확인 (`watch` — 보이면 적용 · 기한까지 안 보이면 다시 띄움) · 사용자가 누른 적용이 기다리는 시간 (3초) |
| `engine/live-ack.js` | 넣은 `/model` · `/effort` 의 확인 (값만): 결과 줄이 넣은 값과 같은가 · 기다릴 값 · 「탭에서 바꿈」과 가르기 |
| `engine/wrappers.js` | `bin/tab.js` 와 주고받기 (plan · report · 래퍼 · 셸 등록 · 손으로 띄운 claude 받아들이기 · 셸이 바로 띄운 claude 찾기와 거두기) — 물음에는 3초 안에 답한다 (탭은 5 ~ 8초에 포기한다) |
| `engine/nudge.js` | 셸 탭 깨우기: 평소 프롬프트에 있는 탭에 재시작 · 종료 의도를 키(F24)로 전한다 · 여러 탭은 한꺼번에 (셸 확인 한 번 · 프로세스 표 한 번 · 키 함께 — 「명령 뒤 5초 안에」) |
| `engine/slot-actions.js` | 슬롯 설정 · 재시작 · 압축 · 빼기 · 추가 · 새 폴더 · 묶음 · 순서 · 빠진 세션 띄우기 |
| `engine/slot-power.js` | 켜기 · 끄기(꺼 둠) · 전체 켜기 · 끄기 · 끄기 전 압축이 끝난 뒤의 끄기(`offAfter`) · 쉬는 줄 알고 연 창 다시 보기(`ifStillIdle`) · 빼기의 세션 끄기(`stopAndClose`) |
| `engine/cutover.js` | 기존 탭 교체 · 기존 탭 끝내기 (`endLegacy` — cmd 탭은 종료 코드 0) |
| `engine/tab-order.js` | 탭 자리: 떠 있는 터미널 탭을 슬롯 순서대로 (순서를 바꿨을 때 · 새 탭을 열었을 때 · 「탭 정렬」) — 옮기는 것은 도우미 (`win/native/tabs.js` · 입력 없음 · 손이 멎었을 때만 · SPEC 14.16) |
| `engine/recreate.js` | 탭 다시 만들기 (모두 쉴 때 탭을 닫고 같은 대화로 새로 띄움 — 새 환경 · 고친 래퍼가 쓰이게) |
| `engine/shells.js` | 백그라운드 셸 로그 · 셸 종료 |
| `engine/asks.js` | 답 대기 (질문 · 선택 창) · 본 질문은 상태 파일에 (데몬이 다시 떠도 또 알리지 않게) |
| `engine/commands.js` | 작업 명령 (작업 재개 · 마치고 중단 · 즉시 중단) · 번호 카드 시작 (내부 API 만 · SPEC 18.2) |
| `engine/updates.js` | Claude Code 업데이트 확인 · 설치 · 옛 버전 세션 재시작 |
| `engine/notify.js` | 폰 알림: 로그에서 답 대기 · 모드 · 경고를 골라 알림을 켠 기기로 · 기기 구독 `data/push.json` · 쉬는 시간 · 1분 한도 · 안드로이드 앱이 붙어 있으면 앱으로 (그 폰의 브라우저 구독은 예비) |
| `engine/applink.js` | 안드로이드 앱으로 가는 알림 길: 앱이 걸어 둔 요청에 답하기 · 받았다는 답(ack) · 답이 없으면 예비 길 · 그것도 없으면 두었다가 다시 붙으면 준다(`hold`) · 지금 붙어 있나 (값만 · 기기 목록은 notify.js) · 받을 수 있는 앱 파일 읽기 |
| `engine/modelnames.js` | 모델 이름: 계열마다 최근에 본 실제 버전 이름 (`Fable 5.2`) — 기록에서 적어 두고 화면 · 트레이에 준다 |
| `engine/usage.js` | 사용량: 파일이 바뀌면 다시 읽기 · 옛 값 거르기 (그 세션의 기록 시각 · 초기화권) · 화면 값 · 세션 한도 90% · 주간 80% 를 넘으면 한 주기에 한 번 로그 (→ 폰 알림) |
| `engine/login.js` | 로그인 만료: 한 시간마다 · 로그인 파일이 바뀌면 바로 확인 · 7일 전부터 알림 · 로그는 단계가 바뀔 때 한 번 |
| `engine/git.js` | 세션 폴더의 git 상태: 1분마다 슬롯을 하나씩 (기다리지 않음) · 오늘 만든 커밋 수 (reflog) · 화면 값 |
| `engine/outage.js` | API 장애 묶기: 10분 안에 세션 둘 이상이 API 오류 · 응답 없음 → 「API 장애 같음」 하나 · 끝나면 「API 장애 끝」 · 세션 화면 맨 위 카드 |
| `engine/stuck.js` | 뜨다가 멈춘 claude: 살아 있는데 30초 동안 세션 목록에 없음 = 묻는 창(폴더 신뢰 · 로그인)의 답 대기 → `확인 필요` + 까닭 (다시 시도하지 않는다) |
| `engine/stall.js` | 멈춘 세션: 작업 중인데 기록(부속 에이전트 기록까지)이 오래 안 늘어남 · 응답 없음 15분 · 도구 실행 60분 · 카드 표시 + 경고 한 번 |
| `engine/hooks.js` | 압축 중 알기 (SPEC 8.4): 관리 폴더의 설정에 PreCompact 훅을 넣어 두고 (1분마다 맞춤 · git 이 무시하지 않는 폴더는 뺌) · `../bin/hook.js` 의 알림을 받아 그 슬롯을 「압축 중」으로 · 끝은 기록의 압축 줄 · 세션이 쉼 · 기한 |
| `engine/resources.js` | 자원: 누가 볼 때만 프로세스 표를 읽고 (자원 화면은 화면이 고른 주기 1 · 2 · 5초 · 그 밖 5초) 세션 · 이름마다 묶어 준다 — 데몬이 만들어 API 에 넘긴다 (점검 루프와 따로) |
| `engine/when.js` | 언제 해도 되나: 다시 띄우는 일은 쉴 때(지금 = 끊고) · 명령을 넣는 일은 작업 중에도 (기다리는 것은 답 대기 · 압축 · 「쉴 때」 고른 모델) (값만 받아 값만 돌려줌 · `restarter.js`에서 나눔) |
| `engine/views.js` | 화면용 슬롯 상태 · 상태 이름 우선순위 · 백그라운드로 넘어갔는가(`bg`) · 명령을 넣을 수 있는가(`live`) · 지금 Ultracode(`ucNow`) · 쉴 때 압축 예정 · 오늘 한 일 (값만 받아 값만 돌려줌) |
| `engine/state.js` | 데몬 상태 파일 `data/state.json` · 언제 쓰는가 (바뀌었을 때만 · 점검마다 바뀌는 값은 15초에 한 번) |

### server/ — HTTP
| 파일 | 하는 일 |
|---|---|
| `server/http.js` | 서버 · 정적 파일(정해 둔 목록 `STATIC` · 고친 시각 · 크기로 기억 · ETag → 304) · 안드로이드 앱 파일(`/apk`) · 응답 형식 · 압축(br · gzip — 1KB 넘는 글자만 · 앱 알림 대기 · 304 는 그대로) · 본문 16KB 까지(넘으면 413) |
| `server/api.js` | API 경로 · 값 검사 · 확인 창(`confirm`)을 거쳤는지 · 쉬는 줄 알고 연 창(`idleSeen` — 감시가 다시 보고 그새 일을 시작했으면 409 `busy`) |
| `server/security.js` | 접근 검사 (tailnet 신원 · Host · CSRF · 다른 사이트의 `/api` 읽기 거절 · 내부 토큰) |

## 어디를 고치나

| 하려는 일 | 고칠 곳 |
|---|---|
| 슬롯 카드에 값 하나 더 | `engine/views.js` (감시만 아는 값은 `engine/snapshot.js`) → `web/js/screens/slot.js` (줄의 조각) · `detail.js` (상세의 한 줄) |
| 새 상태 이름 | `engine/views.js` `statusOf` → `web/js/state.js` `ST` · `bin/tray.ps1` `ST_TEXT` → `test/views.test.js` · `test/web-names.test.js` (화면 · 트레이 글자가 맞나) |
| 새 작업 명령 | `engine/commands.js` `CMDS` → `server/api.js` 검사 → `web/js/state.js` `CMD_LABEL` → `web/js/screens/menus.js` (메뉴 줄 · 전체 메뉴) · `web/js/actions.js` |
| 새 대시보드 동작 | 기능 모듈 (끝에 `m.kick()` — 다음 점검을 기다리지 않게) → `engine/monitor-api.js` (넘기는 메서드 하나) → `server/api.js` (되돌리기 어려우면 `confirm`) → `web/js/actions.js` (확인 창 · 실패 글자는 `failText`) · `web/js/events.js` 동작 표 `ACTS` 에 한 줄 (누름) → `test/web-actions.test.js` (브라우저 없이 눌러 본다) |
| 새 창 · 시트 | `web/js/dialogs.js` (내용) · `web/js/actions.js` (여는 곳) |
| 화면이 읽고 다시 그리는 흐름 (겹친 읽기 · 보낸 뒤 · 끊김 · 창 다시 그리기 · 포커스) | `web/js/api.js` `poll` · `web/js/frame.js` `render` · `renderLayer` → `test/web-flow.test.js` (가짜 DOM 위에서 실제 화면 모듈) |
| 새 화면 파일 | `web/js/` 에 모듈 → `server/http.js` `STATIC` 에 한 줄 (빠지면 `test/http.test.js` 가 잡는다) · `web/index.html` 의 `modulepreload` 에 한 줄 (`test/web-ui.test.js`) |
| 기록에서 새 줄 종류 | `claude/transcript-lines.js` (분류 · 요약) → `engine/records.js` `onRecord` (반응) |
| 세션 목록 새 필드 | `claude/registry.js` `FIELDS` · `pick` |
| 설정 값 하나 더 | `config.js` 기본값 · 검사 → `docs/SPEC.md` 16 |
| 프로세스를 끄는 새 경우 | `win/kill.js` 에 확인 함수 하나 더 (다른 곳에 두면 시험이 막는다) |
| 셸 탭에 얹는 것 (claude · 깨우는 키) | `../bin/tab.ps1` (그 탭의 PowerShell 안에서 돈다 · 프로세스를 끄거나 입력을 넣지 않는다) → `../bin/tab.js` `--step` |
| PC 트레이 (메뉴 · 알림 창) | `../bin/tray.ps1` (흐름 · 트레이) · `../bin/tray/` 의 `state.ps1` (메뉴 모양 · 상태) · `act.ps1` (동작) · `draw.ps1` (아이콘 · 메뉴) · `*.cs` (C# · 메뉴 색 · Win32 · 알림 창 — 뜰 때 한 번에 컴파일) → `tray.ps1 -Render` 그림 · `test/tray.test.js` |
