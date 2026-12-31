# 사전 점검 결과 (FINDINGS)

- 점검: 2026-11-11 ~ 11-12, workspace 총괄 세션
- 점검은 모두 읽기 전용이었다. 예외는 Fable probe 실험 2회(`claude -p`)이고, 한도에 막혀서 사용량은 0이었다.
- Claude Code 버전이 바뀌면 다시 확인한다.
- 공개 저장소라 tailnet 주소와 이 PC의 다른 프로젝트 이름은 바꿔 적었다 (2026-11-26 · `my-pc.example.ts.net` · `100.x.y.z` · `app_b` 등).
- 10절은 구현하며 확인한 것의 일지다 — 번호 순 = 날짜 순 · 새 절은 끝에 다음 번호로. 10.60 ~ 10.68 은 한동안 최근 것이 위였다 → 2026-12-02 리뷰 뒤 번호 순으로 (번호는 그대로)

## 1. 환경 (2026-11-11 점검 때 · 그 뒤 바뀐 값은 10절)
| 항목 | 값 |
|---|---|
| OS | Windows 11 Pro 10.0.26200 |
| Claude Code | 2.1.322, `C:\Users\user\.local\bin\claude.exe`, 자동 업데이트 채널 `latest` |
| Node | v26.13.0 (`C:\Program Files\nodejs\node.exe`) |
| git | 2.56.0 |
| Windows Terminal | 1.24.12741.0. settings.json에 `closeOnExit`, `windowingBehavior` 지정 없음 (기본값 사용) |
| Tailscale | 1.104.5, Running, MagicDNS 켜짐, **HTTPS 인증서 꺼짐**(CertDomains 0개), serve 설정 없음, peer 1대 |
| 권한 | 작업 세션들이 도는 WT가 관리자 권한이다. 데몬도 관리자 권한이어야 이 프로세스들을 종료할 수 있다 |
| 포트 | 8765는 비어 있다. 사용 중인 포트: 3000, 5037, 5040, 5181, 5354, 7680, 7900, 8000, 13508, 17452, 17777, 29999 등 |

## 2. 현재 세션 구성 (2026-11-11 기준)
WT 프로세스 하나(관리자 권한) 안에 탭으로 떠 있다.

| 슬롯 | 실행 방식 |
|---|---|
| main, wt1~wt4, app_b | 2026-11-11 08:29에 `claude-all.bat`으로 실행됐다 (wt5를 추가하기 전 버전). 탭 = `cmd /k claude --continue` |
| wt5 | 08:42에 PowerShell 탭에서 수동으로 `claude` 실행 |
| (총괄) `.workspace` | 21:40에 PowerShell 탭에서 수동으로 `claude` 실행. 관리 대상 아님 |
| session_manager | 아직 세션 없음. 2026-11-12에 `claude-all.bat`에 탭을 추가했다 |

- 작업 스케줄러 `hyper_hq-claude`: 로그인 30초 뒤 `cmd.exe /c "C:\Users\user\.workspace\claude-all.bat"`, Highest, Interactive. 설명 문구는 아직 예전 그대로 "6개"다. 등록 스크립트는 `claude-autostart.ps1`.
- `claude-all.bat`: 관리자 권한인지 확인한 뒤 `wt.exe -w new new-tab ...`로 탭을 띄운다. 이 파일에는 ASCII만 쓰고 `( )` 블록을 쓰지 않는다는 규칙이 있다.

## 3. 세션 목록 파일 `~/.claude/sessions/`
- 실행 중인 세션마다 `<pid>.json`과 `<pid>.<hash>.key` 파일이 있다.
- `<pid>.json` 예시 (일부 값은 가림):
```json
{"pid":30076,"sessionId":"9df2a487-...","cwd":"C:\\Users\\user\\.workspace\\hyper_hq-wt1","startedAt":1794353361917,"procStart":"134388269599407281","version":"2.1.322","peerProtocol":1,"peerFeatures":["notify_idle","artifact_yield"],"kind":"interactive","entrypoint":"cli","pidDomain":"win32:...","messagingSocketPath":"\\\\.\\pipe\\LOCAL\\cc-msg-...","name":"hyper-hq-wt1-4b","nameSource":"derived","nameSince":1794353361917,"updatedAt":1794401637071,"status":"busy","statusUpdatedAt":1794401637071,"bridgeSessionId":"session_..."}
```
- `status` 값은 `busy` 또는 `idle`이다. `startedAt`과 `updatedAt`은 ms 단위 epoch이고, `procStart`는 프로세스 시작 FILETIME(문자열)이다.
- **model 필드가 없다.** 그래서 현재 모델은 세션 기록이나 데몬이 남긴 기록으로 판단해야 한다.
- `.key` 파일에는 peerToken이 들어 있다. **읽지도 노출하지도 않는다.**
- 종료된 세션의 파일이 남는지는 아직 모른다. PID가 살아 있는지와 시작 시각으로 검증한다.

## 4. 세션 기록 (transcript)
- 위치: `~/.claude/projects/<인코딩된 폴더>/<sessionId>.jsonl`
  - 예: `C:\Users\user\.workspace\hyper_hq-wt1` → `C--Users-user--workspace-hyper-hq-wt1` (`:` `\` `.` `_`가 `-`로 바뀌는 것으로 보인다)
  - 이 규칙을 코드에 박아 두지 말고, `projects/*/<sessionId>.jsonl`로 찾는다
- 크기: 슬롯당 58~166MB. 끝부분만 읽어야 한다.
- 한 줄에 JSON 하나다. 모델은 assistant 줄의 `message.model`에 있다 (예: `claude-opus-5-5`, `claude-fable-5-2`. 오류 줄은 `<synthetic>`).
- **Fable 한도 오류 줄** (2026-11-11, wt1, 핵심 필드만):
```json
{"type":"assistant","timestamp":"2026-11-11T02:14:25.810Z",
 "message":{"model":"<synthetic>","role":"assistant","content":[{"type":"text","text":"You've reached your Fable limit. Run /usage-credits to continue or switch models with /model."}]},
 "apiError":"model_requires_usage_credits",
 "apiErrorParams":{"rate_limit_info":{"status":"rejected","resetsAt":1794628800,"rateLimitType":"seven_day_overage_included","overageStatus":"rejected","overageDisabledReason":"org_level_disabled","isUsingOverage":false}},
 "error":"rate_limit",
 "errorDetails":"429 {\"type\":\"error\",\"error\":{\"type\":\"rate_limit_error\", ...}}",
 "isApiErrorMessage":true}
```
- `resetsAt: 1794628800`은 2026-11-14 04:00 UTC, 즉 **2026-11-14(토) 13:00 KST**다. 사용자가 알려 준 초기화 시각과 같다.
- 2026-11-11 02:14:25~02:14:58 UTC(33초 사이)에 main, wt1~wt5가 같은 오류를 받았다. 계정 단위 한도라서다. app_b는 그때 idle이라 받지 않았다.
- 사용자가 친 슬래시 명령도 기록에 남는다: `commandRun: {"command":"model","args":"opus"}`와 `<local-command-stdout>` 출력.

## 5. 모델과 effort 동작
- `/model X`의 출력은 "Set model to `Opus 5.5` and saved as your default for new sessions"다. 즉 전역 `~/.claude/settings.json`의 `model`을 바꾼다.
  - 실제로 2026-11-11 11:20:27에 `fable`에서 `opus`로 바뀌었다 (11/8 백업에는 `fable`).
- `/effort max`의 출력은 "Set effort level to max **(this session only)**"다. 설정에 저장되지 않는다.
- **settings.json의 `effortLevel` 허용값은 `low`, `medium`, `high`, `xhigh`뿐이다** (claude.exe 안의 설정 스키마로 확인). `max`는 저장할 수 없고, 넣으면 설정 검사에 실패할 수 있다. 그래서 Opus max는 실행 옵션 `--effort max`로만 준다.
- 현재 전역 설정 요약: `model: "opus"`, `modelSettings.claude-opus-5-5.effortLevel: "xhigh"`, `permissions.defaultMode: "bypassPermissions"`, `remoteControlAtStartup: true`, `language: "한국어"`, `tui: "fullscreen"`, `autoUpdatesChannel: "latest"`.
- CLI 옵션 (2.1.322 `--help`): `--model <별칭|이름>`(fable/opus/sonnet), `--effort <low|medium|high|xhigh|max>`, `-c/--continue`, `-r/--resume <id|이름>`, 위치 인자 `prompt`, `-n/--name`, `-p/--print`, `--no-session-persistence`(print 모드 전용), `--output-format json`, `--fallback-model`, `--strict-mcp-config`, `--disable-slash-commands`, `--tools`.

## 6. Fable probe 실험 (2026-11-11, 임시 폴더에서 실행)
명령:
```
claude -p --model fable --no-session-persistence --strict-mcp-config --disable-slash-commands --tools '' --output-format json "Reply with exactly: OK"
```
결과 (핵심 필드):
```json
{"type":"result","subtype":"success","is_error":true,"api_error_status":429,"api_error":"model_requires_usage_credits",
 "result":"You've reached your Fable limit. Switch to another model, or manage usage credits at https://claude.ai/settings/usage?from=cc_cli_limit_message, to continue.",
 "total_cost_usd":0,"duration_ms":438,"modelUsage":{},"terminal_reason":"api_error"}
```
- 막혀 있을 때 0.4~0.7초 걸렸고 비용은 0이었다.
- 같은 명령에 `--fallback-model opus`를 붙여도 결과가 똑같았다. **`--fallback-model`은 Fable 한도에는 작동하지 않는다.** 그래서 자동 전환은 세션을 다시 띄우는 방식으로 해야 한다.
- print 모드의 오류 문구는 대화형 기록의 문구와 조금 다르다. 그래서 문구보다 `api_error` 값으로 판별한다.

## 7. Tailscale serve
- 문법: `tailscale serve [--bg] [--https <port>|--http <port>] <target>` (target 예: `8765`, `localhost:8765`)
- `--https`(기본 모드)를 쓰려면 tailnet에서 HTTPS 인증서를 켜야 하는데, 지금은 꺼져 있다. 관리 콘솔에서 사용자가 켜야 한다. 켜지 않을 거면 `--http`를 쓴다.
- serve는 tailnet 사용자의 요청에 신원 헤더(`Tailscale-User-Login` 등)를 붙인다. 공식 문서 기준이고, 구현할 때 실제 헤더를 확인한다.

## 8. 미확인 (구현하면서 확인할 것)
항목 뒤의 상태는 2026-12-02 에 붙였다 — 확인함 · 일부 · 아직 · 필요 없어짐 · 괄호는 근거 절.

1. 대화형으로 `claude --resume <id> "<prompt>"`를 실행하면 첫 메시지가 바로 전송되는지 → **확인함** (10.12) — 바로 전송된다 (1초 안 · 사용자 입력으로 기록)
2. 대화형 세션이 한도에 걸린 뒤 세션 목록의 `status`가 `idle`로 바뀌는지 → **아직** — 데몬은 이 값에 기대지 않는다: 한도로 멈춘 세션은 기록의 한도 오류로 알고 쉼을 기다리지 않는다 (SPEC 7.7 · 8). 재시작기의 「멈춤도 쉼」은 이 값을 본 뒤에 다시 본다 (REVIEW 2026-12-02 3절)
3. 레거시 탭의 cmd와 claude를 강제 종료하면 WT 탭이 자동으로 닫히는지 (`closeOnExit` 기본값) → **확인함** (10.16) — taskkill 로 끄면 탭이 남고, 종료 코드 0 이면 닫힌다. 래퍼 탭은 래퍼가 코드 0 으로 끝나면 닫힌다 (10.11)
4. 강제 종료 후 같은 탭에서 다시 실행할 때 전체화면 TUI 화면이 깨지지 않는지 → **확인함** (10.11) — 깨지지 않는다
5. Node 래퍼가 SIGINT를 무시하고, Ctrl+C는 claude만 받는지 → **확인함** (10.11) — 래퍼는 살고 claude 만 끝난다. 탭에서 누르는 Ctrl+C 는 신호가 아니라 claude 가 키로 받는다
6. 재시작한 뒤에도 Remote Control 연결이 이어지는지 (`bridgeSessionId`가 바뀌는지) → **일부** (10.21) — 다시 뜬 세션도 Remote Control 에 붙는다. `bridgeSessionId` 가 바뀌는지는 아직 — `열기` 링크는 세션 목록에서 늘 새로 읽어 바뀌어도 맞다 (SPEC 15)
7. 종료된 세션의 `~/.claude/sessions` 파일이 지워지는지 → **확인함** (10.4 · 10.11) — 정상으로 끝나면 바로 지워지고, 강제 종료하면 남았다가 다음 claude 가 뜰 때 지워진다 → 생존 확인(pid · 시작 시각)이 거른다
8. 대화가 하나도 없는 폴더에서 `--continue`를 실행하면 어떻게 되는지 (새 슬롯의 첫 실행) → **필요 없어짐** — `--continue` 를 쓰지 않는다: 기록이 있으면 `--resume <id>` · 없으면 `--session-id` (10.11 · SPEC 6.4). print 대화만 있는 폴더에서는 코드 1로 끝났다 (10.11 · 10.16)
9. 클라이언트가 보낸 `Tailscale-User-*` 헤더를 serve가 지우는지 → **확인함** (10.19) — serve 가 진짜 값으로 바꾼다
10. 창 없이 실행하는 방법(`conhost.exe --headless` 등)이 작업 스케줄러에서 동작하는지 → **확인함** (10.15 · 10.18) — `conhost.exe --headless` 로 창 없이 돈다
11. `--autocompact`가 받는 값 형식 (`200k`인지 `200000`인지) → **확인함** (10.12) — `500k` 꼴을 받는다. 그 크기에서 실제로 압축하는지는 안 봤다
12. `--settings '{"autoCompactEnabled":false}'`가 그 세션에서만 자동 압축을 끄는지 → **일부** — 받아들인다 (10.12). `--settings` 의 키가 그 실행에만 먹는 것은 Ultracode 로 봤다 (10.67). 자동 압축이 실제로 안 도는 모습은 아직
13. 모델별로 지원하는 effort 단계 (Sonnet이나 Fable에 `max`, `xhigh`를 넘기면 어떻게 되는지) → **확인함** (10.12) — Fable 은 low · medium · max, Sonnet 은 max 를 받았다. 환경 변수 `CLAUDE_CODE_EFFORT_LEVEL` 이 `--effort` 보다 앞선다. Fable 의 `xhigh` 는 기록에 있다 (10.67)
14. `--model haiku` 별칭이 있는지 → **확인함** (10.4) — 있다 (`claude-haiku-5-5`)
15. Claude Code가 처음 여는 폴더를 대화형으로 띄우면 폴더 신뢰 확인 화면이 뜨는지, 뜬다면 원격으로 넘길 방법이 있는지 → **확인함** (10.3 · 10.11) — 신뢰한 상위 폴더(`.workspace`) 아래는 뜨지 않는다. 뜨면 「PC에서 확인 필요」로 보인다 (SPEC 18 · 원격으로 넘기는 길은 만들지 않았다)
16. WT 명령줄로 탭을 원하는 위치에 넣거나 옮길 수 있는지 → **확인함** (10.21) — 못 한다 → 끄기는 탭을 닫지 않는다 (SPEC 12.4 · v0.26)
17. 대화형 `claude --resume <id> "/compact"`에서 첫 입력이 슬래시 명령으로 실행되는지 (안 되면 지금 압축은 다른 방법이 필요하다) → **확인함** (10.12) — 슬래시 명령으로 실행된다 → 지금 압축 (SPEC 8.1)
18. 압축하면 세션 기록에 어떤 형식의 흔적이 남는지 (압축 확인용) → **확인함** (10.9 · 10.12) — `system/compact_boundary` + `compactMetadata`. 쉴 때 압축은 `auto` + 뒤의 알림 줄 (10.46) · 흔적 없이 끝나는 두 경우 (10.60)
19. 문맥 크기 계산식(마지막 응답 usage의 `input_tokens + cache_creation_input_tokens + cache_read_input_tokens`)이 세션 안 `/context` 표시와 맞는지 → **확인함** (10.88 — 같은 식이다 · %는 자동 압축 기준에 대한 값). 압축 직후는 `postTokens` (10.9) · 그 값은 실제 첫 요청보다 작다 (10.27)

### 8.1 Phase 0에서 확인한 것
- 7번 (일부): print 모드 세션의 목록 파일은 끝나면 지워진다. 대화형은 Phase 2에서 본다
- 14번: `--model haiku` 별칭이 있다 → `claude-haiku-5-5` (10.4절)

## 9. hyper_hq 디자인 시스템 (2026-11-12 확인)
- 원본: `hyper_hq/docs/specs/design-system.md` (디자인 시스템 v2 · v1.0 · 2026-11-09 사용자 확정), 기준 커밋 `main` `0478f5cf`
- 자산
  - 토큰: `apps/web/app/src/shared/base/tokens.css` (`:root` 라이트, `:root[data-theme="dark"]` 다크)
  - 글꼴: `apps/web/app/src/shared/fonts/PretendardVariable.woff2` (v1.3.9 · SIL OFL · 약 2MB) + `LICENSE-Pretendard.txt`
  - 아이콘: `apps/web/app/src/shared/icons.js` (16×16 · 선 1.4 · `window.HQI`). 폴더 아이콘은 없다
  - 부품 CSS: `apps/web/app/src/shared/base/` (elements · controls · choice · fields · page · row2 · menu · dialogFrame · frame · phoneFrame 등)
  - 테마: `apps/web/app/src/theme.ts` (`localStorage` `hq.theme` · 시스템/라이트/다크)
- hyper_hq `CLAUDE.md` 규칙 중 이 프로젝트와 관계있는 것
  - 화면 문구 단순화가 최우선이다 (설명 괄호 · 내부 구조 배지 · 다시 말하는 안내 금지)
  - 디자인 시스템 v2가 필수다 (토큰만 · Pretendard · 강조색 하나 · 아이콘 + 글자 · 다크 모드)
  - "화면·데이터는 로컬 파일로만 만든다. 외부 업로드, 공유 링크(Artifact 등) 생성 금지" → 그래서 hyper_hq 디자인을 입힌 시안은 로컬 파일(`docs/mockup/hq/`)로만 만들었다
- 복사해 둔 것: `docs/mockup/hq/tokens.css` (머리에 기준 커밋), `docs/mockup/hq/fonts/`

## 10. 구현하며 확인한 것 (2026-11-12 ~ · 날짜순)
처음 절들은 Phase 0 재확인이다 (2026-11-12 01:20 ~ 01:40 KST, 구현 세션). 그때는 모두 읽기 전용이었다. 예외는 샌드박스 대화를 만든 `claude -p` 1회 (haiku · $0.0013)다.

### 10.1 버전 · 환경
- Claude Code 2.1.322, Node v26.13.0, git 2.56.0 — 0~1절과 같다
- Tailscale 1.104.5 Running · serve 설정 없음 · CertDomains 0개(HTTPS 꺼짐) — 7절과 같다
  - 이 PC: `my-pc.example.ts.net` · tailnet 사용자 로그인 `Gazuua@github` · peer 1대
  - `allowedHosts` · `allowedLogins` 후보다. 사용자 확인을 받은 뒤 넣는다 (SPEC 20 · Phase 5)
- WT `settings.json`: `closeOnExit` · `windowingBehavior` 지정 없음 (1절과 같다). 기본 프로필은 Windows PowerShell
- 작업 스케줄러 `hyper_hq-claude`: Ready. `claude-session-manager` 작업은 없다
- `claude-all.bat`은 이제 탭 8개(session_manager 포함)를 띄운다. `claude-autostart.ps1`의 작업 설명은 아직 "6개"다

### 10.2 세션 목록 (01:21 기준)
| PID | 폴더 | status | 띄운 방식 |
|---|---|---|---|
| 10960 | hyper_hq | idle | cmd ← WT |
| 30076 | hyper_hq-wt1 | idle | cmd ← WT |
| 30292 | hyper_hq-wt2 | idle | cmd ← WT |
| 30660 | hyper_hq-wt3 | busy | cmd ← WT |
| 30772 | hyper_hq-wt4 | idle | cmd ← WT |
| 3216 | hyper_hq-wt5 | idle | powershell ← WT |
| 31112 | app_b | idle | cmd ← WT |
| 42388 | claude_session_manager (이 세션) | busy | powershell ← WT |

- 8개 모두 **같은 WT 프로세스(PID 28860, 관리자 권한)** 안의 탭이다. WT 프로세스가 하나 더 있다(12240, 08:56 시작, 권한은 확인하지 않음)
- 관리자 권한 프로세스에서 `wt.exe -w <새 이름>`을 실행하면 같은 관리자 WT 프로세스 안에 새 창이 생긴다. 그 프로세스가 죽으면 작업 탭이 모두 같이 죽는다. 그래서 샌드박스 WT 시험(Phase 2)은 hyper_hq 쪽 작업이 끝난 것을 확인한 뒤에 한다
- 총괄 세션(`.workspace`)은 지금 떠 있지 않다
- 세션 목록 json에 `asksForConvertedSkills` 필드가 새로 있다 (3절 예시에는 없음). 나머지 필드는 3절과 같다
- 세션 목록에 없는 claude.exe가 하나 있다: PID 20932 (chrome.exe → cmd.exe → claude.exe). Claude in Chrome 연결용으로 보인다. **관리 대상이 아니고, 기존 탭 교체 때도 건드리면 안 된다**
- **`procStart`는 `Get-Process -Id <pid>`의 `StartTime.ToFileTime()`과 정확히 같다** (8개 모두 일치). 종료 전 시작 시각 확인은 이 값으로 한다. `Win32_Process.CreationDate`는 마이크로초까지라 마지막 자리가 다를 수 있다

### 10.3 폴더 신뢰
- `~/.claude.json`의 `projects`: `.workspace` · `hyper_hq` · `app_b` 등은 `hasTrustDialogAccepted: true`, `claude_session_manager`는 `false`, `hyper_hq-wt1~wt5`는 기록이 없다
- 그런데도 wt1~wt5와 이 세션은 신뢰 확인 화면 없이 떠 있다. **상위 폴더(`.workspace`)의 신뢰가 아래 폴더로 상속되는 것으로 보인다** (8절 15번의 답일 수 있음. 샌드박스 대화형 실행에서 확인한다)

### 10.4 print 모드 세션 (샌드박스 대화 만들기로 관찰)
명령 (`.workspace\.csm-sandbox\slot-a`에서):
```
claude -p --model haiku --session-id <uuid> --strict-mcp-config --tools "" --output-format json "<짧은 질문>"
```
- `--model haiku` → `claude-haiku-5-5` (별칭이 있다 · 8절 14번)
- `--session-id <uuid>`로 정한 ID 그대로 대화가 저장된다 → 새 폴더 첫 실행에 데몬이 ID를 미리 정해 줄 수 있다 (`--continue` 추측이 필요 없음)
- 실행하는 동안 `~/.claude/sessions/<pid>.json`이 생긴다: **`kind: "interactive"` · `entrypoint: "sdk-cli"`** · `status: "busy"` · 이름은 폴더 이름에서 만든 것(`slot-a-3c`). 끝나면 파일이 지워진다
  - `kind`로는 print 모드를 가를 수 없다. **`entrypoint`(`cli` = 대화형 탭, `sdk-cli` = print)로 가른다.** probe(`data/probe/`)도 이렇게 잠깐 보인다
- 기록 폴더 이름: `C:\Users\user\.workspace\.csm-sandbox\slot-a` → `C--Users-user--workspace--csm-sandbox-slot-a`
- 기록 줄 종류가 4절보다 많다: `session-owner` · `queue-operation` · `user` · `attachment` · `atis-latch` · `api-request-shape` · `api-request-blob` · `api-request` · `assistant` · `last-prompt` · `cost-state`
  - assistant 줄: `message.model` 외에 **`requestedModel` · `effort` · `perTurnEffort`** · `advisorModel` · `message.usage`가 있다 → **실제 effort도 기록에서 읽을 수 있다**
  - effort를 넘기지 않았는데 haiku의 `effort`는 `max`였다 (모델 기본값으로 보임)
  - 응답 하나가 content 블록마다 줄 하나다(thinking 줄 + text 줄, 같은 usage). 문맥 크기는 마지막 assistant 줄로 계산하면 된다
  - **민감한 줄이 있다**: `session-owner`(계정 · 조직 ID), `last-prompt`(마지막 입력 원문), `api-request` · `api-request-blob`(요청 본문), `attachment`(환경 · 지침). 기록 파서는 허용한 필드만 꺼내고, 이 줄들의 값은 읽지도 남기지도 않는다
  - user 줄에 `permissionMode`가 있다 (전역 기본값 `bypassPermissions`)

### 10.5 CLI 2.1.322 `--help`에서 새로 본 것 (5절 보충)
- `--session-id <uuid>`: 대화 ID를 정해서 시작
- `--permission-mode <acceptEdits|auto|bypassPermissions|manual|dontAsk|plan>`
- `--safe-mode`: CLAUDE.md · 훅 · 플러그인 · MCP 등을 끄고 시작 (인증 · 모델 · 권한은 그대로)
- `--bare`: CLAUDE.md 자동 탐색까지 끄지만 OAuth를 읽지 않는다 (구독 계정으로는 쓸 수 없음)
- `--autocompact <auto|tokens>`: help 문구 "auto, or 100k–1M tokens" (값 형식은 Phase 3에서 확인)
- `--bg` · `claude agents` · `attach` · `logs` · `stop` · `respawn`: Claude Code 자체의 백그라운드 세션 기능. `respawn`은 백그라운드 세션을 다시 띄운다. 이 프로젝트는 SPEC대로 WT 탭 + 래퍼로 가고, 이 기능은 참고로만 적어 둔다
- `~/.claude.json`에 `autoCompactOffer`가 있다: 계정별로 `claude-opus-5-5` → 400000, `claude-fable-5-1` → 500000 (`choice: accept`). 전역 `autoCompactEnabled: true`. 자동 압축 기준이 모델별로 이미 정해져 있을 수 있다 (6.3절 확인 때 같이 본다)

### 10.6 샌드박스 위치를 바꿈 (WORKPLAN 2절 · Phase 0)
- WORKPLAN은 프로젝트 안 `sandbox/`였다. 그런데 Claude Code는 실행 폴더에서 위로 올라가며 CLAUDE.md를 모두 읽는다. 프로젝트 안에 두면 샌드박스 세션이 **이 프로젝트의 CLAUDE.md**("이 폴더의 세션도 관리 대상" 등)를 읽고, 권한 확인 없이 돌면서 "이어서 진행" 메시지를 받으면 이 프로젝트 일을 할 수 있다
- 그래서 **`C:\Users\user\.workspace\.csm-sandbox\`**에 둔다
  - 위쪽 CLAUDE.md: `.csm-sandbox\CLAUDE.md`(샌드박스 안내 · 아무것도 하지 말 것)뿐. `.workspace` · `C:\Users\user` · `C:\Users` · `C:\`에는 CLAUDE.md가 없다
  - 이름이 `.`으로 시작해서 운영 화면의 폴더 후보에서 빠진다 (SPEC 12.1)
  - `.workspace` 아래라 신뢰가 상속된다 (10.3 · 실제 슬롯과 같은 조건)
- 개발 설정(`config.dev.json`)은 이 폴더를 워크스페이스로 쓰고, 샌드박스 세션은 `--permission-mode plan`으로 띄운다 (`extraClaudeArgs`)
- 샌드박스 대화: `slot-a` · `a803f9e2-93e7-4add-b72c-9d68f10a2ced` (haiku)
- 다 쓰면 지우는 방법: 폴더를 지우고 `claude purge <폴더>`로 기록을 지운다 (사용자 확인 후)

### 10.7 디자인 자산 복사 (web/)
- `web/tokens.css` · `web/fonts/` · `web/icons.js`(쓰는 16개 + folder · compact) · `web/base.css`(부품 규칙 · base.ts → phone.ts 차례)를 hyper_hq `main` `0478f5cf` 판에서 옮겼다. 커밋 판과 같은지 `git show`로 대조했다
- 복사하는 동안 hyper_hq 작업 트리의 `icons.js`가 바뀌었다(그쪽 진행 중 작업). 복사본은 커밋 판 기준이다
- 그 뒤 커밋 `5de5fcc9`(PC 트레이)는 아이콘 `play` · `power`와 디자인 문서의 트레이 절만 더했다. 이 프로젝트가 쓰는 규칙 · 아이콘은 그대로라 기준은 `0478f5cf`로 둔다
- 원본 구조를 따른다: 카드 머리는 `.ch > svg + h3 + .meta + .act`(시안의 `h3` 안 아이콘이 아님), 확인 창은 `.modal-bg > .modal > h4 + p + .mbtn`, 시트는 `.sheet-bg > .sheet`, 편집 창은 `.edm-bg > .edm > .edm-h · .edm-b · .edm-f`

### 10.8 Windows 재부팅 (2026-11-12 04:34 KST · 사용자가 알려 줌)
- 로그인 뒤 작업 스케줄러 `hyper_hq-claude` → `claude-all.bat`이 8개 탭을 `cmd /k claude --continue`로 다시 띄웠다 (04:36:00, WT 프로세스 31600). 이번에는 wt5도 cmd 탭이다 → 10.2의 PID 표는 재부팅 전 것이다
- **`--continue`는 8개 모두 같은 sessionId로 이어졌다** (SPEC 11 "대화는 같은 sessionId로 이어진다"와 맞음)
- 세션 목록 파일은 새 PID 8개만 있다. 재부팅으로 끊긴 세션의 파일은 남지 않았다 (종료할 때 지웠는지, 새로 뜰 때 정리했는지는 이것만으로는 모른다 · 8절 7번은 taskkill로 끝낸 경우를 Phase 2~3에서 따로 본다)
- **자동 이름(`nameSource: derived`)은 띄울 때마다 바뀐다**: `hyper-hq-1f` → `hyper-hq-0e`, `hyper-hq-wt1-4b` → `hyper-hq-wt1-1e` 등. 사용자가 붙인 이름(`nameSource: user`)은 그대로다. 세션끼리 메시지를 보낼 때 이름이 바뀔 수 있다
- 재부팅 직후 hyper_hq 쪽 세션 7개는 모두 idle (입력 대기)이었다. 재부팅 후 이어서 진행(SPEC 9)이 없으면 이렇게 멈춰 있게 된다
- Chrome 연결용 claude.exe도 새로 떴다 (PID 26572, 부모 cmd.exe) — 세션 목록에는 없다

### 10.9 세션 기록 형식 (Phase 1 · 실제 기록 8개를 훑어 형식만 확인 · 내용은 보지 않음)
- 훑는 속도: 150MB 기록 하나를 앞에서 끝까지 줄 종류만 세며 읽는 데 0.3 ~ 1초
- **Fable 한도 오류는 기록 끝에서 21 ~ 43MB 떨어져 있었다** (main 21.8MB · wt1 43.3MB · wt2 36.7MB · wt3 40.0MB · wt4 39.4MB · wt5 31.0MB). SPEC 7.5의 "끝 256KB만 확인"으로는 데몬이 처음 뜰 때 못 찾는다 → 처음에는 끝에서 거꾸로, 가장 최근의 Fable 흔적(성공 응답이나 한도 오류)을 찾을 때까지 읽는다 (SPEC 7.5 고침)
- app_b는 한도 오류가 없다 (그때 idle). 마지막 응답이 `claude-fable-5-2`이고 그 뒤에 `/model opus`가 있다 → **지금 모델은 마지막 응답이 아니라 그 뒤의 `/model` 결과로 판단해야 한다**
- `/model` · `/effort` 줄: `type: "system"` · `subtype: "local_command"` · `commandRun: {command, args}` · `content`는 CLI 출력
  - ``Set model to `Opus 5.5` and saved as your default for new sessions`` · ``Kept model as `Fable 5.1` `` (고르지 않고 닫음 · 바뀌지 않음) · `args`가 빈 문자열이면 고르기 화면을 연 것
  - `Set effort level to max (this session only)`
  - 모델 이름(`Opus 5.5`)과 effort 값만 꺼낸다
- 압축 흔적: `type: "system"` · `subtype: "compact_boundary"` · `compactMetadata: { trigger: "auto"|"manual", preTokens, postTokens, durationMs, … }` + 바로 앞에 `type: "user"` · `isCompactSummary: true` 줄 (8절 18번)
  - 자동 압축은 대부분 preTokens 96만 ~ 97만에서 일어났다 (문맥 100만). 47만 · 53만 · 72만 · 82만에서 일어난 것도 있다
  - 압축 직후 응답 전에는 문맥 크기 = postTokens (1.4만 ~ 2.5만)
- 그 밖의 줄 종류: `mode` · `permission-mode` · `ai-title` · `bridge-session` · `system/turn_duration`(차례 끝) · `system/informational` · `system/away_summary` · `file-history-*` · `tools-used` · `queued_command` · `deferred_tools_*` · `skill_listing` · `prompt_snapshot` 등. 이 중 쓰는 것은 `turn_duration`뿐이다
- 한도 오류 줄에는 모델 필드가 없다 (`message.model: "<synthetic>"` · `requestedModel` 없음). 문구가 없고 `apiError`만 맞으면 그때 모델(앞의 응답 · `/model`)로 Fable 여부를 정한다

### 10.10 Phase 1 (읽기 전용 감시) 실제 확인 (2026-11-12 04:53 KST)
- `config.monitor.json`(운영 슬롯 8개 · dry-run · 127.0.0.1:8767 · 개발용 로컬 화면)으로 띄움
- 결과: 모드 Opus · Fable 한도 · 복귀 2026-11-14 (토) 13:00 · **감지 2026-11-11 (수) 11:14 · wt1** (가장 먼저 걸린 슬롯 — 시안의 `main`이 아니라 실제로는 wt1이 02:14:25 UTC로 가장 빨랐다)
- 8개 모두 Opus 5.5 · max · 문맥 1.9만 ~ 91만 · 기존 탭 · 생존 확인(시작 시각 대조) 통과
- 처음 점검에서 거꾸로 읽은 양: 슬롯당 최대 43MB 정도, 전체 몇 초
- 데몬을 강제로 끝낸 뒤 남은 잠금 파일은 pid가 없어서 지난 것으로 보고 넘어갔다. 떠 있는 데몬이 있을 때 하나 더 띄우면 `이미 실행 중 (pid …)`으로 거부했다
- 화면 확인: Edge headless를 DevTools 프로토콜로 다루는 `tools/shot.js`(임시 프로필 · 사용자 브라우저와 따로)로 폰 390 · 360 · PC 1440 · 1200@120% · 라이트 · 다크를 찍었다. 가로 넘침 · 화면 밖 요소 · 12px 미만 글자 없음
  - 일반 headless는 창 폭을 500px 아래로 줄이지 못해 폰 화면이 잘려 보였다 → 기기 크기 흉내(Emulation)로 찍는다

### 10.11 Phase 2 (탭 래퍼 · 런처) 샌드박스 WT 시험 (2026-11-12 05:15 ~ 05:30 KST)
hyper_hq 메인 에이전트(`hyper-hq-0e`)에게 "작업 끝, 진행해도 됨" 확답을 받은 뒤에 했다 (hyper_hq 실사용 서버 · 트레이는 작업 스케줄러 `hyper_hq` · `hyper_hq-tray`로 WT 밖에서 돈다 — Phase 6에서 건드리지 않는다).
개발 설정(`config.dev.json` · dry-run 끔 · plan 모드)으로 `--boot` 기동 → 창 `csm-dev`에 slot-a · slot-b.

- **환경 변수**: 이 세션 안에서 띄운 프로세스는 `CLAUDECODE` · `CLAUDE_CODE_SESSION_ID` · `CLAUDE_CODE_CHILD_SESSION` · `CLAUDE_CODE_MESSAGING_SOCKET/TOKEN` · `CLAUDE_CODE_BRIDGE_SESSION_ID` · `CLAUDE_CODE_ENTRYPOINT` · `CLAUDE_CODE_EXECPATH` · `CLAUDE_CODE_SESSION_ATTENDED` · `CLAUDE_PID` · `CLAUDE_EFFORT`를 물려받는다 → 래퍼가 claude에 넘기기 전에 뺀다
  - **사용자 환경 변수 `CLAUDE_CODE_EFFORT_LEVEL=max`가 영구로 설정돼 있다** (레지스트리 User). 그래서 `--effort`를 넘기지 않아도 모든 모델이 max다 (haiku 대화의 effort max도 이것). 래퍼는 이 변수를 남긴다. SPEC 6.2의 effort "자동 = 넘기지 않음"은 실제로는 "환경 변수 max"다
  - `--effort` 옵션이 이 환경 변수보다 앞서는지는 Phase 3에서 확인한다
- **WT 창이 숨겨진 채 떴다**: 런처가 `wt.exe`를 `windowsHide: true`로 실행했더니, WT가 그 값을 새 창에 그대로 써서 창이 안 보였다 (탭과 프로세스는 정상). `windowsHide: false`로 고쳤다
- 새 창은 hyper_hq 탭들과 같은 관리자 WT 프로세스(31600) 안에 생겼다. 래퍼의 부모 = WindowsTerminal.exe, claude의 부모 = 래퍼
- **`--continue`는 print 모드 대화만 있는 폴더에서 바로 코드 1로 끝났다** (8절 8번의 답에 가깝다). 같은 대화를 `--resume <id>`로 띄우면 대화형으로 잘 이어졌다 → `--continue`를 쓰지 않고, 폴더의 가장 최근 대화 기록을 직접 찾아 `--resume`한다 (대화형 먼저)
- **메시지를 한 번도 주고받지 않은 대화를 `--resume`하면 바로 코드 1로 끝났다** (`--session-id`로 시작한 대화는 첫 메시지 전에는 기록 파일이 없다). 같은 ID로 `--session-id`를 다시 쓰면 잘 떴다 → 기록 파일이 없으면 같은 ID로 `--session-id`
- 래퍼가 claude 종료 뒤 화면을 지우면 바로 끝난 claude의 오류 문구가 사라져 원인을 볼 수 없었다 → 화면은 지우지 않는다 (대체 화면 해제 · 마우스 · 입력 모드만 되돌림)
- **강제 종료(`taskkill /T /F`) 뒤 화면 정상** (8절 4번): 대체 화면에서 빠져나와 래퍼 안내 줄만 보였고, Enter로 다시 띄운 claude의 TUI도 정상
- **Ctrl+C 신호** (`GenerateConsoleCtrlEvent`로 그 탭 콘솔에): 래퍼는 살았고, 쉬고 있던 claude는 끝났다 (8절 5번). 실제로 탭에서 누르는 Ctrl+C는 claude가 raw 모드에서 키로 받으므로 신호가 생기지 않는다
- **세션 목록 파일** (8절 7번): Ctrl+C처럼 정상적으로 끝나면 바로 지워졌다. **강제 종료하면 남았다가**, 다음 claude가 뜨면서 지워졌다. 생존 확인(시작 시각 대조)이 남은 파일을 거른다
- **같은 탭에서 다시 띄우기**: 같은 sessionId로 새 PID가 생겼다. 데몬이 래퍼 탭으로 판별했다 (세션 PID = 래퍼가 등록한 PID · 부모 = 래퍼)
- **폴더 신뢰 확인 화면은 뜨지 않았다** (`.workspace` 아래 새 폴더 · 8절 15번 · 10.3의 상속과 맞음)
- `q` → 래퍼가 코드 0으로 끝나며 탭이 닫혔다 (`closeOnExit` 기본값 · 래퍼 탭 기준 · 8절 3번은 레거시 탭이 남음). 마지막 탭이 닫히면 창도 닫혔다
- **Windows에서 파이프 stdin을 한 번 읽으면 `pause()` 뒤에도 프로세스가 끝나지 않는다** → 래퍼는 끝낼 때 `process.exit`을 직접 부른다
- 탭 제목은 claude가 `Claude Code`로 덮어쓴다 (`--title`은 처음에만). 래퍼는 claude가 끝나면 제목을 슬롯 이름으로 되돌린다
- 샌드박스 창의 claude는 Remote Control(`/rc`)이 켜진 채 뜬다 (전역 설정 `remoteControlAtStartup`) — 폰의 세션 목록에 샌드박스 세션이 보일 수 있다

### 10.12 Phase 3 (전환 엔진) 샌드박스 시험 (2026-11-12 05:38 ~ 05:50 KST)
개발 데몬(Phase 3 코드)으로 slot-a · slot-b를 대시보드 API로 다뤘다. Fable이 막혀 있는 동안이라 Fable로 보낸 메시지는 비용 없이 한도 오류가 났다.

- **재시작 (지금)**: 확인(래퍼가 등록한 PID = 세션 목록 PID · cwd · 시작 시각 · 이름 claude · 부모 = 래퍼) → `taskkill /T /F` → 같은 래퍼가 의도를 받아 `--resume <id> … "이어서 진행"`으로 다시 띄움 (같은 탭 · 같은 sessionId)
- **8절 1번 — 대화형 `claude --resume <id> "<prompt>"`의 첫 메시지는 바로 전송된다.** 다시 뜬 지 1초 안에 사용자 입력(`promptSource: "typed"`)으로 기록됐다
- 그 메시지가 Fable 한도에 걸렸고, 데몬이 새로 붙은 오류 줄에서 **Fable 한도를 감지**했다 (`text` 규칙) → 그 슬롯 상태 `Fable 한도`
- **8절 17 · 18번 — 첫 입력 `/compact`는 슬래시 명령으로 실행된다** (`Compacting conversation…`). 끝나면 `system/compact_boundary` · `compactMetadata.trigger: "manual"` · preTokens 48,031 → postTokens 8,948 · **70초**(작은 대화인데도) + `isCompactSummary` 사용자 줄. → 지금 압축을 켠다 (`compactEnabled`). 압축 확인 시간은 2분이 아니라 5분으로 둔다 (실제 세션의 자동 압축이 80 ~ 170초)
- **8절 11번 — `--autocompact 500k`를 받아들였다** (바로 끝나지 않음). 실제로 500k에서 압축하는지는 확인하지 않았다
- **8절 12번 — `--settings '{"autoCompactEnabled":false}'`를 받아들였다**. 그 세션에서만 꺼지는지는 확인하지 않았다 (압축이 일어날 만큼 대화를 키워야 해서)
- **effort (8절 13번)**: **환경 변수 `CLAUDE_CODE_EFFORT_LEVEL`이 `--effort` 옵션보다 앞선다** (print 모드 · Fable · 비용 0으로 비교)

  | 조합 | 실제 effort (`perTurnEffort`) |
  |---|---|
  | 환경 변수 max + `--effort low` | **max** |
  | 환경 변수 없음 + `--effort low` | low |
  | 환경 변수 low + 옵션 없음 | low |
  | 환경 변수 없음 + 옵션 없음 | medium (Fable 기본값) |

  → effort를 정한 슬롯은 래퍼가 그 claude에게만 `CLAUDE_CODE_EFFORT_LEVEL`을 같은 값으로 넘긴다 (옵션도 같이). 고친 뒤 slot-a(Fable) effort low → `perTurnEffort: "low"` 확인. Fable은 low · medium · max를 받았다. Sonnet은 max를 받았다
- **설정 바꾸기 → 지금 적용**: `설정 · slot-b / 모델 Sonnet · 지금` → 같은 탭에서 `--model sonnet`으로 다시 뜸. 기록이 없는 대화는 이어서 진행 메시지를 보내지 않았다 (새 대화 규칙)
- **빼기**: 보호 슬롯(개발 설정의 slot-b)은 403으로 거부. slot-a "세션도 종료" → 확인 → 끔 → 래퍼가 종료 의도를 받아 끝남 → **탭 닫힘**. 폴더와 대화 기록은 그대로였고, slot-a가 추가 후보로 다시 나왔다
- **폴더 추가**: slot-a를 다시 추가 → 작업 창 끝에 탭이 붙었다 → 그 폴더의 가장 최근 대화를 찾아 `--resume`
- 시험 중 상태 줄에 **주간 한도 89%** (초기화 2026-11-14 13:00)가 보였다 (사용자의 statusline 표시). 남은 실제 API 시험은 Fable(비용 0)로만 했다. 샌드박스에서 Sonnet 응답 3번(ping · 이어서 진행 · 압축 요약)을 썼다
- 찾아서 고친 것: 데몬이 일부러 끈 claude를 「바로 끝남」으로 경고하던 것 · 「지금」 적용이 다음 점검(최대 15초)을 기다리던 것 · 재시작 직후 응답 전에 예전 모델(Haiku)이 보이던 것 → 띄울 때 쓴 모델(Fable)을 보여 줌
- 실제 탭에서 `/model`을 치는 시험은 하지 않았다: `/model`은 전역 `settings.json`의 기본 모델을 바꾼다 (5절 · 사용자 승인 필요). 「수동」 표시는 단위 테스트로만 확인했다

### 10.13 Phase 4 (자동 감지 · 복귀) 샌드박스 확인 (2026-11-12 05:53 KST)
- 개발 데몬이 앞 시험에서 slot-a의 진짜 Fable 한도를 감지해 둔 상태(모드 fable · 막힘)에서 Phase 4 코드로 다시 뜨자, 첫 점검의 재평가로 **`전환 · Fable → Opus / slot-a 한도 · 복귀 2026-11-14 (토) 13:00`** → 한도로 멈춰 있던 slot-a(모델 자동)를 기다리지 않고 **`재시작 · slot-a / Opus · low · 이어서 진행`** → 기록에 `claude-opus-5-5` 응답 (effort low = 앞 시험에서 slot-a에 정해 둔 값 · 환경 변수 우회가 Opus에도 먹음)
- **실제 probe 1회** (수동 Fable 복귀): `blocked` (`model_requires_usage_credits`) · 왕복 4.6초(대부분 claude 기동) · 모드 그대로 · `data-dev/probe/`는 비어 있고 대화 기록 폴더도 생기지 않음 (`--no-session-persistence`)
- 풀렸을 때의 자동 복귀(probe `available` → Fable)는 2026-11-14 13:00 뒤에만 볼 수 있다 → Phase 8 운영 확인
- 한 점검 안에서 여러 슬롯의 새 줄은 시각 순으로 처리한다 (계정 단위 한도가 몇십 초 사이에 몰려도 「감지」는 가장 먼저 걸린 슬롯 · 전환은 한 번)

### 10.14 Phase 5 (웹 화면) 확인 (2026-11-12 06:00 KST · 개발 데몬 · 샌드박스 슬롯)
- 화면 점검: `tools/shot.js`(Edge headless · 기기 크기 흉내 · 누르기 · 기다리기)로 폰 390 · 360 · PC 1440 · 1200@120% · 2060@120% · 라이트 · 다크. 가로 넘침 · 화면 밖 요소 · 12px 미만 글자 없음
- 눌러서 본 흐름: 줄 → 설정 창 · `⋯` → 아래 시트(설정 · 재시작 · 지금 압축 · 빼기) · 압축 확인 · 빼기 확인(`목록에서만 | 세션도 종료`) · `Fable 복귀` → 실제 probe 막힘 → `Fable 아직 막힘` + `그래도 복귀` · PC 표 `⋯` 펼침
- PC 120%(본문 약 870px)에서 표 고르기 칸 글자가 잘렸다 → 표를 담은 카드가 1,000px보다 좁으면 `폴더` 열을 숨긴다 (컨테이너 쿼리 · hyper_hq 6.2.2 「칸 폭 기준」)
- 글자 대비 (토큰 값으로 계산 · 이 화면이 쓰는 조합만): 라이트 최저 4.53(강조색 / 강조 옅은 바탕) · 다크 최저 4.50(빨강 / 떠 있는 바탕) — 모두 4.5:1 이상 (수용 기준 A16)
- 프로세스 확인(PowerShell)은 probe · 캡처가 겹친 순간 한 번 실패했다 → 세 번 연달아 실패할 때만 경고한다

### 10.15 Phase 6 · 7 준비 (2026-11-12 06:10 KST · 실행 없이)
- **창 없이 실행** (8절 10번 일부): `conhost.exe --headless "node.exe" <스크립트>`로 띄우면 conhost · node 모두 보이는 창이 없고 node는 정상 실행됐다 (`stdout.isTTY = true` · 출력은 보이지 않는 콘솔로 감 → 데몬은 `--log <파일>`로 남긴다). 작업 스케줄러 안에서 되는지는 등록한 뒤에 본다
- `bin/install-task.ps1 -DryRun`: `conhost.exe --headless "C:\Program Files\nodejs\node.exe" "…\src\daemon.js" --config "…\config.json" --boot --log "…\data\daemon.log"` · 로그인 30초 뒤 · 가장 높은 권한 · 대화형 · 실패 시 1분 간격 3번. 기존 `hyper_hq-claude`는 `-DisableOld`를 줄 때만 끈다
- **기존 탭의 프로세스 모양** (8개 모두): `claude.exe ← cmd.exe("cmd /k claude --continue") ← WindowsTerminal.exe`. 샌드박스 래퍼 탭은 `claude.exe ← node.exe(tab.js) ← WindowsTerminal.exe`
- **기존 탭 교체 dry-run 목록** (읽기 전용 확인 · 06:10 기준 PID)

  | 슬롯 | 끌 것 | 이을 대화 |
  |---|---|---|
  | main | cmd.exe 29820 (claude 30764) | c80053ed… |
  | wt1 | cmd.exe 30940 (claude 10256) | 9df2a487… |
  | wt2 | cmd.exe 10060 (claude 31292) | a7432159… |
  | wt3 | cmd.exe 31412 (claude 32124) | 81c518d0… |
  | wt4 | cmd.exe 32016 (claude 32336) | d37520bb… |
  | wt5 | cmd.exe 32408 (claude 32752) | 52026e44… |
  | app_b | cmd.exe 32000 (claude 32400) | def0432b… |
  | session_manager | cmd.exe 32864 (claude 33144) | 53342226… (이 세션) |

- 아직 모르는 것: cmd를 강제로 끄면 그 WT 탭이 닫히는지 (8절 3번 · `closeOnExit` 기본값). 안 닫히면 옛 창에 끝난 탭이 남고, 사용자가 닫으면 된다 (대화는 새 창에서 이어짐) → 10.16에서 확인

### 10.16 Phase 7 샌드박스 교체 시험 (2026-11-12 06:16 ~ 06:31 KST · hyper_hq 메인 확답 06:16)
- 시험 방법: `claude-all.bat`과 같은 모양(`wt.exe -w <창> new-tab --title <id> -d <폴더> cmd /k claude --continue`)으로 샌드박스 슬롯 2개를 `csm-legacy` 창에 띄우고, 개발 데몬(새 상태 · `--boot` 없음)으로 `기존 탭 교체`를 예약했다. 샌드박스라 `--permission-mode plan`을 붙였다
- **8절 3번 확인 — cmd를 taskkill로 끄면 탭이 남는다**: 종료 코드 1 → 탭에 `[코드 1 (0x00000001)로 프로세스 종료됨]` · `이제 Ctrl+D 이 터미널을 닫거나 Enter 키를 눌러 다시 시작할 수 있습니다`가 남고, 창 위에 `고급 프로필 설정에서 종료 동작을 구성할 수 있습니다` 안내 줄이 뜬다. 이 탭에서 Enter를 누르면 `cmd /k claude --continue`가 다시 떠서, 새 래퍼 탭과 **같은 대화를 두 곳에서 열게 된다**
- **종료 코드 0으로 끝내면 탭이 닫힌다**: `TerminateProcess(핸들, 0)`로 cmd를 끝내자 WT가 그 탭을 바로 닫았다 (WT 설정에 `closeOnExit`이 없음 = 기본값). 창의 마지막 탭이 닫히면 창도 닫힌다
  - 그래서 교체는 cmd 탭을 이렇게 끈다: claude와 그 하위는 `taskkill /T /F` → cmd는 같은 핸들로 실행 파일 이름(`cmd.exe`) · 실제 시작 시각을 다시 확인한 뒤 종료 코드 0 (`src/win/kill.js` `exitZero` · 실패하면 cmd도 taskkill하고 `교체 · 탭 남음` 경고)
  - 단위 테스트에서 이 테스트가 띄운 `cmd.exe`로 실제 확인: 종료 코드 0 · 시작 시각이 다르면 거부 · `cmd.exe`가 아니면(node) 거부
- **WT는 `wt.exe`를 부른 쪽의 환경 변수를 새 탭에 넘긴다**: 이 세션에서 띄운 시험용 기존 탭이 `CLAUDE_CODE_CHILD_SESSION`을 물려받아 `Transcript saving is off` 경고가 뜨고 세션 목록에도 올라오지 않았다. 실제 기존 탭(작업 스케줄러에서 뜸)과 래퍼 탭(래퍼가 세션 변수를 뺌 · 10.11)은 상관없다. 시험 도구도 같은 변수를 빼고 띄워야 한다
- slot-a는 `--continue`로 `No conversation found to continue`가 났다 (그 대화가 print 모드에서 시작됨 · 10.4와 같은 현상) → 시험용 기존 탭은 `cmd /k claude --resume <id>`로 띄웠다 (교체 대상 확인 규칙 `cmd /k claude …`에 맞음)
- **교체 결과**: `교체 예약` 06:29:32 → `교체 시작 · slot-a cmd 25284 · slot-b cmd 23972` 06:29:57 (모두 쉰 지 45초 넘음) → `띄움` 2개 06:29:59 → **`교체 끝 · 세션 2개`** 06:30:08
  - 옛 창은 두 탭이 닫히면서 저절로 없어졌다. `교체 · 탭 남음` 경고 없음
  - 새 창(`csm-dev`)에 래퍼 탭 2개가 슬롯 순서로 떴고, 같은 sessionId(a803f9e2… · 867fa662…)로 이어졌다. 이어서 진행 메시지는 보내지 않았다 (`launchReason: cutover`) · 기록 저장 정상
- UI Automation으로 WT 창 하나(핸들 지정)의 탭 이름을 읽을 수 있다 (읽기만). 시험 중 남은 끝난 탭 2개는 그 창의 탭 닫기 단추로 닫았다 (샌드박스 창만)
- 실제 작업 창(핸들 132930)의 탭 이름만 읽어 봄 (06:35 · 입력 없음): 관리 대상 8개(main · wt1~wt5 · app_b · session_manager)가 슬롯 순서대로 있고 다른 탭은 없다 → 실제 교체 때 8개 탭이 모두 닫히면 옛 창도 닫힌다

### 10.17 로그인 구분 (2026-11-12 06:40 KST)
- 작업 스케줄러의 「실패하면 다시 실행」은 같은 동작(`--boot` 포함)을 다시 실행한다 → 데몬은 `--boot`만으로는 로그인 직후인지 오류 뒤 재실행인지 모른다
- `C:\Windows\System32\whoami.exe /logonid` → `S-1-5-5-0-1252365` (로그인 세션 SID 한 줄 · 언어 설정과 상관없음). 로그인할 때마다 바뀌고 같은 로그인 안에서는 그대로다 → `--boot`는 로그인 한 번에 한 번만 띄운다 (SPEC 17)
- 빠른 시작(Fast Startup)을 켜 둔 PC는 전원을 껐다 켜도 부팅 시각(가동 시간)이 이어질 수 있어 부팅 시각은 기준으로 쓰지 않았다. 로그인은 껐다 켜면 언제나 새로 한다
- Git Bash의 `whoami`는 GNU 것이라 `/logonid`를 모른다 → 절대 경로로 부른다

### 10.18 작업 스케줄러로 실행 (2026-11-12 07:57 ~ 08:00 KST · 사용자 승인 · hyper_hq 메인 확답)
- `bin/install-task.ps1` 등록 → `Start-ScheduledTask`: `conhost.exe --headless` → `node daemon.js`. 둘 다 창 없음(MainWindowHandle 0) · WT 창 목록 그대로 · 결과 코드 267009(실행 중) → **8절 10번 확인**
- 127.0.0.1:8765: `/healthz` 200 · Tailscale 헤더 없는 `/api/status` · `/`는 403 (설계대로) · 첫 점검 `기록 확인 · Fable 한도 · 복귀 2026-11-14 (토) 13:00` (dry-run)
- **`Stop-ScheduledTask`는 conhost만 끄고 node는 남긴다**: 작업은 「준비」로 바뀌는데 데몬은 포트와 잠금을 쥔 채 돌아서, 다시 실행하면 「이미 실행 중」으로 실패한다
  - 데몬이 부모 pid를 2초마다 보고, 없어지면 정상 종료한다 (`종료 · 부모 <pid> 끝남` · 잠금 지움). 실행 → 멈춤 → 다시 실행 확인
  - 처음 띄운 데몬(고치기 전 코드)은 그래서 남아 있었다 → 이름 `node.exe` · 명령줄(이 폴더 `src\daemon.js` · `config.json`) · 실제 시작 시각 = 잠금 파일 값 · cwd를 확인하고 껐다

### 10.19 tailscale serve (2026-11-12 08:03 ~ 08:06 KST · 사용자 승인 · hyper_hq 메인 확답)
- 사용자가 관리 콘솔에서 HTTPS 인증서를 켬 (08:03 · `CertDomains: ["my-pc.example.ts.net"]`)
- `tailscale serve --bg --https=443 http://127.0.0.1:8765` → `https://my-pc.example.ts.net (tailnet only) |-- / proxy http://127.0.0.1:8765` (funnel 아님)
- 켜기 전 열린 포트 (읽기만): 3000 app_b(node · 모든 주소) · 7900 hyper_hq 서버 · 8000 python(127.0.0.1) · 8765 이 데몬. 443 · 80을 쓰는 곳 없음
- serve는 설정한 포트(443)만 넘긴다. 켜기 전후로 tailnet 주소(100.x.y.z)의 3000 · 7900 연결이 그대로 됐다 (연결만 · 요청 없음)
- 이 PC에서 tailnet 주소로 시험:
  - `/healthz` · `/api/status` · `/` 200
  - **8절 9번 확인**: 클라이언트가 보낸 `Tailscale-User-Login: someone@example.com`(그리고 `Tailscale-User-Name`)은 serve가 진짜 값으로 바꾼다 → 200 (그대로 넘겼다면 허용 목록에 없어 403, 둘 다 붙였다면 「a, b」로 합쳐져 403)
  - serve는 `Host`를 그대로 넘긴다 → Origin이 tailnet 주소인 POST가 CSRF 검사를 통과(200 · 바뀐 것 없음) · Origin 없는 POST는 403
  - 엉뚱한 `Host`는 serve가 421로 막는다 (데몬까지 오지 않음)

### 10.20 세션 목록의 처음 보는 status (2026-11-12 08:10 KST)
- 확인 데몬(06:37)과 운영 데몬(08:02)이 `세션 목록 형식 · fields: status`를 한 번씩 남겼다 — 어떤 세션 파일의 `status`가 `busy` · `idle`이 아닌 때가 있었다 (데몬마다 파일별 한 번만 남겨서 어느 파일 · 어떤 값인지는 모름 · 지금은 8개 모두 busy/idle)
- 그때까지는 그런 파일을 통째로 버렸다 → 그 순간 그 슬롯은 「안 떠 있음」으로 보인다 → 기존 탭 교체가 마침 그때 돌면 살아 있는 기존 탭 옆에 래퍼 탭을 또 띄워 **같은 대화를 두 곳에서 열 수 있었다**
- 고침: (1) 처음 보는 status는 버리지 않고 「작업 중」으로 본다(`세션 상태 값 · <값> → 작업 중으로 봄`을 값마다 한 번) — 교체 · 재시작은 기다리고 슬롯은 떠 있는 것으로 보인다 (2) 못 읽은 세션 파일이 있으면 교체는 기다린다 (3) 교체에서 탭을 띄우기 직전에 세션 목록을 다시 읽어 그 폴더에 살아 있는 대화형 claude가 있으면 띄우지 않는다(`교체 · 띄우기 안 함`)
- 표본 수집(0.3초마다 · 파일 이름 · status · entrypoint만)으로 확인: **`"shell"`** — 턴은 끝났는데 뒤에서 셸(백그라운드 작업)이 돌고 있는 세션 (08:12:39 · 이 세션이 표본 수집기를 띄워 둔 채 쉼). 이것을 작업 중으로 보는 것이 맞다 — 재시작하면 `taskkill /T`가 그 작업까지 끈다
  - 그래서 교체 예약(08:12:28) 뒤 이 세션이 `shell`로 보여 교체가 기다렸다 (사용자가 알려 줌) → 표본 수집기를 끔. 교체 · 재시작 전에는 이 세션도 백그라운드 작업을 남기지 않는다

### 10.21 실제 기존 탭 교체 (2026-11-12 08:12 ~ 08:21 KST · 사용자 승인 · hyper_hq 메인 확답 3번)
- 예약 08:12:28 → (이 세션의 백그라운드 셸로 기다림 · 끈 뒤) **08:16:52 시작** (8개 cmd · 확인 8/8) → 08:16:59 래퍼 탭 8개 (Opus · max) → **08:17:05 `교체 끝 · 세션 8개`** (13초 · 경고 없음)
- 옛 창(WT 프로세스 31600)은 탭 8개가 모두 닫히면서 프로세스째 끝났다. 새 창 `csm-workers`는 새 WT 프로세스(12080 · 관리자)에 떴다
- 8개 모두 같은 sessionId로 이어짐 (main c80053ed · wt1 9df2a487 · wt2 a7432159 · wt3 81c518d0 · wt4 d37520bb · wt5 52026e44 · app_b def0432b · 이 세션 53342226)
- 세션 사이 메시지 이름은 재시작하면 바뀐다 (hyper_hq main `hyper-hq-0e` → `hyper-hq-27`) → 다시 `ListAgents`로 찾는다. 다시 뜬 hyper_hq main은 「Remote Control로도 연결됨」으로 보였다 (8절 6번 일부)
- ④ `hyper_hq-claude` 비활성 (삭제 안 함) · `hyper_hq`(실행 중) · `hyper_hq-tray` 그대로. hyper_hq 메인이 확인: 7900 두 주소 200 · 트레이 1개 · 저장소 깨끗 · 세션 이름 정상
- **8절 16번 확인 — WT 명령줄로는 탭을 옮길 수 없다**: 공식 문서(command-line-arguments · 2025-11-10)의 하위 명령은 `new-tab` · `split-pane` · `focus-tab` · `move-focus` · `move-pane` · `swap-pane`뿐이고, 탭 순서를 바꾸는 것은 없다 (`move-pane --tab`은 창을 다른 탭으로 옮기는 것). 탭 순서는 전체 실행(로그인 · 교체) 때만 맞춰진다 → 사용자 요청으로 session_manager를 1번으로 (지금 창은 끌어서 옮기거나 다음 로그인부터)

### 10.22 백그라운드 셸의 프로세스 모양 (2026-11-12 08:30 KST · 이 세션에서 시험)
- Bash 도구(백그라운드): `claude.exe → bash.exe(Git\bin) → bash.exe(usr\bin) → bash.exe → <프로그램>` · 셋 다 같은 `-c "source <snapshot> … && eval '<명령>' < /dev/null && pwd -P >| …-cwd"`. 명령 속 작은따옴표는 `'"'"'` (명령줄에서는 `'\"'\"'`), 큰따옴표는 `\"`
- PowerShell 도구: `claude.exe → cmd.exe /d /s /c "chcp 65001 & powershell.exe … -Command $__claudeCodeScript = $env:CLAUDE_CODE_SHELL_LAUNCHER_SCRIPT; … Invoke-Expression …"` → **명령이 환경 변수로 넘어가고 바로 지워져서 명령줄로는 안 보인다** → 그 아래에서 도는 프로그램만 적는다
- MCP 서버 같은 것은 claude 바로 아래의 셸이 아닌 프로세스라 셸로 세지 않는다
- 프로세스 표 전체(약 290개 · 명령줄 포함)를 PowerShell 한 번으로 읽는 데 약 0.9초 → 셸 상태인 슬롯이 있을 때만 1분에 한 번 읽는다

### 10.23 답 대기 — 세션 목록 `status: "waiting"` (2026-11-12 08:45 KST · claude.exe 2.1.322 안의 코드를 읽기만)
- 세션 목록 파일의 키 (값은 보지 않음): `pid sessionId cwd startedAt procStart version peerProtocol peerFeatures kind entrypoint pidDomain asksForConvertedSkills messagingSocketPath name nameSource nameSince updatedAt status statusUpdatedAt bridgeSessionId` (+ 기다릴 때 `waitingFor`)
- Claude Code가 상태를 정하는 곳: 기다릴 이유가 있으면 `{status: "waiting", waitingFor: <이유>}`, 아니면 `busy`(응답 중) / `idle`. 이유: 입력 요청(elicitation) → `"input needed"` · 맨 위 대화 창 → 그 창의 이름표(대부분 `"dialog open"` · `"goal proposal"`) · `"worker request"` · `"sandbox request"` · 로컬 명령 창 → `"dialog open"`. 턴이 끝났는데 백그라운드 셸이 있으면 `"shell"` (10.20)
- 실제 기록과 맞음: 이 세션이 질문 창(AskUserQuestion)을 띄운 시각 06:37:13 · 확인 데몬의 `세션 목록 형식 · fields: status` 06:37:26 · 답 07:55:47 (기록의 tool_use → tool_result) → 질문 창 = `waiting` (08:02 경고는 `shell`)
- `bridgeSessionId`(`session_` + 영문 · 숫자)는 이 세션의 Remote Control 주소 `https://claude.ai/code/session_…`와 같다 → 대시보드 `열기` 링크
- 글로 묻고 턴을 끝낸 경우는 `idle`이라 구분할 수 없다 (대화 내용을 읽어야 함 · 하지 않음)

### 10.24 Claude Code 설치 · 업데이트 (2026-11-12 09:00 KST · 읽기 · 이미 최신일 때 `claude update` 한 번)
- 설치 모양 (네이티브 설치): 실행 파일 `~/.local/bin/claude.exe` (346,496,160 바이트 = 지금 버전의 복사본) · 버전마다 `~/.local/share/claude/versions/<버전>` (2.1.319 · 2.1.321 · 2.1.322 — 11-06 · 11-10 08:27 · 11-10 11:48, 스스로 업데이트한 흔적)
- `claude update --help`: 「Check for updates and install if available」 · 확인만 하는 옵션은 없다
- 최신 버전 주소 (claude.exe 안의 코드): `https://downloads.claude.ai/claude-code-releases/<채널>` → 버전 글자 한 줄. 09:00 기준 `latest` = 2.1.322 · `stable` = 2.1.311. 채널은 settings.json `autoUpdatesChannel` (`latest`)
- `claude update` (data/probe · 세션 환경 변수 뺌 · 이미 최신): 1.2초 · 종료 코드 0 · 출력 `Current version: 2.1.322` / `Checking for updates to latest version...` / `Claude Code is up to date (2.1.322)`. 세션 목록 파일 · 대화 기록은 생기지 않았다
- Windows에서 claude.exe가 잠겨 바꾸지 못하면 Claude Code는 `windows_running_exe_lock` (`Failed to install new version of claude (running executable is locked)`)로 끝낸다 → 세션이 떠 있으면 업데이트가 실패할 수 있다 (실패하면 `업데이트 실패 · claude.exe 잠김` 로그). 실제 새 버전 설치는 아직 못 봤다 (새 버전이 나와야 함)

### 10.25 세션 탭에 입력 넣기 (2026-11-12 09:10 KST · 시험용 콘솔)
- 다른 프로세스의 콘솔에 붙어(`FreeConsole` → `AttachConsole(pid)` → `CONIN$`) `WriteConsoleInputW`로 키 이벤트(글자마다 누름 · 뗌 · UnicodeChar)를 쓰면, 그 콘솔에서 날것 입력을 읽는 node가 그대로 받는다: 한글 문장 + Enter → `…\r` · Esc → `\u001b` (test/commands.test.js 실제 시험)
- 시험용 콘솔은 `conhost.exe --headless`로 만든다. **이 모드의 conhost는 자기 표준 입력을 터미널 연결로 쓴다** → `stdio: 'ignore'`(NUL)이면 바로 끝나고, 열린 파이프를 줘야 산다 (작업 스케줄러에서 데몬을 띄울 때는 문제없었다)
- **실제 Claude Code 화면 확인** (09:22 ~ 09:26 · hyper_hq 메인 확답 · 샌드박스 slot-b · Sonnet low · plan 모드 · 개발 데몬 API로 보냄)
  - 작업 재개 (쉬는 중): 글이 사용자 메시지로 제출되고 응답이 시작됨 (`대기` · 2초)
  - 마치고 중단 (긴 응답 중): 넣은 글이 **대기열**로 들어감 (입력칸 `Press up to edit queued messages` · `ctrl+x ctrl+s to send now`) → 하던 응답(숫자 600줄)이 끝난 뒤 전달 → 한 일 · 남은 일을 짧게 남기고 `이제 대기합니다`로 멈춤. 도구 없이 글만 쓰는 응답이라 끝난 뒤 전달됐다 (도구를 여러 번 쓰는 긴 작업이면 도구 사이에 전달된다)
  - 즉시 중단 (긴 응답 중): Esc 한 번에 109줄째에서 `Interrupted · What should Claude do instead?` · 1초 안에 쉼
- **고친 것**: 처음 시험에서 마치고 중단이 거절됐다 — 데몬이 명령을 볼 때 쓰는 상태가 마지막 점검(최대 15초 전) 것이라 「응답 중」을 「쉼」으로 봤다. 명령을 받으면 그 자리에서 다시 점검한 뒤 정한다 (안 맞으면 `상태 바뀜`)
- 상태줄에 주간 한도 91%가 보여 시험은 짧게 했다 (Sonnet low · 숫자 쓰기 몇 번)

### 10.26 첫 실제 Fable 복귀 — 한꺼번에 주간 한도 7% (2026-11-14 18:39 KST · 운영 로그 읽기)
- 초기화는 13:00이었지만 PC가 18:39에 켜졌다. 순서: 데몬 `--boot` → 탭 8개를 Opus로 띄움(상태에 남아 있던 모드 = opus) 18:39:21 → 8초 뒤 `Fable 확인 · 풀림` → `전환 · Opus → Fable` 18:39:29 → 쉰 지 45초가 지난 슬롯부터 15초에 하나씩 `재시작 · Fable · 이어서 진행` 18:40:21 ~ 18:42:06
- 결과: 8개 모두 같은 대화로 Fable에 떴고 경고는 없었다 (수용 기준 A4를 실제로 확인 · WORKPLAN Phase 8)
- **비용**: 사용자가 본 것 — 주간 한도가 한 번에 7% 줄었다. 그때 세션 문맥은 388k ~ 723k, 합계 약 483만 토큰이었다. 모델이 바뀌면 프롬프트 캐시를 쓸 수 없어서, 이어서 진행 메시지 한 번에 Fable이 대화 전체를 처음부터 다시 읽는다
- 반대 방향(한도 → Opus)도 Opus가 전체를 한 번 읽지만, 그때 Fable은 이미 막혀 있어서 미리 줄일 방법이 없다
- 그래서: Fable로 바뀌기 전에 바뀌기 전 모델(Opus)로 먼저 압축한다 → SPEC 8.2 (사용자 요청 2026-11-14)
  - 압축은 이미 확인된 길을 쓴다: 제자리 재시작 + 첫 입력 `/compact` (10.12 · 8절 17번). 탭에 `/compact`를 쳐 넣는 방법(콘솔 입력)은 쓰지 않는다 — 입력칸에 쓰다 만 글이 있으면 섞여 들어가고, 슬래시 메뉴 동작을 따로 확인해야 한다

### 10.27 전환 전 압축 — 샌드박스 끝에서 끝까지 · 압축 뒤 실제 문맥 (2026-11-14 19:17 ~ 19:24 KST)
- 방법: 샌드박스 slot-b(대화형 · plan 모드 · 문맥 55k) 하나. 데몬은 시험 스크립트 안에서, 래퍼는 숨은 콘솔(`conhost --headless`)에서 띄웠다 — WT 창을 만들지 않았다. Opus로 띄운 뒤 수동 Fable 복귀(probe 건너뜀)
- 결과 (로그 그대로): `전환 · Opus → Fable` 19:17:59 → `전환 전 압축 · slot-b / 문맥 55k` · `재시작 · Opus · max · 압축` 19:18:01 → `압축 · 56k → 10k` 19:20:56 (압축 171초) → 쉰 지 10초(시험 설정) 뒤 `재시작 · Fable · 이어서 진행` 19:21:06 → Fable 응답
  - 확인한 것: 띄울 때 쓴 사양 그대로(`--model opus --effort max "/compact"`) 다시 뜬다 · 압축 흔적을 보고 전환을 잇는다 · 같은 대화(sessionId)다 · 재시작 횟수는 한 번으로 센다
- **압축 뒤에도 문맥이 0에 가깝지는 않다**: 이 작은 세션에서 Fable 첫 요청은 52.9k(전부 캐시 쓰기)였다. 압축 전 55.5k와 거의 같다. 기록의 `postTokens`(10k)는 요약 크기일 뿐이고, 실제 요청에는 시스템 글 · 도구 정의 · CLAUDE.md · 다시 붙는 파일이 더해진다
- 큰 세션의 실제 값 (이 세션 기록의 자동 압축 두 번 · 숫자만 읽음): 967k → 압축 뒤 첫 요청 74.8k · 972k → 79.5k. 곧 **압축 뒤 문맥은 원래 크기와 상관없이 75k ~ 80k**다
- 그래서 기준(`preSwitchCompact.minTokens`) 기본값을 200k로 정했다. 그보다 작으면 줄어드는 양(수만 토큰)에 비해 요약으로 잃는 것과 3분이 아깝다
- 어림: 운영 세션 8개(388k ~ 723k · 합계 483만)가 Fable로 넘어갈 때 Fable이 읽는 양이 약 483만 → 약 62만 토큰으로 준다 (87% 감소). 전체를 한 번 읽는 일은 Opus가 한다
- 덤으로 본 것: 이어서 진행 메시지 한 번에 Fable(max)이 출력 14k 토큰을 썼다 (할 일이 없다는 결론까지의 생각). 복귀 때 모든 슬롯에 보내는 이 메시지에도 비용이 있다 — 사용자가 정한 것이라 그대로 두고 보고만 한다

### 10.28 PowerShell 7 설치 뒤 — 환경 변수가 세션에 닿는 길 (2026-11-14 19:30 ~ 20:30 KST)
- 배경: hyper_hq 메인이 사용자 지시로 PowerShell 7.6.10 LTS를 설치했다 (`C:\Program Files\PowerShell\7\pwsh.exe` · 시스템 PATH · 5.1은 그대로 · WT 기본 프로필도 PowerShell 7). 세션을 그것으로 다시 띄우는 일은 이 프로젝트 몫이 됐다 (사용자 지시)
- **제자리 재시작으로는 새 PATH가 닿지 않는다** (확인): 레지스트리 시스템 PATH에는 `PowerShell\7`이 있는데, 이 세션(옛 래퍼가 띄운 claude)의 PATH에는 없고 `pwsh`를 이름으로 찾지 못한다. 길은 작업 스케줄러 → 데몬 → `wt.exe`(부른 쪽 환경을 새 탭에 넘김 · 10.16) → 래퍼 → claude이고, 래퍼가 뜰 때 받은 환경을 계속 쥐고 넘긴다
- 고친 것
  - 래퍼가 claude를 띄울 때마다 레지스트리의 시스템 · 사용자 PATH를 다시 읽는다 (`src/win/env-path.js` · 약 150ms · 못 읽으면 그대로). 가짜 claude로 확인: 래퍼를 빈약한 PATH로 띄워도 claude에는 레지스트리의 모든 항목이 보인다
  - 이미 떠 있는 래퍼는 옛 코드라, 한 번은 탭째 다시 떠야 한다 → 탭 다시 만들기 (SPEC 11.1)
  - `powershell.exe`(5.1)는 이름이 아니라 자리(`%SystemRoot%\System32\WindowsPowerShell\v1.0`)로 부른다 — PATH가 빈약하면 조용히 못 찾던 것을 시험이 잡았다
- **이 프로젝트의 PowerShell 사용**: 프로세스 조회(CIM) · 종료 코드 0 · 콘솔 입력(Add-Type) · PATH 읽기 · 작업 등록 스크립트. 모두 5.1로 돌고 7로 바꿀 이유가 없다 (5.1은 늘 있고 시작이 빠르다)
- app_b가 실제로 돌려 확인해 알려 준 것 (다른 프로젝트 담당이 각자 고친다 · 사용자 지시)
  1. PowerShell 7.6은 WinRT 형식(`Windows.UI.Notifications…`)을 못 읽는다 → 스크립트에서 Windows 알림을 직접 띄우는 코드는 7에서 실패한다
  2. PowerShell 7 아래에서 뜬 cmd · bash · node가 `powershell.exe`(5.1)를 부르면, 5.1의 `PSModulePath` 앞에 7의 모듈 폴더가 와서 일부 명령이 깨진다 (`Get-FileHash` · `New-Guid` · `Get-WmiObject` · 보안 모듈 등). `Get-CimInstance` · `Get-ScheduledTask` · `Add-Type` 등은 그대로 된다
  - 이 프로젝트는 깨지는 명령을 쓰지 않는다 (소스 · 스크립트 전체 확인). 그래도 5.1을 부를 때 `PSModulePath`에서 7의 모듈 폴더를 뺀다 (`win/proc.js` `ps51Env`)

### 10.29 탭 다시 만들기 — 샌드박스 끝에서 끝까지 (2026-11-14 20:24 KST · hyper_hq 메인 「진행해도 됨」 뒤)
- 방법: 샌드박스 slot-a · slot-b (plan 모드 · 실제 claude · 실제 WT 창 `csm-dev`) · 데몬은 시험 스크립트 안에서 · 따로 둔 data 폴더
- 결과 (로그 그대로): `띄움` 둘 20:24:50 → `다시 만들기 예약 · 탭 2개` 20:24:54 → (쉰 지 10초 · 시험 설정) `다시 만들기 시작 · slot-a slot-b` 20:25:04 → `띄움` 둘 20:25:06 → `다시 만들기 끝 · 세션 2개` 20:25:10
- 확인: 같은 sessionId 둘 · 래퍼 pid와 claude pid가 모두 새것 · 옛 프로세스 없음 · 다시 뜬 세션에 입력 없음(`띄움 · Fable`) · 창의 마지막 탭이 닫히면 창도 닫히고 새 창이 생긴다 · WT 기본 프로필이 PowerShell 7로 바뀐 뒤에도 탭 실행(명령을 직접 줌)은 그대로다
- 닫는 길은 `빼기 · 세션도 종료`와 같다: 종료 의도 → claude 끔 → 래퍼가 받아 종료 코드 0으로 끝남 → 탭 닫힘. 끝낼 때 걸린 시간은 2초 안쪽

### 10.30 운영 반영 · 운영 탭 다시 만들기 예약 (2026-11-14 20:30 KST)
- 운영 반영: 데몬 pid 35600 (`964bfc7`) → 4600 (`0808029`) · 20:30:58 시작 · 슬롯 8개 모두 래퍼 탭 그대로 · `caps.recreate: true` · Claude Code 2.1.325
- **반영 중 실수 (재시작 명령을 잘못 짬)**: 사전 점검을 `127.0.0.1`의 `/api/status`로 했다. 이 주소는 신원 헤더가 없어 거부된다 (SPEC 15 · 로컬은 `/healthz`만). 명령이 거기서 멈추지 않아 옛 데몬이 끝나기를 기다리지 않고 바로 다시 시작했고, 새 데몬은 `이미 실행 중 (pid 35600)`으로 끝났다 (20:30:35). 옛 데몬은 20:30:38에 끝났고, 20:30:58에 다시 시작할 때까지 20초 동안 데몬이 없었다
  - 영향: 세션 · 탭은 그대로다 (래퍼는 데몬이 없으면 기다린다) · 그 20초 동안은 화면과 한도 감지가 멈췄다
  - 확인한 사실: `Stop-ScheduledTask`는 데몬이 끝나기 전에 돌아온다 (데몬은 부모가 끝난 것을 보고 몇 초 뒤 끝난다 · 로그 `종료 · 부모 … 끝남`) · 그 사이에 시작한 새 데몬은 잠금에 막혀 끝난다 · 아무것도 다시 띄워 주지 않는다
  - 남은 일: 반영 절차를 스크립트로 — 점검이 실패하면 멈추고, 옛 데몬이 끝난 것을 확인한 뒤에만 시작 (WORKPLAN)
- 예약: 화면 단추와 같은 요청 (`POST /api/recreate` · `Origin` 헤더가 있어야 받는다)으로 20:32:43 `다시 만들기 예약 · 탭 8개` · 바로 앞에 hyper_hq 메인에 알림 · 그때 다른 세션 7개는 모두 대기

### 10.31 운영 탭 다시 만들기 결과 · PowerShell 5.1 대 7 실측 (2026-11-14)
- 실행 (로그 그대로): 20:34:46 `다시 만들기 시작` (8개) → 20:34:48 `띄움` 8개 → 20:34:59 `다시 만들기 끝 · 세션 8개` · 경고 없음 · 모두 래퍼 탭 · 기존 탭 0
- 확인: 다시 뜬 이 세션의 PowerShell 도구가 7.6.10 (Core) · `pwsh` = `C:\Program Files\PowerShell\7\pwsh.exe` · Bash 도구의 PATH 에도 `PowerShell\7` 있음 → 최신 PATH 가 claude 까지 간다 (SPEC 10)
- 데몬이 부르는 PowerShell 을 7 로 바꾸면 나아지나 — 데몬의 실제 스크립트를 양쪽으로 7번씩 (첫 번 빼고 중앙값 · 결과는 모두 같음):

| 스크립트 | 5.1 | 7 |
|---|---|---|
| 시작만 | 130ms | 162ms |
| 프로세스 몇 개 확인 (점검마다) | 294ms | 357ms |
| 프로세스 표 전체 (백그라운드 셸 찾기) | 306ms | 393ms |
| 레지스트리 PATH (claude 띄울 때) | 139ms | 185ms |
| Add-Type 컴파일 (입력 보내기 · 종료 코드 0으로 끝내기) | 230ms | 431ms |

- 결론: 7 이 20 ~ 90% 느리고 결과는 같다. 7 에서만 되는 기능은 쓰는 것이 없다 → 5.1 그대로 (`win/proc.js` · 늘 있는 것을 자리로 부른다)

### 10.32 하이브리드 구성 점검 · 전환 후 이어서 진행 (2026-11-16)
- 사용자가 대시보드에서 바꾼 구성 (00:51 ~ 00:52): session_manager · hyper_hq · app_b = `자동` · hyper_hq-wt1 ~ wt5 = `Opus` 고정 (띄운 것 Opus · max). 자동 전환 켜짐 · 모드 fable
- 이 구성에 코드가 따로 필요한지 확인한 것 (필요 없음)
  - 한도 판정은 오류 종류로 한다: 글이 `You've reached your Fable limit`로 시작하면 Fable 한도 · `model_requires_usage_credits`는 그때 모델이 Fable일 때만 · `rate_limit`은 일반 한도 (`claude/transcript-lines.js`). Opus 작업 세션이 일반 한도에 걸려도 모드는 바뀌지 않는다
  - 모드가 바뀌면 실행 사양이 달라지는 슬롯(`자동`)만 적용 대기가 된다. `Opus` 고정은 양쪽 방향 모두 그대로다 (`engine/mode.js` · SPEC 6.1)
  - 복귀 판단(probe · 초기화 시각)과 처음 뜰 때의 모드 판단은 슬롯이 무슨 모델로 떠 있는지와 상관없다 (기록의 Fable 한도 · Fable 응답 시각만 본다)
  - 실제 모양(자동 3 + Opus 고정 1)으로 한도 → Opus → 복귀를 시험으로 돌려 봤다 (`test/resume-switch.test.js`)
- 사용자가 본 것: 슬롯 설정을 `지금`으로 바꾸자 다섯 세션 모두 `재시작 · Opus · max · 이어서 진행` — 쉬던 세션인데도 메시지가 갔다. 설정 변경으로 다시 띄울 때는 늘 보내고 있었다 (모드 전환으로 Opus로 갈 때도 같다)
- 고친 것: 설정 `전환 후 이어서 진행` = `모두`(기본 · 전과 같음) · `끊긴 세션` · `없음` (SPEC 9)
  - `끊긴 세션`은 끄는 순간에 정한다 (한도 오류로 멈춰 있음 · 작업 중에 끔). 한도는 계정 단위라 다른 세션에는 몇십 초 뒤에 오므로 모드가 바뀌는 순간에는 알 수 없다
  - 같이 드러난 것: 메시지 없이 Opus로 다시 띄운 세션은 응답이 없어서 기록의 마지막 줄이 계속 Fable 한도 오류다 → 화면에 `Fable 한도`로 남고 작업 명령도 못 보낸다. 래퍼가 그 오류 뒤에 Fable이 아닌 모델로 다시 띄웠으면 멈춘 것으로 보지 않게 했다 (`engine/views.js` `stoppedOf`). 메시지를 보내는 경우에도 첫 응답 전까지 `Fable 한도`로 보이던 것이 같이 고쳐진다
- 같은 날 이어서 (사용자: 나머지도 같은 조치): 수동 `세션 재시작` · 옛 버전 세션 재시작(Claude Code 업데이트)도 같은 설정을 따른다. 범위가 넓어져 이름을 `이어서 진행`(`resumeOnRestart`)으로 바꿨고, 옛 이름으로 저장된 값(사용자가 고른 `끊긴 세션`)은 읽을 때 옮긴다. 정하는 때도 끄는 순간으로 맞췄다 (쉴 때를 기다리는 동안 설정을 바꾸면 바꾼 값)
- 화면 글자: `재시작 후 이어서 진행`은 폰 폭 360(흔한 안드로이드 폭)에서 두 줄이 되고 마지막 글자 하나가 떨어진다 (캡처로 확인 · `전환 후 이어서 진행`은 한 줄이었다) → `이어서 진행`으로 줄였다 (폭 320에서도 한 줄). 부품의 치수는 건드리지 않는다 (DESIGN)
- 그대로 둔 것 (설정과 상관없이 보낸다): `Fable 한도 풀림`(Fable 고정 슬롯 — 끊긴 일을 이으려고 다시 띄우는 것)

### 10.33 셸 탭 — 탭의 첫 프로세스를 보통 PowerShell 로 (2026-11-18 · 사용자 요청)
사용자: 래퍼가 탭을 쥐고 있는 방식(`[csm] …` · `세션 종료됨 — Enter / q`)이 마음에 들지 않는다. 탭을 직접 다룰 때 보통 터미널 그대로였으면 한다.

- 이 PC의 평소 터미널: Windows Terminal 기본 프로필 = `PowerShell`(PowerShell 7.6.10) · PSReadLine 2.4.5 · 프로필 파일 없음 · WT 설정에 `closeOnExit` 없음(기본값)
- 스크립트 실행 정책: PowerShell 7은 LocalMachine `RemoteSigned`(로컬 스크립트는 돈다) · Windows PowerShell 5.1은 정해 둔 것이 없어 기본 `Restricted`(`-File`이 막힌다) → 셸 탭은 PowerShell 7로만 띄우고, 없으면 래퍼 탭으로 띄운다
- **바깥에서 넣은 키 하나로 프롬프트의 셸이 명령을 실행하게 할 수 있다** (보이지 않는 콘솔 `conhost.exe` + `Start-Process -WindowStyle Hidden`에서 확인 · WT는 쓰지 않음)
  - 셸에 `Set-PSReadLineKeyHandler -Chord F24`를 걸어 둔다: 입력 줄이 비어 있으면 `Insert` + `AcceptLine` (`GetBufferState`로 본다)
  - 다른 프로세스가 그 콘솔에 붙어(`AttachConsole`) F24 키 이벤트(가상 키 0x87 · 글자 없음)를 쓴다 (`WriteConsoleInput` — 작업 명령과 같은 방식)

  | 셸의 상태 | F24를 넣으면 |
  |---|---|
  | 빈 프롬프트 | 바로 실행된다 |
  | 무언가 쳐 둔 프롬프트 (`abc`) | 아무 일도 없다 (쳐 둔 것 그대로) · Esc로 지운 뒤 넣으면 실행된다 |
  | PowerShell 명령이 도는 중 (`Start-Sleep 4`) | 키가 기다렸다가 프롬프트로 돌아온 뒤 실행된다 (3초 뒤) |
  | 다른 프로그램이 앞에서 도는 중 (날것 입력을 읽는 node) | 그 프로그램에는 아무것도 들어가지 않는다 (같이 넣은 `x`만 받았다) |

- PSReadLine 안에서 직접 claude를 돌리는 방법(대기 이벤트 `OnIdle` · 키 처리 안에서 실행 · 읽기 취소)은 쓰지 않는다: 읽기 스레드가 콘솔 입력을 기다리는 채로 남아 첫 키를 가로챌 수 있다 (PSReadLine 구조 — 확인은 하지 않았다). 명령 줄에 넣고 받아들이게 하면 사람이 친 것과 같은 길이다
- `-NoExit -File` 스크립트가 도는 중(탭이 막 열렸을 때)에도 `$Host.SetShouldExit(0)` + `exit`로 셸이 끝난다 (시험으로 확인). `exit`만으로는 스크립트만 끝나고 `-NoExit` 때문에 셸이 남는다
- 자동 시험에 실제 PowerShell 7을 넣었다 (`conhost.exe --headless` · 가짜 claude · `test/tab.test.js` 끝): 탭 열림 → claude → 프롬프트 → 인자를 붙인 `claude`는 보통 claude로 → 쳐 둔 줄이 있으면 키를 넣어도 그대로 → 지우면 실행 → 종료 의도로 셸이 끝남 (8초)
- 진짜 claude로 끝에서 끝까지 (샌드박스 `slot-b` · Sonnet · plan 모드 · 개발 데몬 `config.dev.json` · 창 없는 콘솔 · 메시지를 보내지 않아 토큰 0 · 20:53 ~ 20:55)

  | 한 일 | 본 것 |
  |---|---|
  | 탭 열기 | `pwsh` → `node bin\tab.js --shell` → `claude` · 상태 `대기` |
  | 대시보드 재시작 (지금) | claude pid만 바뀜 · 같은 래퍼 · 같은 셸 · 같은 대화 |
  | 탭에서 `/exit` | 상태 `꺼짐` · 탭 있음 · 적용 대기 아님 · 래퍼 끝남 · 셸은 살아 있고 보통 명령이 돈다 (`Set-Content` · 폴더 = 슬롯 폴더) |
  | 꺼진 세션을 대시보드에서 재시작 | 탭에 `claude`가 입력돼 같은 셸 · 같은 대화로 다시 뜸 (15초 안) |
  | 탭에서 `claude --resume <id> --permission-mode plan` (손으로) | `손으로 띄움` · 부모 = 그 탭의 셸 · 기존 탭 아님 · 적용 대기 아님 |
  | 슬롯 설정 변경 (effort · 지금) | 손으로 띄운 것을 끄고 → 깨워서 다시 (`재시작 · Sonnet · medium`) · 같은 셸 · 같은 대화 |
  | 빼기 + 세션도 종료 (claude 도는 탭) | 탭 닫힘 (셸 끝남) |
  | 꺼진 탭에 설정 변경 (쉴 때) | 스스로 띄우지 않음 · 탭에서 `exit` → 탭 닫힘 → 데몬도 탭 없음으로 봄 |

  - 탭 화면에 `[csm]`도 `세션 종료됨`도 없다. 데몬이 깨운 것은 `PS …\slot-b> claude` 한 줄로 보인다 (사람이 친 것과 같다)
- 같이 드러나 고친 것: 재시작으로 다시 뜬 세션을 사용자가 다음 점검(15초) 전에 끝내면, 데몬은 떠 있는 것을 한 번도 못 봐서 「다시 떴는지 확인」을 2분 동안 쥐고 있었다. 그동안 그 슬롯의 재시작 요청이 밀리고, 2분 뒤에는 `다시 시도`로 사용자가 끝낸 세션을 또 띄운다 (탭 방식과 상관없다) → 래퍼가 그 뒤에 띄웠다고 알렸고 지금 꺼져 있으면 다시 뜬 것으로 본다 (`engine/restarter.js`)
- 개발 데몬이 오래 꺼져 있다가 뜨면 그동안 기록에 쌓인 옛 압축 흔적을 지금 시각의 `압축` 로그로 남긴다 (11-14의 `56k → 10k`가 오늘 로그에 나옴 · 기록에는 오늘 주고받은 것이 없다). 그대로 뒀다
- 실제 Windows Terminal 창에서 (샌드박스 창 `csm-dev` · 사용자 승인 「운영에 적용해 줘」 · hyper_hq 메인 확답은 사용자가 생략하게 함 · 21:44 ~ 21:48) — 운영에서 할 순서 그대로

  | 한 일 | 본 것 |
  |---|---|
  | 래퍼 탭 방식 데몬 → `빠진 세션 띄우기` | `claude ← node bin\tab.js ← WindowsTerminal` (지금 운영 탭과 같은 모양 · 같은 WT 프로세스의 새 창) |
  | 데몬을 새 코드 · 셸 탭 방식으로 다시 띄움 | 옛 래퍼 탭을 그대로 관리 탭으로 본다 (기존 탭 아님) |
  | `탭 다시 만들기` | 래퍼 탭이 닫히고 `claude ← node (--shell) ← pwsh ← WindowsTerminal`로 다시 뜸 · 같은 대화 · `다시 만들기 끝 · 세션 1개` |
  | 셸의 명령줄 | `"C:\Program Files\PowerShell\7\pwsh.exe" -NoLogo -NoExit -File …\bin\tab.ps1 -Slot slot-b -Config …\config.dev.json -Node "C:\Program Files\nodejs\node.exe"` — 빈칸이 든 인자는 WT가 따옴표로 묶어 넘긴다 |
  | 대시보드 재시작 (지금) | claude pid만 바뀜 · 같은 셸 · 같은 대화 |
  | 탭에서 `/exit` | 평소 프롬프트 · 폴더 = 슬롯 폴더 · PowerShell 7.6.10 · 창 제목 `관리자: slot-b` (슬롯 이름으로 돌아옴) |
  | 꺼진 세션을 대시보드에서 재시작 | 실제 WT 콘솔에서도 키(F24)가 들어가 같은 셸 · 같은 대화로 다시 뜸 |
  | 탭에서 `exit` | 셸이 끝나고 탭이 닫힘 (마지막 탭이라 창도) · 남은 프로세스 없음 · 데몬도 탭 없음으로 봄 |

  - 내 확인 스크립트가 한 번 틀렸다: `WindowsTerminal`의 부모(시스템 프로세스)까지 조회하다 PowerShell이 오류 코드로 끝남 → 탭은 떠 있었고 데몬 · 제품 코드와는 상관없다 (조회를 WindowsTerminal에서 멈추게 고침)

### 10.34 예전 claude-all.bat 으로 다시 띄움 → 기존 탭 · 옛 대화 (2026-11-20)
사용자: 탭이 제대로 안 떠서 `claude-all.bat`으로 띄웠더니 완전히 망가졌다 → 최신화 요청.

- 그 전 순서 (데몬 로그): 17:48:48 `교체 예약 · 기존 탭 1개` + `다시 만들기 예약 · 탭 6개` → 17:50:10 `교체 시작 · 4th_project claude 21124` (사용자가 연 PowerShell 탭 — claude만 끔) → 17:50:11 4th_project 셸 탭 → 17:50:25 `교체 끝 · 세션 1개`. 다시 만들기는 그 뒤 모두가 다시 45초 쉬어야 시작한다 (≈ 17:51:10)
- 17:50:50 `claude-all.bat`(11-12판)이 새 창에 cmd 탭을 띄움 → 17:50:55 `다시 만들기 보류 · 기존 탭 있음`. 예전 작업 창(WT 8180)과 그 셸 탭들은 남아 있지 않다 (어떻게 닫혔는지는 기록에 없다)
- 예전 배치가 한 것 (폴더 8개를 박아 둠 · `wt -w new` · 탭마다 `cmd /k claude --continue`)

  | 탭 | 결과 |
  |---|---|
  | hyper_hq · session_manager | 같은 대화 (그 폴더의 가장 최근 대화가 맞았다) · 기존 탭 |
  | hyper_hq-wt1 · wt2 | **11-18의 옛 대화** (9df2a487 · a7432159) · 기존 탭 — 새 대화로 넣은 대화(2fc8c33f · f5bb6935)가 아직 메시지를 주고받지 않아 기록 파일이 없었고, `--continue`는 그 폴더의 가장 최근 기록을 열었다 |
  | hyper_hq-wt3 ~ wt5 | 폴더 없음 → 프로세스 없음 |
  | app_b | 관리에서 뺀 폴더 · 지금 그 폴더에 claude 없음 |
  | app_c · 4th_project | 배치에 없음 → 꺼짐 |

- 데몬 상태 파일에는 wt1 · wt2의 새 대화 ID가 그대로 있다 (기존 탭은 등록된 claude가 아니라서 그 ID로 바꾸지 않는다) → 옛 대화의 claude만 내리면 다시 새 대화로 뜬다
- 고친 것: 배치는 폴더 목록을 들고 있지 않고 `bin/open-tabs.js`를 부른다 (SPEC 17 · v0.18). 데몬이 떠 있으면 데몬의 `빠진 세션 띄우기` (`/internal/launch-missing`), 꺼져 있으면 슬롯 목록대로 직접. 떠 있는 것은 그대로 · 아무것도 끄지 않는다
- 운영에서 `--dry-run` 확인 (17:5x · 이 상태 그대로): `띄울 것 · app_c 4th_project` / `떠 있음 · session_manager hyper_hq hyper_hq-wt1 hyper_hq-wt2` · 배치로도 같음 · `--new`는 사용법만
- 남은 것: 교체가 끝난 뒤 다시 만들기가 시작하기까지(모두 45초 쉬기) 화면에는 `모두 쉬면 시작`만 보여서, 사용자는 「안 뜬다」로 본다
- 정리 (사용자 승인 「지금 정리」 · hyper_hq 메인 확답 「끝」 · 18:0x)
  1. wt1 · wt2의 옛 대화 claude만 끔 (제품의 끄기 전 확인 `verifyLegacyTarget` 통과 — 세션 목록 pid · 시작 시각 · 폴더 · 대화형 · 이름 claude · 부모 `cmd /k claude` · 그 부모 WindowsTerminal · 더해서 옛 대화 ID일 때만) → claude 33492 · 26592 하위째 끔 → cmd 33912 · 9228은 종료 코드 0 → 탭 닫힘 · 남은 프로세스 없음 · 상태의 새 대화 ID 그대로
  2. 기존 탭 교체 예약 → 모두 45초 쉬면 hyper_hq · session_manager의 cmd 탭을 닫고 6개 슬롯을 슬롯 순서대로 새 `csm-workers` 창에 띄운다 (wt1 · wt2는 새 대화 · 이어서 진행 메시지 없음)
  3. 결과: 18:09:48 `교체 예약 · 기존 탭 2개` → 18:10:48 `교체 시작 · session_manager cmd 23332 · hyper_hq cmd 16932` → 18:10:50 여섯 슬롯 `띄움` (한 번에 · 슬롯 순서) → 18:11:01 `교체 끝 · 세션 2개` · 경고 없음. 여섯 모두 셸 탭 (`claude ← node ← pwsh ← WindowsTerminal` · 한 창) · 기존 탭 0 · 빠진 것 0 · wt1 · wt2 = 새 대화 ID(2fc8c33f · f5bb6935) · 나머지는 같은 대화. 사용자 확인 「잘 떴다」

### 10.35 Fable 한도 형식이 바뀜 · 자동 전환 안 됨 · 압축 실패를 못 알아챔 (2026-11-26 · Claude Code 2.1.332)
사용자: Fable 한도 뒤 Opus 자동 전환이 안 돼 손으로 했고, session_manager는 압축도 끝나지 않아 손으로 재시작했다.

- 그날 순서 (데몬 로그 · 기록): 08:21 재부팅 뒤 여덟 세션 Fable → 10:07:44 사용자가 `Opus 전환` (수동 · 그 앞에 관리 세션의 한도 오류는 없다) → 10:07:48 `자동 전환` 켬 → 10:15:58 wt1 · 10:16:00 main이 실제 Fable 한도 → 데몬은 `한도 · seven_day_overage_included`(일반 한도)로 남김 → 10:18:55 `전체 모델 · Opus` → session_manager(542k) · hogyuns_virtual_drum(950k)을 **Fable로 먼저 압축**하려 다시 띄움 → 둘 다 `/compact`가 Fable 한도로 실패 → 데몬은 10분 기한을 기다림 → 10:22 사용자가 두 세션을 `재시작`
- **새 한도 줄** (API 오류 줄 · 대화 내용 아님): `isApiErrorMessage: true` · `error: rate_limit` · `apiError: usage_limit_reached` · `message.model: <synthetic>` · 문구 `You've hit your Fable limit · resets Nov 28, 1pm (Asia/Seoul). /model to switch models.` · `apiErrorParams.rate_limit_info` = `status · resetsAt · rateLimitType(seven_day_overage_included) · overageStatus · overageDisabledReason · isUsingOverage`
  - 11-11 형식과 다른 것: 문구 `reached` → `hit` · `apiError` `model_requires_usage_credits` → `usage_limit_reached`. 같은 것: `rateLimitType: seven_day_overage_included` · `resetsAt`
  - 판별 두 규칙이 모두 빗나가 `error: rate_limit` → 일반 한도가 됐다
- **압축 실패 줄**: `type: system` · `subtype: local_command` · `commandRun: {command: compact}` · `commandOutcome: {kind: failed}` · `content: <local-command-stderr>Error during compaction: You've hit your Fable limit · …</local-command-stderr>`. API 오류 줄은 생기지 않는다 → 「한도로 멈춤」으로도 안 보여 전환 전 압축이 기한(10분)까지 기다렸다
- **probe** (`data/probe` · `--no-session-persistence` · 11-26 10:5x 실측): `is_error: true` · `subtype: success` · `api_error: usage_limit_reached` · `api_error_status: 429` · `result: You've hit your Fable limit · …` → 옛 판정은 `unknown` (복귀하지 않고 다시 보므로 잘못 복귀하지는 않았다)
- 감지가 됐더라도 바뀌지 않았을 것: 모든 슬롯이 `Fable` 고정이었다 (11-23 `전체 모델 · Fable`). 고정 `Fable`은 한도 동안 멈춰 기다리는 정책이다 (SPEC 6.1) — 평소 Fable · 한도면 Opus · 풀리면 Fable은 `자동`이다. 또 `자동 전환`이 11-20 23:50부터 꺼져 있었다
- 고친 것 (SPEC v0.23): 판별은 문구의 `Fable limit` · `rateLimitType`(그때 모델이 Fable일 때) · `/compact` 실패 줄 · probe는 `usage_limit_reached`와 문구 · 실패한 `/compact`는 기다리지 않고 거둔다. 실제 11-26 기록을 고친 분류기에 다시 넣어 네 줄 모두 Fable 한도로 나오는 것을 확인 (wt1 10:15:58 · main 10:16:00 · session_manager 10:19:09 · hogyuns_virtual_drum 10:20:55)
- 운영: 슬롯을 `자동`으로 (모드가 Opus라 다시 띄우지 않음) · 상태의 마지막 감지를 wt1 10:15:58로 바로잡음 (데몬은 이미 읽은 줄을 다시 읽지 않는다)

### 10.36 CLAUDE.local.md 는 저절로 읽힌다 · 로그인 만료 경고 (2026-11-26 · Claude Code 2.1.332)
- 공개 저장소로 바꾸면서 이 PC만의 규칙을 `CLAUDE.local.md`(`.gitignore`)로 옮겼다. 저절로 읽히는지 확인: 워크스페이스 밖 빈 폴더에 `CLAUDE.md` + `CLAUDE.local.md`(암호 단어)를 두고 `claude -p --no-session-persistence --model haiku` → 암호 단어를 답함 (가져오기 줄 `@` 없이)
- 같은 실행에서 경고: 「이 로그인은 2026-11-30 ~ 12-03 사이에 끝난다 · 그 전에 `claude auth login` · 사람 없이 돌리려면 `claude setup-token`」. 끝나면 세션과 Fable 확인(`claude -p`)이 모두 막힌다 → 사용자에게 알림. probe 가 로그인 오류를 따로 알아보는지는 아직 확인하지 않았다

### 10.37 로그인 상태는 `claude auth status`로 읽는다 (2026-11-28 · Claude Code 2.1.332)
- `claude auth status --json` (`--json`이 기본 · `--text`도 있음) · data/probe에서 세션 환경 변수 없이 → 1초 안팎. 필드: `loggedIn` · `authMethod`(`claude.ai`) · `apiProvider` · `loginExpiresAt`(ISO 시각 · 이 PC는 2026-12-03 20:06 KST — 10.36의 경고 「11-30 ~ 12-03」의 끝) · `subscriptionType` · `planTier` · `email` · `orgId` · `orgName` · `storedClaudeAiLogin` 등
- 데몬은 `loggedIn` · `loginExpiresAt`만 꺼낸다 (메일 · 조직은 남기지 않음 · SPEC 15). 확인할 때 값 이름만 보고 메일 · 조직 값은 찍지 않았다
- 아직 못 본 것: 로그아웃했을 때의 출력과 끝 코드 · 로그인이 끝난 뒤 세션 기록에 남는 API 오류 모양. 그래서 기록의 인증 쪽 오류(`auth` · `oauth` · `401` 같은 글자)는 판단에 쓰지 않고 `claude auth status`를 5분 뒤 다시 부르는 데만 쓴다 (SPEC 14.2)

### 10.38 폰 알림: Web Push 를 npm 없이 · 실제 푸시 서버까지 (2026-11-28)
- 암호화(RFC 8291 aes128gcm)는 RFC 8291 5절 예제의 키 · salt로 돌려 중간 값(IKM · CEK · NONCE)과 최종 암호문이 바이트까지 같다. VAPID(RFC 8292)는 ES256 서명(`dsaEncoding: ieee-p1363`)을 그 공개 열쇠로 다시 풀어 확인 (`test/webpush.test.js`)
- 끝에서 끝까지 (Edge headless · dry-run 시험 설정 · 별도 데이터 폴더 · 탭 · 세션은 건드리지 않음): 설정 `이 기기` 켬 → 구독 주소 `wns2-….notify.windows.com` (Edge = Microsoft WNS) → `시험` → 데몬이 WNS로 보냄 → 2xx → 서비스 워커가 풀어 `시험 알림 / 세션 매니저`를 띄움 (`getNotifications`로 확인). 같은 화면에서 설치 조건 오류 없음(`Page.getInstallabilityErrors` 빈 목록) · 서비스 워커 활성 · CSP 오류 없음
- 폰(안드로이드 크롬 · FCM)은 아직 못 봤다 — 운영 반영 뒤 사용자 폰에서 `시험`으로 본다. 크롬은 홈 화면에 추가할 때 WebAPK를 만들려고 Google 서버가 아이콘을 받으러 올 수 있는데, tailnet 주소라 닿지 않으면 바로가기로 깔릴 수 있다 (알림은 그래도 온다 · 확인 필요)

### 10.39 5시간 · 주간 한도는 statusline 에만 온다 (2026-11-28 · Claude Code 2.1.332)
- statusline 명령의 입력(JSON)에 `rate_limits`가 있다: `five_hour` · `seven_day` 마다 `used_percentage`(0 ~ 100) · `resets_at`(초). 사용자의 statusline(`~/.claude/statusline.py`)이 이것으로 `세션 한도` · `주간 한도` 줄을 그린다
- 데몬이 이 값을 받는 길: 세션 기록에는 한도 오류 때만 `rate_limit_info`가 남는다 (평소에는 없음). 사용량 API 는 로그인 자격 증명을 읽어야 해서 쓰지 않는다 → statusline 이 받은 `rate_limits`를 `~/.claude/csm-rate-limits.json`에 남기게 했다 (사용자 승인 · 실패해도 statusline 출력은 그대로 · 임시 파일 → 이름 바꾸기)
- 고친 뒤 몇 초 만에 실제 세션이 파일을 썼다. 11-28 00:49 이 PC 의 값은 `seven_day`만 (64% · 초기화 11-28 13:00 KST = Fable 주간 초기화와 같은 때) · `five_hour`는 없었다 — statusline 도 그때 `세션 한도 : N/A`. 언제 `five_hour`가 오는지는 더 봐야 한다 (데몬은 처음 보는 이름을 `keys`로 남긴다)

### 10.40 PC 트레이 만들며 본 것 (2026-11-28)
- hyper_hq `tools/tray.ps1`(main 5de5fcc9)을 옮겼다. 메뉴 · 그림(`-Render`) · 글자(`-Dump`)는 hyper_hq 와 같은 모양으로 나온다 (배율 100% · 줄 아이콘 16px · 알림 영역 16px)
- 데몬은 부모가 끝나면 같이 끝난다 (FINDINGS 10.18 · 작업 스케줄러의 「끝내기」 대응) → 트레이 `-Do start` 로 node 를 바로 띄우면 그 PowerShell 이 끝나자 데몬도 끝났다 (`종료 · 부모 … 끝남`). 작업처럼 `conhost --headless` 아래에서 띄워 해결
- 그 conhost 를 `UseShellExecute = false`로 띄우면 부른 쪽의 입출력 핸들을 물려받는다 → `-Do start | Out-String`처럼 출력을 받는 쪽이 데몬이 끝날 때까지 기다렸다. 셸 실행(창 숨김)으로 바꿔 해결
- 데몬 끄기는 `/internal/quit`: 연습 데몬으로 재시작 1.6초 · 종료 0.7초 · 프로세스를 끄는 코드는 없다 (`test/tray.test.js`가 `Stop-Process` · `taskkill`을 막는다)
- 끈 포트로 연결하면 거절이 바로 오지 않고 2초쯤 뒤에 실패한다 → 5초 간격 + 실패까지 2초라 세 번 연달아 못 읽는 데 25 ~ 35초 걸린다 (처음 적은 15초보다 길다 · SPEC 14.7 고침)
- 끝에서 끝까지 (연습 설정 · Edge 구독 · WNS): 트레이 밖에서 데몬을 끔 → 34초 뒤 `데몬 응답 없음` → `폰 알림 down · 보냄 · 1/1` → 다시 띄움 → `데몬 다시 뜸` → `폰 알림 up · 보냄 · 1/1`

### 10.41 로컬 모드 끝에서 끝까지 (2026-11-28)
- 연습 설정 (`access: local` · dry-run · 포트 8769 · 새 데이터 폴더 · 샌드박스): 신원 헤더 없이 `/api/status` 200 · `push.channel = tray` · `push.json` 없음(열쇠를 안 만듦) · `updateCheck: false`라 `최신` 없음
- 설정 화면 `시험` → 트레이 Windows 알림 (`알림 표시 · 시험 알림` · 13초 안 — 트레이는 5초마다 가져간다)
- 트레이 밖에서 데몬을 끔 → 41초 뒤 `데몬 응답 없음` → `알림 표시 · 데몬 멈춤` (보내지 않고 Windows 알림) · 운영 트레이 · 데몬은 그대로
- 같은 날 운영: 트레이 작업 `claude-session-manager-tray` 등록 · 시작 (사용자 승인 · hyper_hq 메인 확답 「끝」 01:36) → `트레이 시작 (8765 · 데몬 실행 중)`

### 10.42 알림 창 — Windows 알림 대신 (2026-11-28)
- 사용자: 트레이의 Windows 알림(풍선)이 잘 안 보인다 → 트레이가 직접 그리는 창으로 (SPEC 15.1)
- 실제 창 (이 PC · 3440 × 1440 · 100%): 오른쪽 아래 380 × 87 카드 4개 · Windows 11 둥근 모서리 · 띄운 뒤에도 앞 창(GetForegroundWindow) 그대로 · `ActiveForm` 아님
- 쌓임: 같은 꼬리표는 바꿔 낌 · 다섯째가 오면 가장 오래된 것을 닫음 · 지금 답 대기에 없는 `ask:` 창 닫힘 · 누르면 그 화면 주소로 열고 닫힘 · 남지 않는 것(여기선 3초)은 저절로
- 연습 설정 (로컬 모드 · 8769): 설정 `시험` → 7초 안에 카드 (`알림 표시 · 시험 알림`) · 20초 뒤 닫힘 → 트레이 밖에서 데몬을 끔 → 42초 뒤 `데몬 멈춤` 카드(빨간 띠 · 남음) → 다시 띄움 → 같은 자리에 `데몬 다시 뜸` · 모두 앞 창 그대로 · 운영 트레이 · 데몬은 그대로
- `-Render … -State toast`: 투명 바탕 그림에 ClearType 글자를 그리면 뭉개진다 → 카드는 24비트 그림에 그린 뒤 붙임

### 10.43 알림 창 2판 — 화면 글꼴 · 픽셀마다 투명도 (2026-11-28)
- 사용자: 첫 판 카드는 디자인이 별로다 → 화면 디자인 언어 · 슬랙 같은 느낌으로 (SPEC 15.1 · v0.40)
- 글꼴: 저장소에는 `PretendardVariable.woff2`(2.0MB)뿐이고 GDI · GDI+ 는 WOFF2 를 못 읽는다 · 이 PC 에 fontTools 없음 → `src/lib/woff2.js`(Brotli 는 node:zlib · glyf/loca 변환 되돌리기)로 TrueType 6.8MB · 96ms · 글꼴 전체 검사합 0xB1B0AFBA 맞음 · 표 16개 (fvar · gvar 그대로)
- 가변 글꼴의 굵기: `AddFontResourceEx(FR_PRIVATE)`로 올리면 GDI 가 이름 붙은 굵기를 따로 본다 (`Pretendard Variable SemiBold` w600 · Medium · Bold …) — `Pretendard Variable` + lfWeight 600 은 가짜 굵게(넓게 번짐)라 쓰지 않는다
- GDI ClearType(lfQuality 5)를 메모리 그림(GDI+ `GetHdc` · 24비트)에 그리면 글자 색이 무시된다: 회색 #918e86 이 가장 진한 화소 (13, 11, 13) — 맑은 고딕도 같다 · 회색조(lfQuality 4)는 (145, 142, 134) 로 맞음 → 회색조 (화면의 `-webkit-font-smoothing: antialiased`와도 같다)
- 창: `WS_EX_LAYERED` + `UpdateLayeredWindow` (그림자 `--sh-pop` 두 겹은 상자 흐림 세 번으로 가우스 근사 · 둥근 모서리는 거리 함수) · 투명도 4/255 아래는 0 으로 — 그 위 눌림은 뒤 창으로
- 실제 창 (이 PC · 100%): 들어올 때 60ms 에 투명도 141 · 오른쪽에서 13px → 560ms 에 제자리 255 · 다섯째가 오면 가장 오래된 것이 흐려지며 빠지고 남은 것이 자리를 옮김 · 답한 답 대기 닫힘 · 누르면 그 화면 · 3초짜리 저절로 · 앞 창(GetForegroundWindow) 그대로 · `ActiveForm` 없음

### 10.44 Claude Code 의 쉴 때 압축 (2.1.332 · 2026-11-28)
- 사용자 질문: 「한가할 때 압축」은 Claude Code 에 내장된 idle compaction 과 같지 않나 → 설치된 claude.exe 에서 확인
- 설정 `idleCompaction` (기본 켜짐 · 끄는 법이 화면 문구에 있다: `turn off with "idleCompaction": false in settings.json`) · `/config` 의 「Idle compaction」
- 하는 조건 (안 하는 이유 이름): 자동 압축 켜짐(compaction_off) · idleCompaction 켜짐(idle_compaction_off) · 프롬프트 캐시 1시간(not_one_hour) · 캐시가 아직 살아 있음(lapsed) · 문맥 ≥ max(10만, `CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS` ?? 20만)(small) · 한도 가까움 아님(near_limit)
- 기록: 압축 줄 `compactMetadata.trigger` = `idle` (쉬는 동안 · 「Compacted while idle, before the prompt cache expired」) · `precompute` (자리 비운 사이 써 둔 요약) — **틀림: 실제로는 `auto` + 뒤의 알림 줄 (10.46)**
- 이 PC: 최근 기록 8개 모두 1시간 캐시를 쓴다 (`ephemeral_1h_input_tokens`) · 그런데 기록 20개의 압축 161번이 모두 `auto` 142 · `manual` 19 — `idle`은 0번 (20만 문턱 · 또는 계정 쪽 기능 스위치 — **틀림: auto 중 74번이 쉴 때 압축이었다 · 10.46**) → 문턱을 10만으로 낮추는 칸과 일어났을 때의 로그를 넣었다 (SPEC 6.6)
- 같이 찾음: `CLAUDE_CODE_DISABLE_TERMINAL_TITLE` — claude 가 탭 제목을 `Claude Code`로 덮어쓰지 않게 (SPEC 14.7 탭으로 가기)

### 10.45 세션 탭으로 가기 (2026-11-28)
- 탭 이름: 지금 작업 창(탭 8개)에는 슬롯 이름으로 된 탭이 0개 — claude 가 탭 제목을 덮어쓴다 (10.11) → Claude Code 2.1.332 의 `CLAUDE_CODE_DISABLE_TERMINAL_TITLE`을 데몬이 띄우는 claude 에게만 넘긴다 (다시 뜬 세션부터 슬롯 이름)
- 트레이는 보통 권한 · 작업 창은 관리자 권한 → 트레이가 직접 UI Automation 으로 고르지 않고, 앞으로 가져오기만 허락(`AllowSetForegroundWindow(-1)`)한 뒤 데몬(관리자)에게 맡긴다
- `bin/focus-tab.ps1` 읽기만 (없는 이름): `notfound` 471ms · WT 창 1개
- 실제 (hyper_hq 메인 확답 「끝」 뒤 · 시험 창 `csm-focus-test` · 탭 2개 `--suppressApplicationTitle` · `Start-Sleep 90`이라 저절로 닫힘 · 작업 창 · 세션은 그대로): 처음 b 가 골라져 있음 → `focus-tab.ps1 -Title csm-focus-a` → `ok` 357ms → a 골라짐 · 앞 창 = 시험 창. 원래 창으로 되돌리는 것은 시험 도구에 권한이 없어 안 됨 (시험 창이 닫히며 돌아감)

### 10.46 쉴 때 압축은 기록에 auto 로 적힌다 (2.1.332 · 2026-11-28)
- 사용자: 이 세션이 쉴 때 압축(화면 548.2k = 566,107 − 17,926 줄어든 양)이 됐는데 로그가 없다 → 데몬 로그에 「쉴 때 압축」 0줄 · 그 압축 줄은 `trigger: auto`
- claude.exe 코드: 쉴 때 압축은 `compactConversation`을 origin 없이 부른다 → `trigger: origin === undefined ? "auto" : "plugin"`. 끝나면 알림 `Compacted while idle, before the prompt cache expired · turn off with …`을 붙인다 (기록에 `system · informational · level notice` · 압축 줄 0.3초 뒤). 10.44 의 `trigger: idle`은 다른 길(문턱 압축에 넘기는 값)이었다
- 언제: 마지막 요청 뒤 1시간 캐시의 0.9 (54분) · 오늘 두 번(이 세션 · 다른 세션 하나) 모두 마지막 응답 54분 뒤 · 그 사이 사람 입력 없음
- 다시 셈: 기록 30개 · 압축 auto 144 · manual 19 · 쉴 때 압축 알림 74 · 「자리 비운 사이 써 둔 요약」 알림 0 → 10.44 의 「0번」은 틀림 (이 세션만 5번)
- 고침: 알림 줄이 정해 둔 문구로 시작하는지만 보고(대화 내용 아님) 1분 안의 앞선 auto 압축을 쉴 때 압축으로 → 그 숫자로 로그. 실제 기록 둘에 돌려 12번 모두 잡힘. 데몬은 새 줄만 로그하므로 지나간 것은 적지 않는다

### 10.47 기록 형식 점검 · API 오류 · 오늘 한 일의 근거 (2.1.332 · 2026-11-28)
- API 오류 종류 (claude.exe 의 목록): `authentication_failed · oauth_org_not_allowed · account_on_hold · verification_required · billing_error · rate_limit · overloaded · invalid_request · model_not_found · server_error · unknown · max_output_tokens · cloud_credential_error`. 로그인이 끝나면 `authentication_failed` 「your claude.ai login expired … Run `claude auth login`」 (로그인 확인 login.js 가 이미 잡는다)
- 이 PC 기록 30개의 API 오류 줄: `rate_limit` 17 · `invalid_request` 1 — 과부하 · 서버 오류는 한 번도 없었다 (장애 묶기는 코드의 목록으로 · 시험은 가짜 값)
- 압축 trigger 값: `manual · auto · idle · precompute · plugin` (plugin = 플러그인이 시킨 압축)
- 형식 점검을 실제 기록에 돌림: 2.1.317 ~ 2.1.332 응답 줄 85,686개 모두 모델 · usage 읽힘 · 모르는 압축 · 오류 종류 0 → 지금은 경고 없음
- 턴 시간 줄(`turn_duration · durationMs`)은 사람이 친 말로 시작한 턴에만: 워크트리 세션 둘은 오늘 응답 61 · 50줄인데 턴 시간 줄 0 (알림 · 다른 세션 메시지로 시작한 턴) → 일한 시간은 감시가 `작업 중`을 잰다
- 오늘 처음 값(응답 줄 사이 5분 이하의 합)을 실제 기록에: 이 세션 3시간 30분 · 다른 세션 1시간 23분 · 거꾸로 읽기 2 ~ 32ms (111 ~ 235MB 파일 · 오늘 것만 읽고 멈춤)
- 캐시 길이: 응답 줄 usage 의 `cache_creation.ephemeral_1h_input_tokens` · `ephemeral_5m_input_tokens` — 오늘 떠 있는 세션 모두 1시간
- 오늘 커밋 (reflog): 이 저장소 22 = `git rev-list --count --since=오늘 0시 HEAD` 22

### 10.48 폰 알림 → Claude 앱: 크롬은 넘겨 주지 않는다 · 안드로이드 앱의 근거 (2026-11-28 · 사용자 폰 · 안드로이드 크롬)
사용자 요청: 알림을 누르면 크롬이 아니라 Claude 앱이 열리게. 폰에서 하나씩 해 본 결과.
- 알림(서비스 워커 `notificationclick`)에서 연 주소는 모두 크롬에서 끝났다 — 누른 것은 알림이지 화면이 아니라서, 크롬이 「누르지 않은 이동」으로 보고 다른 앱에 넘기지 않는다
  | 연 것 | 결과 |
  |---|---|
  | `https://claude.ai/code/session_…` (`clients.openWindow`) | 크롬 탭 (처음부터 이랬다) |
  | `intent://claude.ai/code/session_…#Intent;scheme=https;package=com.anthropic.claude;…` (`openWindow`) | 크롬 (예비 주소로) |
  | 대시보드를 `?rc=` 로 열고 화면 스크립트가 `location.href = intent:…` | 앱 안 열림 (대시보드 안의 크롬 화면) |
  | 서버가 302 로 `intent://code/session_…#Intent;scheme=claude;…` | 앱 안 열림 (예비 주소 = 대시보드) |
- 화면에서 **누른** 이동은 된다: 답 대기 카드 · ⋯ 의 `열기`가 `intent://code/<세션 id>#Intent;scheme=claude;package=com.anthropic.claude;S.browser_fallback_url=…;end` 로 가면 Claude 앱의 그 세션이 열린다 (사용자 확인)
  - https 세션 주소는 앱을 콕 집어도(`scheme=https;package=…`) 앱이 받지 않았다 (폰의 「지원되는 링크 열기」는 켜져 있었다). 앱의 자기 주소 `claude://code/<세션 id>` 는 받는다 — Claude 도움말 「Open the Claude mobile app with a link」 (`claude://code` 세션 목록 · `claude://code/{id}` 그 세션 · `claude://code/new`)
  - `claude.ai/.well-known/assetlinks.json` 의 안드로이드 패키지: `com.anthropic.claude` (`handle_all_urls`)
- 그래서 브라우저 알림으로는 두 번 (알림 → 대시보드 → `열기`) 이 끝이다. 한 번에 여는 길 = 앱이 직접 띄운 알림 (누르면 그 앱의 `PendingIntent` 가 바로 Claude 앱을 연다) → 안드로이드 앱 (SPEC 14.14)
- 같이 찾은 버그: 서비스 워커가 `./#settings` 를 `//#settings` 로 만들어 (`slice(1)`) 시험 알림을 누르면 `{"error":"internal"}` — 요청 주소 `//` 를 `new URL` 이 못 읽어 500. 주소를 고치고(`slice(2)`) 못 읽는 요청 주소는 400 + 가린 주소를 로그에 (`server/http.js`)
- 앱을 만드는 환경 (이 PC 에 이미 있던 것 · 새로 설치한 것 없음): JDK 21 · 안드로이드 SDK (platforms `android-36` · build-tools 35 · 36) · Gradle 8.14.3 (`~/.gradle` 에 받아져 있던 것) · AGP 8.13.0. 에뮬레이터 · 연결된 폰은 없다 → 앱 화면 · 알림은 사용자 폰에서 확인한다
  - 첫 빌드 (debug) 통과 · 점검(lint) 오류 0 (뒤로 단추 · 재부팅 수신기 · 아이콘 폴더 이름을 고친 뒤) · APK 2.1MB (거의 글꼴 Pretendard 2.0MB — 못 닿을 때 화면용)
  - 서명: v2 (APK Signature Scheme v2) · `CN=csm` · 열쇠는 `data/app/release.jks`
- 앱의 긴 요청을 tailnet 주소로 (이 PC 에서 흉내 · 시험 기기를 넣고 뺐다): 기기 넣기 200 · 걸어 둔 요청에 시험 알림을 보내자 2초 뒤(보낸 때) 그 요청이 알림과 함께 답 — tailscale serve 를 거쳐도 신원(로그인)이 붙고 답이 바로 온다. 240초를 끝까지 걸어 둔 요청: 200 · 240초 뒤 빈 답 (중간에 끊기지 않았다)

### 10.49 자원 값을 읽는 비용 (2026-11-29 · 이 PC: 32코어 · 31GB · 프로세스 약 300개 · 그래픽 장치 둘)
자원 화면(SPEC 14.15)을 만들기 전에 잰 것.
- PC 전체의 CPU · 메모리: node 의 `os.cpus()` · `os.freemem()` — 프로세스를 띄우지 않는다 (0.1ms 수준). 디스크는 `fs.statfs`
- 프로세스 표 (`Get-CimInstance Win32_Process` · pid · 부모 · 이름 · 메모리 · CPU 시간 · 뜬 시각)
  | 방법 | 한 번에 |
  |---|---|
  | 매번 Windows PowerShell 을 새로 띄움 | 0.24초 · 그동안 PC 전체 CPU 시간 약 0.5초 |
  | 띄워 둔 PowerShell 하나에서 되풀이 | 0.06초 · CPU 약 0.05초 (PowerShell 0.016 + WMI 0.03) |
  - 대부분이 PowerShell 을 띄우는 비용이었다 → 하나를 띄워 두고 표준 입력으로 묻는다. 1초마다 읽어도 코어 하나의 5% (32코어 PC 의 0.2% 아래)
  - `[Diagnostics.Process]::GetProcesses()`는 0.005초로 더 빠르지만 부모 pid 가 없다 (세션의 프로세스를 못 묶는다) → 안 씀 (→ 2026-12-02 부터는 부모까지 주는 `NtQuerySystemInformation` 한 번 · 10.68)
- GPU · 네트워크: `Get-Counter` (`\GPU Engine(*engtype_3D)\Utilization Percentage` · `\GPU Adapter Memory(*)\Dedicated Usage` · `\Network Interface(*)\Bytes …/sec`) — 1초를 재므로 한 번에 약 1.04초 · CPU 0.02 ~ 0.05초. 값이 맞게 나온다 (3D 사용률은 장치 · 프로세스를 더한 값)
  - 1초 주기에는 못 쓴다 (한 번이 1초를 넘는다 · 그동안 프로세스 표도 못 읽는다) → **.NET 성능 카운터를 직접 읽는다** (2026-11-29): `PerformanceCounterCategory(…).ReadCategory()`로 묶음을 통째로 읽고 지난번 것과 `CounterSample.Calculate`로 값을 낸다. 처음 한 번 0.6초(준비) · 그 뒤 0.003 ~ 0.007초 · 값은 `Get-Counter`와 같다 (GPU 0.3 ~ 0.6% · 메모리 1,57xMB · 받기 2 ~ 3KB/s). 묶음 이름은 영어 그대로 (.NET 은 표시 언어를 타지 않는다) · 없는 묶음은 `$null`. 지난번 것이 없거나 10초 넘게 묵었으면 0.25초 사이로 두 번 읽는다 (오래 묵은 평균을 내놓지 않게)
  - WMI 의 성능 클래스(`Win32_PerfFormattedData_GPUPerformanceCounters_…`)는 이름이 언어를 타지 않지만, 처음 5.4초 · 그 뒤 0.3초이고 사용률이 늘 0 으로 나왔다 → 안 씀
  - `Win32_VideoController.AdapterRAM`은 4GB 에서 잘린다 → GPU 메모리 전체는 보여 주지 않고 쓰는 양만
  - 카운터 이름은 Windows 표시 언어에 따라 다를 수 있다 (이 PC 는 영어 이름이 통했다). 못 읽으면 그 칸을 뺀다
- 실제 데몬에서: `/api/pc` 응답 1 ~ 2ms (재 둔 값을 준다) · 화면에 보이는 값은 고른 주기 안쪽 (기본 1초)
- 세션의 메모리는 쉬는 세션이면 claude 하나에 약 90 ~ 120MB (working set) — 일하는 세션은 그 아래 프로세스(셸 · node · 빌드)만큼 늘어난다

### 10.50 폰에 `PC에 못 닿음` 알림이 남는다 (2026-11-29 · 사용자 지적 · 앱 v1.2.1)
- 본 것: 데몬은 그 앱을 `연결됨`으로 본다 (걸어 둔 요청이 있다). 그런데 폰의 알림은 `PC에 못 닿음` — 닿아 있는데 알림이 안 바뀐 것이다
- 코드에서 찾은 까닭 (폰에서 재지는 못했다 — 폰의 기록을 볼 길이 없다):
  - 앱은 답(200)을 받아야 `연결됨`으로 바꾼다. 그런데 다시 붙은 요청도 알릴 것이 없으면 데몬이 240초를 기다렸다 → 닿은 뒤에도 4분까지 `PC에 못 닿음`
  - 그 사이에 또 끊기면 (폰이 자는 동안 걸어 둔 요청의 답이 가다 사라진다) 한 번도 `연결됨`이 못 된 채 5분이 차서 경고 알림이 뜬다 — 다시 시도는 번번이 닿았는데도
  - 경고를 지우는 것은 띄운 그 서비스뿐이었다 (메모리의 `downShown`) → 앱 업데이트 · 안드로이드가 서비스를 다시 띄운 뒤에는 누를 때까지 남는다
  - 긴 다시 시도(300초까지)는 네트워크가 바뀔 때만 당겨졌다 → 폰을 집어 들어도 5분까지 옛 상태
  - 폰이 인터넷에 없어도 (지하 · 신호 없는 곳 — Tailscale 의 주소는 그대로 있다) `PC에 못 닿음`으로 셌다
- 고친 것:
  - 데몬: 다시 붙은 요청에는 바로 답한다 (`engine/applink.js` — 붙어 있지 않던 기기의 요청 · 걸어 둔 요청이 있는데 또 온 요청). 깔려 있는 앱에도 바로 듣는다
  - 앱 v1.2.2: 닿으면 경고를 늘 지운다 (누가 띄웠든) · 화면을 켜거나 잠에서 깨거나 앱을 열면 바로 다시 붙고 간격은 2초부터 · 폰이 인터넷에 없으면 `연결 중` (5분에 세지 않는다) · 떠 있는 경고는 다시 울리지 않는다
- 남은 것: 폰에서 확인 (자고 난 뒤 · 신호 없는 곳에서 나온 뒤에 알림이 곧 `연결됨`인지)

### 10.51 주간 한도가 0% 로 보였다 — 사용량 파일은 마지막에 쓴 세션의 값이다 (2026-11-29 · 사용자 질문)
- 본 것: 사용자가 PC 에서 본 주간 한도는 0% (눈금은 13% 자리). 몇 분 뒤 이 세션이 일하는 동안의 파일은 `seven_day` 13% (초기화 12-05 13:00) — 100초 동안 세 번 써졌고 모두 13%
- 까닭 (코드로 확인 · 0% 가 써진 순간을 다시 만들지는 못했다):
  - statusline 스크립트는 받은 `rate_limits`를 그대로 · 쓴 시각(`at`)만 붙여 파일 하나에 쓴다. 누가 썼는지 · 그 값이 언제 것인지는 없다
  - `rate_limits`는 계정 단위 값이지만, 세션은 **제가 마지막으로 응답을 받았을 때의 값**을 들고 있다. 초기화(11-28 13:00) 바로 뒤에 마지막으로 일한 세션은 0% 근처를 들고 쉰다 (그때 세션 여섯이 3 ~ 17시간째 대기)
  - 쉬던 세션의 statusline 이 다시 그려지면 (탭을 누르거나 창 크기가 바뀔 때로 보인다 — 재 보지는 않았다) 그 옛 값이 지금 시각으로 파일을 덮는다 → 데몬 · 화면은 새 값으로 믿는다. 일하는 세션이 다시 쓸 때까지 그대로
  - 14.9 의 「계정 단위 값이라 어느 세션 것이든 같다」는 틀렸다
- 고친 것: 데몬이 믿던 값과 견줘 옛 값을 거른다 (`engine/usage.js` `mergeUsage` — 같은 주기면 큰 쪽 · 초기화 시각이 앞이면 버림 · SPEC 14.9). statusline 스크립트는 그대로 둔다 (사용자 파일)
- 남은 것: 같은 주기 안에서 실제로 내려가는 때(초기화권)는 `Fable` 복귀 지시로 푼다 — 초기화권을 쓸 때 `resets_at`이 바뀌는지는 아직 본 적이 없다 → 안 바뀐다 (10.66 · 그 세션의 기록 시각으로 가르게 고침)

### 10.52 폰에서 직접 확인 — 무선 디버깅 (2026-11-29 · 삼성 · 안드로이드 16 · 앱 v1.2.2)
- 길: 사용자가 폰의 무선 디버깅을 켜고 한 번 짝지었다 (안드로이드 SDK 의 `adb` · 새로 설치한 것 없음). 켜 둔 동안 PC 에서 화면 찍기 · 누르기 · 앱 기록 읽기가 된다
  - 다른 작업과 섞이지 않게 adb 서버를 따로 띄운다 (`adb -P 5038`) · `kill-server` 는 쓰지 않는다
  - **찍기 · 누르기 전에 앱이 폰의 실제 화면(디스플레이 0)의 맨 앞인지 본다**: `휴대폰과 연결`로 PC 에 띄운 앱은 가상 화면에 있다 — `topResumedActivity` 가 디스플레이마다 있어서 그냥 찾으면 「앞에 있다」로 잘못 본다 (그때 찍으면 홈 화면이 찍힌다). 앱을 폰 화면으로 옮길 때는 `am start --display 0`
  - 알림이 여는 화면은 `am start … --es hash "#res"` 로 같은 길을 탄다 · 화면 크기 1440×3088 · 밀도 600 (화면 폭 384)
- 확인한 것 (폰 확인 대기였던 것들):
  - 탭 넷 · 세션 상세 · 모델 상세 · 폴더 화면 · 설정 항목 여섯 — 잘리는 글 없음 · 다크 테마 · 아래 탭이 시스템 단추와 안 겹침
  - 뒤로 키: 상세 · 모델 상세를 닫는다 · 폴더 화면 → 세션 · 설정 항목 → 설정 첫 화면
  - 자원: 그래프를 누르면 그때의 값 (세로선 + 시각) · 프로세스 정렬 · 값이 1초마다 바뀐다
  - 시험 알림: 뜬다 · 세션 화면에서 눌러도 설정 › 알림이 열린다 · 누르면 지워진다 (v1.2.1)
  - 알림 묶음 이름 `모델 전환` (v1.2.1) · 늘 떠 있는 알림 `연결됨` · `PC에 못 닿음` 경고 없음 (v1.2.2)
  - 앱 기록: 오류 · 화면 콘솔 오류 없음 (세 시간째 켜져 있었다)
- 찾은 것:
  - 자원 › 프로세스를 CPU 순으로 세우면 `System Idle Process 97%` 가 맨 위 — 쉬는 시간이다 → 표에서 뺀다 (pid 0)
  - 폰의 배터리 제한: 이 앱은 풀려 있고 **Tailscale 은 안 풀려 있다** — 폰이 자는 동안 tailnet 이 끊기면 앱의 상시 연결도 끊긴다 (10.50 의 「자는 동안 답이 사라진다」와 같은 줄기 · 사용자가 Tailscale 도 풀지 정한다)
- 못 본 것: 자고 난 뒤의 다시 붙기 · Tailscale 이 꺼졌을 때의 화면 · 라이트 테마 (사용자 설정을 바꾸지 않았다)

### 10.53 명령 뒤 실제 동작까지 30초 ~ 2분 — 재시작 대기열이 점검마다 하나씩 (2026-11-29 · 사용자 지적)
- 본 것 (운영 로그): `전체 설정 · effort xhigh … · 세션 8개 · 쉴 때` 19:28:02 → `재시작` 19:28:15 · :30 · :45 · 19:29:00 · :15 · :30 · :45 · 19:30:00 (정확히 15초에 하나) → 그사이에 누른 이 세션의 `지금 압축`은 19:30:15 에야 시작 → `압축 · 432k → 21k` 19:32:45
- 까닭 (코드로 확인):
  - 재시작기(`engine/restarter.js` `pump`)는 점검 한 번에 일 하나만 했다. `restartGapSec` 5초는 「점검이 왔을 때 지난 일에서 5초가 지났나」를 볼 뿐이라 실제 간격은 점검 주기(15초)였다 → 8개에 2분
  - 줄은 먼저 온 순서다. 사용자가 누른 `지금 압축`도 앞의 재시작들이 끝날 때까지 기다렸다 (남은 일 수 × 15초)
  - `쉴 때` 설정 변경은 점검을 당기지 않았다 → 이미 충분히 쉰 세션도 다음 점검(최대 15초)까지
  - 당긴 점검(`kick`)이 돌고 있는 점검과 겹치면 그 점검에 묻혔다 — 그 점검이 재시작기를 이미 지났으면 요청은 다음 주기까지 기다렸다
  - `쉴 때` 적용은 자동 재시작으로 세어져 같은 슬롯 10분 제한에 걸렸다 — 10분 안에 설정을 또 바꾸면 `적용 대기`인 채 말없이 최대 10분 (샌드박스에서 다시 만듦: 쉰 지 60초가 지나도 그대로)
  - 전체 작업 명령은 세션마다 차례로 보냈다 (확인 0.3초 + 콘솔 입력 0.7초 × 세션 수)
  - 화면은 동작 직후 한 번 읽고 다음은 5초 뒤 — 데몬이 그 일을 하는 데 0.5초쯤 걸려 첫 읽기에는 아직 옛 상태다
- 잰 것 (이 PC):
  - 프로세스 조회(PowerShell 5.1) 한 번 0.27 ~ 0.31초 · 프로세스 표 전체 0.30초 · 점검 한 번 1 ~ 6ms (프로세스 조회가 끼면 0.3 ~ 0.4초 — 1분에 한 번쯤)
  - 세션 목록 폴더(`~/.claude/sessions`): 세션 8개가 떠 있고 하나가 일하는 20초 동안 파일 변화 0번 — 상태가 바뀔 때만 써진다 → 지켜볼 만하다
  - 막 생긴 세션 파일에는 `status`가 없다 (바로 읽으면 보인다 — 곧 적힌다)
- 고친 것 (SPEC v0.57 · 8 · 17):
  - 실행할 수 있는 재시작은 한 점검에서 한꺼번에 · 쉴 때를 기다리는 일은 45초가 차는 때에 깨움 · 간격(`restartGapSec` 기본 0)을 둘 때도 점검 주기를 기다리지 않음
  - 점검 당기기(`engine/pace.js`): 돌고 있는 점검이 끝난 뒤 한 번 더 · 래퍼의 알림(claude 뜸 · 끝남)과 `쉴 때` 적용에도
  - 점검 5초 + 세션 목록 폴더가 바뀌면 바로 · 상태 파일은 전처럼 15초에 한 번 (자주 바뀌는 값만 바뀌었을 때)
  - 사용자가 바꾼 설정 · 손으로 고른 모델은 횟수 제한에서 뺌 · 전체 작업 명령은 한꺼번에 · 화면은 동작 뒤 바로 · 1초 · 3초 뒤에 다시 읽음
- 확인 (샌드박스 · 실제 탭 셋 · Sonnet):

  | 동작 | 명령 → claude 를 다시 띄움 | 모두 다시 떠서 쉼 |
  |---|---|---|
  | 전체 설정 · 쉴 때 (셋 모두 충분히 쉼) | 0.68 · 0.69 · 0.69초 (한꺼번에) | 1.7초 |
  | 세션 재시작 · 지금 | 0.67초 | 1.3초 |
  | 지금 압축 (`/compact` 로 다시 띄움) | 0.66초 | 압축 자체 15.6초 (45k → 9k) |
  | 10분 안에 또 바꾼 설정 · 쉴 때 | 0.69 ~ 0.72초 | 2.1초 |
  | 막 다시 뜬 세션에 쉴 때 적용 | 쉰 지 45초에 맞춰 (명령 뒤 44.5 · 45.0 · 45.9초) | |
  | 끄기 | 0.5초 | |
  | 켜기 (탭은 있음 · 평소 프롬프트) | 1.5초 | 2.2초 |
  | 전체 작업 재개 (둘) | 응답 1.0초 (둘 다 같은 때) | |
  | 세션 셋 새로 띄우기 (새 탭) | | 2.6초 |

- 줄일 수 없는 것: 압축 자체 (모델이 문맥 전체를 읽고 요약한다 — 432k 에 2분 30초 · 10.9) · `쉴 때`의 45초 (작업을 끊지 않으려는 뜻이다 · `idleDebounceSec`)
- 운영 확인 (같은 날 20:44 · 사용자가 누름): `전체 설정 · 자동 압축 1m · 세션 8개 · 지금` 20:44:18.09 → `재시작` 여덟 줄이 20:44:18.99 ~ 19.04 (명령 뒤 0.9초 · 한꺼번에)
- **같이 생긴 버그 (사용자 지적 「API 장애 같음이 왜 뜨나 · 정상 재시작됐는데 멈춘 듯」)**: 1.5초 뒤 `멈춘 듯 · main / 응답 없음 · 76분째 기록 없음` · `API 장애 같음 · 세션 2개 · 응답 없음` (카드에는 6개까지 묶였다)
  - 까닭: 세션 목록 폴더가 바뀌는 순간에 읽게 되면서, 막 생긴 세션 파일(상태 값 없음 → 「작업 중」으로 읽음 · 1초쯤 뒤에 `idle`이 적힌다)을 보게 됐다. 멈춤 판단은 「작업 중인데 기록 · 상태가 15분 넘게 그대로」인데, 그 파일에는 상태가 바뀐 때도 없고 기록은 76분 전 것이다 → 멈춘 듯 → 여럿이 같은 때라 장애로 묶임. 전에는 점검이 15초에 한 번이라 그 1초를 볼 일이 거의 없었다 (샌드박스에서 `세션 상태 값 undefined` 경고로 그 순간을 봤지만 경고만 지우고 뒤따르는 판단은 못 봤다)
  - 고친 것: 멈춤의 「움직임」에 그 claude 가 뜬 때(`startedAt`)를 넣는다 — 뜬 지보다 오래 멈춰 있을 수 없다 (SPEC 14.10) · 실제 장애는 아니었다 (세션은 모두 1 ~ 2초 안에 `idle`)
  - 같은 뿌리로 하나 더: 다시 뜨기 확인(2분 안에 새 PID)이 래퍼의 「띄웠다」 알림 직후의 점검에서 끝나고 있었다 (세션 목록 파일이 생기기 전 = 「꺼져 있음」 → 「떴다가 사용자가 끝냄」으로 봄) — 그 뒤에 안 뜨면 다시 시도를 못 한다 → 래퍼가 끝났다고도 알렸을 때만 그렇게 본다 (SPEC 8)
  - 「작업 중」으로 읽는 것 자체는 그대로 둔다 (뜨는 중인 세션을 쉰다고 보면 그 사이에 다시 끄거나 입력을 넣을 수 있다)

### 10.54 탭의 초록 표시가 사라졌다 — Claude Code 의 탭 제목 (2.1.332 · 2026-11-30 · 사용자 지적)
- 사용자: 「파워셸 탭에 원래 초록색 체크박스가 떠야 할 것 같은데 안 뜬다」
- 그 표시는 Claude Code 가 탭 제목 앞에 붙이는 글자다 (claude.exe 코드): 쉼 `✳`(U+2733 — Windows 의 그림 글자로는 초록 네모에 흰 별표) · 작업 중 `◐` ↔ `◑`(0.96초마다) · 그 뒤에 빈칸 + 제목
  - 제목 = 원격 세션 이름 ?? 사용자가 붙인 세션 이름 ?? 주제(자동) ?? 에이전트 종류 ?? `Claude Code` · `/rename`은 세션 이름과 원격 세션 이름을 같이 바꾼다
  - `CLAUDE_CODE_DISABLE_TERMINAL_TITLE`이 있으면 제목을 아예 쓰지 않는다 (표시도 없다) — 11-28 에 탭으로 가기(10.45)를 만들며 데몬이 띄우는 claude 모두에 넘겼다 → 그 뒤 다시 뜬 세션부터 탭이 슬롯 이름만
  - Windows Terminal 탭의 다른 표시(진행 고리 `OSC 9;4`)는 그대로 나온다 — 초록 네모는 제목 글자였다
- 세션 목록 파일의 이름: `name` · `nameSource` (`user` = 사람이 붙임 · `derived` = 아무도 안 붙임 — 폴더에서 딴 임시 이름 `slot-b-3b` · 띄울 때마다 바뀐다 · 탭 제목에는 안 쓰인다). 이 PC 의 세션 8개는 모두 사용자가 이름을 붙여 두었다
- 고친 것 (SPEC v0.58 · 14.7 · 6.4): 제목을 다시 Claude Code 에 맡기고 (설정 `tabTitle` 기본 claude · slot 이면 전처럼), 탭으로 가기는 슬롯 이름 또는 「상태 표시 + 세션 이름」으로 찾는다. 이름 없는 대화에는 슬롯 이름을 붙인다 (`--name`)
- 확인 (샌드박스 · 실제 탭 · UI Automation 으로 제목 읽기):

  | 경우 | 탭 제목 | 탭으로 가기 |
  |---|---|---|
  | 고치기 전 (운영 탭 8개) | 슬롯 이름만 | 됨 |
  | 이름 없는 옛 대화 · 제목 켬 | `✳ Claude Code` | 못 찾음 (`notfound` → 대시보드) |
  | 새 대화 (`--session-id … --name slot-a`) | `✳ slot-a` · 세션 이름 `slot-a`(user) | 됨 |
  | 이름 없는 옛 대화를 다시 띄움 (`--resume … --name slot-b`) | `✳ slot-b` | 됨 |
  | 작업 중 | `◑ slot-a` | 됨 (표시를 떼고 견준다) |

- 같이 찾음: 개발 데몬을 관리 세션 안에서 띄우면 그 세션의 `CLAUDE_CODE_DISABLE_TERMINAL_TITLE`이 데몬 → `wt.exe` → 새 탭의 셸 → claude 로 내려간다 (10.16 과 같은 길) → 래퍼가 물려받은 값을 빼고 계획의 값만 따른다
- 운영 확인 (같은 날 · 사용자가 탭 다시 만들기 09:05:17 → 8개 띄움 09:05:19 ~ 20 → 끝 09:05:21): 탭 8개 모두 `✳ 사용자가 붙인 이름` (일하는 세션은 `◑ …`) · 세션 목록의 `name`과 같다 · 탭으로 가기(②)를 일하는 세션의 탭으로 불러 `ok` (0.36초) · 다시 띄운 직후의 잘못된 「멈춘 듯」 · 「API 장애 같음」도 없었다 (10.53 의 수정 확인)

### 10.55 레지스트리 Path 의 `%PATH%` 는 읽는 프로세스의 값으로 펼쳐진다 (2026-11-30 · 다른 PC 에서 시험 하나 실패)
- 다른 PC 에 깔아 `npm test` 를 돌리니 477개 가운데 하나만 실패했다: `test/tab.test.js` 「claude 에 넘기는 PATH 는 띄울 때마다 최신」. 그 PC 의 시스템 Path(HKLM)가 `%PATH%;…` 로 자기 자신을 품고 있었다
- 까닭: `[Environment]::GetEnvironmentVariable('Path', 'Machine' | 'User')` 는 값이 `REG_EXPAND_SZ` 면 `%이름%` 을 **읽는 프로세스의 환경 변수로** 펼쳐서 준다. 시험은 기대값을 시험 프로세스(PATH 가 긴)에서 읽고, 래퍼는 「옛 환경」(PATH 가 둘뿐)에서 읽는다 → 두 값이 다르다
- 확인 (이 PC · 사용자 환경 변수 하나를 `%PATH%;C:\csm-tail` 로 잠깐 만들어 두 가지 PATH 로 읽고 지움): `PATH=C:\aaa` → `C:\aaa;C:\csm-tail` · `PATH=C:\bbb;C:\ccc` → `C:\bbb;C:\ccc;C:\csm-tail`
- 쓰는 데는 문제없다: 래퍼가 읽은 값은 「래퍼의 PATH + 레지스트리의 나머지」가 되고, 거기에 래퍼의 PATH 를 뒤에 또 합친다 (같은 폴더는 한 번만) — 잃는 것이 없고, 레지스트리에 새로 생긴 항목도 보인다
- 고친 것: 시험이 기대값을 래퍼와 같은 환경으로 읽는다 (`runPowerShell(script, ms, env)`)

### 10.56 설정의 `defaultSlots` 는 하위 폴더를 못 받았다 (2026-11-30 · 다른 PC 에서 찾음)
- `src/config.js` 의 검사(`DIR_RE`)는 워크스페이스 바로 아래 폴더 이름 하나만 받고, `src/slots.js`(`dirParts`)와 대시보드는 6단계까지 받았다 (11-26 에 여러 단계 폴더를 넣을 때 설정 검사를 같이 고치지 않았다) → 대시보드로 넣은 하위 폴더 슬롯을 설정 파일에는 적을 수 없었다
- 고친 것: 모양 검사를 `lib/paths.js` 한 곳에 두고 설정 · 슬롯 목록이 같이 쓴다. `a\b` 로 적어도 목록에는 `a/b` 로 들어간다 · 같은 폴더를 두 번 적으면(구분자 · 대소문자가 달라도) 겹침으로 거절

### 10.57 전체 켜기 직후 일부 슬롯의 `shellPid` 가 비었다 — 점검과 탭 등록이 겹침 (2026-11-30 · 다른 PC 에서 찾음)
- 증상: 탭 여럿이 한꺼번에 뜬 직후 `state.json` 의 `shellPid` 가 몇 슬롯에서 `null` (실제로는 셸 탭 · 래퍼 pid 는 그대로라 화면은 관리 탭으로 보인다)
- 까닭: 점검은 먼저 「생존을 확인할 래퍼 · 셸」 목록을 뜨고 PowerShell 답을 기다린다. 그 사이에 새 탭의 띄우는 프로그램이 `/internal/launch` 로 등록하면 그 pid 는 이번 생존 확인 결과에 없다 → `observe` 가 「결과에 없음 = 닫힘」으로 보고 방금 받은 pid 를 지웠다. 띄우는 프로그램은 claude 가 도는 동안 다시 묻지 않아서, 그 세션이 끝나거나 다시 뜰 때까지 빈 채로 남는다
- 등록은 래퍼 → 셸 순서로 프로세스를 한 번씩 묻는다 → 그 사이에 점검이 시작하면 셸 pid 만 빈다 (보고된 모양). 래퍼 pid 도 같은 식으로 지워질 수 있었다 (그러면 그 세션은 「기존 탭」으로 보인다)
- 확인 (샌드박스 실제 탭 넷 · 꺼 둔 채로 넣고 전체 켜기 → 새 탭 넷 · 상태 파일을 0.15초마다 읽음):
  - 이 PC 그대로: 옛 코드로 3회 12슬롯 가운데 0 (프로세스 확인이 빨라 겹치지 않는다)
  - PowerShell 답을 1.5초 늦추면 (느린 PC 흉내 · 개발 데몬에만 얹음): 옛 코드 3회 가운데 1회에서 넷 모두 켠 뒤 4.8초에 `shellPid` 가 비었다 — 래퍼 pid 는 그대로 · 화면은 관리 탭. 고친 코드는 같은 조건 5회 20슬롯 가운데 0
- 고친 것: 생존 확인 결과에 없는 pid 는 살아 있는 것으로 본다 (등록하면서 방금 프로세스를 봤다) — 닫힌 탭은 전처럼 생존 확인이 「없다」고 할 때 지운다 (`engine/wrappers.js` `observe` · 시험 `test/shell-tab.test.js`)
- 느리게 만들지 않은 실제 사례: 처음 만든 PC 의 운영 슬롯 8개 가운데 3개도 같은 상태였다 (실제로는 `tab.ps1` 셸 탭 · 래퍼의 부모가 그 셸 · 등록된 셸 pid 만 없음 · 언제부터인지는 기록이 없다)
- 이미 빈 슬롯: 데몬이 점검 때 래퍼의 부모를 보고 다시 채운다 — 그 슬롯 탭의 셸(PowerShell · 명령줄에 `bin\tab.ps1` 과 `-Slot <id>`)일 때만 · 래퍼마다 한 번만 묻는다 (`retryAdopt` → `findShell`). 그 세션이 끝나거나 다시 뜰 때도 채워진다 (띄우는 프로그램이 그때 다시 묻는다)

### 10.58 설정 시험이 한 PC 의 `config.json` 을 가정했다 (2026-11-30 · 다른 PC 에서 시험 하나 실패)
- `test/config.test.js` 는 그 PC 의 `config.json`(저장소에 없다)이 있으면 읽어서 로그인 · 호스트 목록이 차 있는지 · 첫 슬롯이 보호인지까지 봤다 — 처음 만든 PC 의 값이다. 로컬 모드(`access: local`)거나 보호 슬롯이 없는 PC 에서는 멀쩡한 설정인데 실패했다
- 고친 것: PC 마다 다른 값은 묻지 않는다. 남긴 것은 셋 — 검사를 통과한다 · 그것을 바탕으로 하는 확인용 설정(`config.monitor.json`)은 dry-run · 샌드박스와 자료 폴더가 다르다. 로컬 모드 · 보호 슬롯 없는 설정으로 같은 확인을 돌리는 시험을 더했다

### 10.59 손으로 압축한 직후에 전환 전 압축이 또 돌았다 (2026-11-30 · 다른 PC 에서 찾음)
- 보고: 「전환 전 압축 판단이 마지막 답의 문맥만 봐서, 손으로 압축한 직후에도 압축을 또 건다」
- 문맥 읽기는 맞았다: 기록의 압축 줄이 마지막 응답보다 뒤면 압축 뒤 값(`postTokens`)을 쓴다 (`currentOf`). 이 PC 의 기록 33개 · 압축 줄 187개(손 24 · 자동 163)를 제품 파서로 다시 돌려 보니, 압축 줄 뒤부터 다음 응답 전까지 문맥이 압축 뒤 값과 다르게 읽힌 때가 없다 · `postTokens` 가 없는 압축 줄도 없다 (2.1.325 · 2.1.332)
- 실제 까닭은 **언제 정하느냐**였다
  - 전환 전 압축은 전환이 정해질 때의 문맥으로 정해 줄에 넣고, 쉴 때까지 기다렸다가 그대로 실행했다. 그사이 손으로 압축해도(작업 중이던 세션 · 압축이 도는 중이던 세션) 다시 보지 않았다
  - 「지금」 적용이면 돌고 있는 압축을 끊고 처음부터 다시 압축했다
- 또 넣은 `/compact` 는 아무것도 하지 않는다: 방금 압축한 세션이면 Claude Code 가 「압축할 것 없음」만 적는다 (10.60) → 압축 흔적이 안 생겨 데몬은 기한 10분을 다 기다린 뒤에야 전환했다
- 고친 것 (SPEC 8.2): 마지막 응답 뒤에 이미 압축한 세션은 먼저 압축하지 않는다 (문맥 기준과 따로 · 화면 상태 `compacted`) · 시킨 압축이 돌고 있으면 그것을 전환 전 압축으로 삼아 끝나면 전환한다 · 기다리는 전환 전 압축은 점검마다 다시 보고, 필요 없어졌으면 거두고 바로 전환한다
- 샌드박스 실제 탭 (Sonnet ↔ Opus · 문맥 51k · 기준을 1k 로 낮춤)
  - 압축이 도는 중에 모델을 바꿈(지금): 압축 한 번(51k → 9k)만 돌고, 끝난 지 0.5초에 새 모델로 재시작 (모델을 바꾼 뒤 13.4초에 뜸)
  - 전환 전 압축이 쉴 때를 기다리는 사이에 탭에서 손으로 `/compact`: 압축 한 번(51k → 10k) · 전환 전 압축 로그 없이 쉰 지 45초에 전환
  - 방금 압축한 세션의 모델을 바꿈(지금): 먼저 압축하지 않고 1.3초에 새 모델로 뜸

### 10.60 시킨 압축이 흔적 없이 끝나는 두 경우 (2026-11-30 · 샌드박스 실제 탭 · Claude Code 2.1.332)
- **압축할 것 없음**: 방금 압축해 새 메시지가 없는 세션에 `/compact` 를 넣으면 5ms 만에 끝난다. 기록에는 `system/local_command` 줄 하나 — `commandRun.command: "compact"` · 내용 `<local-command-stdout>Not enough messages to compact.</local-command-stdout>` · 결과 종류(`commandOutcome`) 없음. 압축 줄(`compact_boundary`)은 생기지 않는다
- **탭에서 취소(Esc)**: 기록에 아무것도 남지 않는다 (명령 머리말 줄 하나뿐 · 결과 줄 · 압축 줄 없음 — 150초 뒤에 읽어도 같다). 세션 상태만 바뀐다: 압축하는 동안 `busy` → 취소하면 `idle`
- 끝난 압축은 압축 줄과 `idle` 이 거의 같이 온다: 기록에는 압축 줄(04:37:53.325) → 명령 출력 줄(.424) 순서로 적히고 그즈음 쉰다. 0.25초마다 본 네 번 가운데 세 번은 쉼과 압축 줄이 같이 보였고, 한 번은 쉼이 먼저 보인 뒤 0.25초 안에 압축 줄이 읽혔다 → 흔적 없이 쉰다고 바로 판단하지 않고 10초를 둔다
- 전에는 둘 다 기한을 다 기다렸다 (지금 압축 5분 `압축 흔적 없음` · 전환 전 압축 10분 `전환 전 압축 실패 · 압축 흔적 없음 · 10분 · 그대로 전환`)
- 고친 것 (SPEC 8.1 · 8.2)
  - 「압축할 것 없음」 줄을 읽는다 (Claude Code 의 문구 · 대화 내용이 아니다) → 바로 거두고, 전환 전 압축이었으면 한 것으로 치고 전환한다
  - 취소: 시킨 압축이 도는 세션을 「작업 중」으로 본 뒤에, 압축 흔적 없이 쉰 지 10초가 되면 거둔다 (전환 전 압축이었으면 그대로 전환). 문구에 기대지 않으므로 다른 까닭으로 흔적 없이 끝난 것도 여기서 잡힌다. 한 번도 「작업 중」으로 못 봤으면 판단하지 않고 기한대로 둔다
- 샌드박스 실제 탭
  - 방금 압축한 세션의 전환 전 압축(기준을 낮춰 일부러 넣음): `압축할 것 없음 · 그대로 전환` · 모델을 바꾼 뒤 2.6초에 새 모델로 뜸 (전에는 10분)
  - 전환 전 압축(문맥 51k)이 도는 중에 Esc: 10.6초 뒤 `전환 전 압축 취소 · 흔적 없이 멈춤 · 그대로 전환` · Esc 뒤 12초에 새 모델로 뜸 (전에는 10분)

### 10.61 앱 화면이 잠깐 안 나옴 — 열 때마다 화면 파일 전체를 다시 받았다 (2026-11-30 · 사용자 신고 · PC 쪽 기록으로 봄)
- 신고: 15:13 무렵 앱 화면이 잠깐 안 나왔다. 폰 쪽 기록은 못 봤다 (원인 확정 아님) — 아래는 PC 의 Tailscale 서비스 로그(`C:\ProgramData\Tailscale\Logs`)와 데몬 기록으로 본 것
  - 데몬 · PC 는 정상: 재시작 · 오류 없음 · 그 시간에도 5초마다 상태 요청에 답함 · Windows 기록에 사건 없음
  - 15:13:30 폰이 연결을 다시 맺음(앱 열림) → 2초 안에 32만 바이트를 보냄 (화면 전체) · 15:14:03 에 한 번 더
  - 15:13:45 `http: proxy error: context canceled` 3번 + `http2: received GOAWAY` (그날 이 한 번뿐): 앱을 열 때 맺은 첫 연결 하나가 15초쯤 뒤에야 붙었고 거기 실린 요청 셋은 닿자마자 취소됐다
  - 15:14:31 ~ 15:15:03 폰이 15초씩 두 번 응답 없음 (`Retrying handshake because we stopped hearing back after 15 seconds` — 4분마다 나오는 같은 줄은 상시 연결의 평소 모습이라 구분한다: 화면이 오가는 중에 나온 것만 본다)
  - → 폰이 깨어난 직후 폰 쪽 연결이 잠깐씩 멎은 것으로 추정
- 찾은 약점 (이것은 확인): 그날 오후 앱을 연 다섯 번 모두 「보냄 +32만 바이트」 — **앱을 아이콘으로 열 때마다 화면 파일 전체를 다시 받았다**
  - 까닭 ①: `MainActivity` 가 `singleTask` 라 아이콘을 누르면 떠 있는 화면에 `onNewIntent` 가 오고, 거기서 `loadUrl(주소 + "/")` 을 불렀다 — 탭(`#log`)이 붙은 주소는 같은 문서라 화면만 바뀌지만, 탭이 없는 주소는 새로 받기다 (주석은 「같은 문서면 화면만 바뀐다」였다)
  - 까닭 ②: 화면 파일은 `Cache-Control: no-cache` 인데 꼬리표(ETag · Last-Modified)가 없었다 → 물어볼 것이 없어 늘 전체를 받는다 (35개 · 291KB · 압축 없음)
  - 까닭 ③: 첫 상태가 올 때까지 본문이 비어 있고(`frame.js` — `data.status` 가 없으면 빈 화면), 읽기에 시간 제한이 없었다 → 연결이 멎은 순간에 열면 빈 화면인 채로 기다린다
- 고침 (SPEC 14.5 · 14.6 · 14.14 · 앱 v1.2.3)
  - 서버: 화면 파일에 내용으로 만든 꼬리표 → 같으면 304 · 상태에 화면 파일 묶음의 버전(`web`)
  - 앱: 떠 있는 대시보드는 화면에 물어(`window.csmResume()`) 그대로 써도 되면 다시 받지 않는다 · 화면 파일이 바뀌었거나 못 그린 화면이면 전처럼 새로 받는다
  - 화면: 읽기는 10초까지 · 다시 보이면 바로 한 번 읽고 그동안 `연결 중`
- 확인 (Edge headless · 실제 `createServer` · 꾸민 상태 · 앱 다리는 흉내): 처음 받기 287,104B → 같은 주소를 다시 열면 15,990B (30개 모두 다시 묻기만 · 주 문서 · 매니페스트 · 아이콘은 DevTools 에 200 으로 보이나 받은 양은 머리뿐) · `csmResume()` true · 다시 보인 직후 화면 버전이 바뀌면 스스로 새로 받음 · 보는 중에 바뀐 것은 그대로 두고 `csmResume()` false · 멎은 상태 요청은 10초 뒤 `끊김` → 다음 읽기에 살아남 · 콘솔 오류 없음
- 못 본 것: 폰에서의 실제 동작 (앱 v1.2.3 을 깔아야 한다 · 사용자가 받는다) — 다시 열 때 화면이 그대로인지 · 알림에서 온 탭 이동 · 화면을 고친 뒤 새로 받는지

### 10.62 알림 창이 흐리다 — 트레이가 뜰 때의 배율로만 그렸다 (2026-11-30 · 사용자 지적 · 모니터 사진 · 그 PC 는 못 봄)
- 지적: 다른 PC(로컬 모드)의 알림 창 글자 · 테두리가 늘린 그림처럼 뭉개져 보인다 (같은 화면의 작업 표시줄 글자는 또렷하다). 그 PC 는 직접 못 봤다 — 아래 까닭은 코드로 확인한 것이고, 그 PC 에서 무엇이 계기였는지는 모른다
- 까닭 (확인): 트레이 프로세스가 「시스템 배율」 방식(`SetProcessDpiAwarenessContext(-2)`)이었고, 배율을 뜰 때 한 번(`Graphics.FromHwnd(0).DpiX`) 읽어 그 크기로 그렸다. 이 방식의 창은 프로세스가 뜰 때의 주 화면 배율로 그린 것으로 치고, 지금 화면의 배율이 그와 다르면 Windows 가 그린 것을 그림째 늘리거나 줄인다 → 흐리다
  - 계기가 될 수 있는 것: 트레이가 뜬 뒤 화면 배율을 바꿈 · 주 화면을 바꿈 · 노트북을 꽂고 뺌 · 원격 접속 — 트레이는 로그인할 때 한 번 떠서 계속 떠 있다
  - 알림 창은 창 하나를 통째로 그린 그림(`UpdateLayeredWindow`)이라 늘어나면 글자 · 테두리 · 그림자가 모두 뭉개진다. 메뉴 · 알림 영역 아이콘도 같은 방식이었다
- 고침 (SPEC 14.7 · 15.1)
  - 프로세스를 「화면마다」 방식으로 (`-4` per-monitor v2 → `-3` → `-2` · 이 스레드도 `SetThreadDpiAwarenessContext(-4)`) → Windows 가 늘리지 않고 트레이가 직접 그린다
  - 배율 = 주 화면의 지금 값 (`GetDpiForMonitor` — `Graphics.DpiX` 는 프로세스가 뜰 때 값이다)
  - 알림 창: 새 카드가 올 때 · 떠 있는 동안 1초마다 보고, 바뀌었으면 떠 있는 카드를 다시 재고 다시 그려 자리를 다시 잡는다 (`Stack.Rescale`)
  - 메뉴 · 알림 영역 아이콘: 5초마다 · 메뉴를 열 때 보고 글자 · 줄 아이콘 · 줄 간격 · 아이콘 크기를 다시 맞춘다 (글자는 포인트 → 픽셀 — 포인트면 뜰 때 배율로 굳는다) · `tray.log` 에 `화면 배율 n%`
- 확인 (이 PC · 화면 하나 · 100%)
  - 100% 에서 알림 창 · 메뉴 그림(`-Render`)이 고치기 전과 바이트까지 같다
  - `-TestDpi 120` · `144`: 125% · 150% 그림이 그 크기로 선명하다 (줄 아이콘 20px · 알림 창 아이콘 30px PNG 를 그대로)
  - 연습 트레이(창 없이 · 운영과 같은 길)의 프로세스가 per-monitor v2 로 잡힌다 (`GetDpiAwarenessContextForProcess` · 고치기 전 운영 트레이는 시스템 배율)
  - 배율 바뀜 흉내 (`tray.ps1` 의 C# 을 그대로 떼어 · `Win.DpiTest` 96 → 144 → 96 · 화면에 실제로 띄움): 떠 있던 카드 둘이 1초 안에 폭 360 → 540 → 360px 로 다시 그려지고 자리(오른쪽 · 아래 16 → 24 → 16px · 카드 사이 8 → 12 → 8px)를 다시 잡는다 · 바뀐 뒤에 온 카드도 같은 배율 · 화면에 찍힌 글자가 선명하다
- 못 본 것: 배율이 실제로 다른 화면에서의 모습 (이 PC 는 화면 하나 · 100% 라 화면 설정을 바꿔야 볼 수 있다) · 지적이 나온 PC — `git pull` 뒤 트레이를 다시 띄우고 본다 (`tray.log` 의 `트레이 시작 (… 배율 n%)` 로 그 PC 의 배율을 안다)

### 10.63 알림 창 글자가 흐리다 — GDI 가 그 크기에 바로 그린 회색조 글자 (2026-11-30 · 사용자 지적 · 브라우저와 견줌)
- 지적: 10.62 를 고친 뒤 이 PC(화면 하나 · 100% — 늘어날 일이 없다)에서 띄운 시험 알림도 흐리다 → 늘어남과 별개로 글자 자체가 흐렸다 (10.62 의 사진도 이것이 주된 까닭이었을 수 있다 — 그 PC 는 못 봤다)
- 견줌: 같은 글자(Pretendard · 제목 600 15px · 내용 14px)를 Edge headless 가 그린 것과 픽셀을 키워 나란히 — 알림 창은 획 가장자리가 계단지고 가는 획이 회색으로 번졌다. 글자 폭도 달랐다 (GDI 는 글자마다 폭을 정수 픽셀로 맞춘다 — 내용 한 줄이 브라우저보다 넓다)
  - 까닭: 글자를 GDI 의 회색조(`ANTIALIASED_QUALITY`)로 그 크기에 바로 그렸다. 힌팅 없는 글꼴(WOFF2 를 푼 가변 글꼴)이라 획이 픽셀에 맞지 않고, 회색조는 가로 해상도가 픽셀 하나다. 브라우저 · Windows 는 가로를 부화소(R · G · B)까지 쓴다
  - GDI 의 ClearType(`lfQuality` 5 · 6)은 못 쓴다: 메모리 그림에서 글자 색 · 굵기가 틀어진다 (다시 해 봄 — 내용 글자가 검고 굵게 나온다)
- 고침 (SPEC 15.1 · `bin/tray.ps1` `Gdi.Shrink`): 글자를 6배 크게(가로 · 세로) GDI 회색조로 그린 뒤 줄인다
  - 세로는 6줄을 고르게 · 가로는 채널마다 제 부화소 자리를 가운데로 부화소 다섯에 걸쳐 (무게 8 · 77 · 86 · 77 · 8 / 256 — 색 번짐을 누르는 흔한 값)
  - Windows 의 글자 다듬기 설정을 따른다 (`SystemParametersInfo` — ClearType 이면 RGB · BGR 순서대로 · 아니면 가로도 고르게 = 회색조)
  - 재는 것(줄 바꿈 · 말줄임 · 시각 폭)도 6배 크기로 → 글자 사이가 1/6 px 까지 맞는다 · 카드에 붙일 때는 픽셀 그대로 (보간 없이 — 보간하면 부화소 색이 섞인다)
- 확인 (이 PC · 100% · ClearType RGB): 브라우저 그림과 획 모양 · 글자 폭 · 가장자리 색이 거의 같다 (잉크 양은 알림 창이 15% 쯤 많다 — 조금 진하다) · 회색조 길 · 125% · 150% · 다크도 그림으로 봄 · 연습 데몬의 `시험` 으로 실제 화면에 띄워 찍은 것도 같다 (찍힌 픽셀에 부화소 색이 그대로)
- 못 본 것: 다른 PC 의 화면. 부화소 순서가 다르거나 세로로 돌린 모니터는 Windows 의 ClearType 설정이 맞아야 한다 (브라우저와 같은 조건)

### 10.64 알림 창을 눌러 탭으로 가는 데 0.3초 넘게 — 누를 때마다 PowerShell 을 새로 띄웠다 (2026-12-01 · 사용자 지적 · 이 PC 에서 잼)
- 지적: 알림 창을 눌렀을 때 세션 탭으로 이어지는 반응이 살짝 느리다
- 잰 것 (이 PC · 창 하나 · 탭 8개 · 같은 일을 읽기만 하는 스크립트로 단계마다): 한 번에 295 ~ 345ms (그날 처음은 460ms)
  - PowerShell 이 떠서 스크립트 첫 줄까지 135ms · `Add-Type` 으로 C# 세 줄을 컴파일 65ms · UI Automation 이 처음 깨어나며 창을 찾기 50ms (처음 146ms) · 탭 찾기 + 이름 읽기 9ms
  - 정작 하는 일(창 · 탭 찾기)은 같은 프로세스에서 다시 하면 8ms — 나머지는 다 준비다
- 고침 (SPEC 14.7): 도우미를 띄워 둔다 (`bin/focus-tab.ps1 -Serve` · `win/focus.js` `FocusServer` — 자원 화면의 `res-probe.ps1` 과 같은 방식 · 10.49)
  - 한 줄 묻고(번호 · 슬롯 이름 · 세션 이름 base64 · WT pid) 한 줄 받는다 · 받은 글자는 스크립트가 같은 규칙으로 다시 검사 · 요청마다 창 · 탭을 새로 찾는다 (붙잡아 두는 것 없음)
  - 늘 띄워 둔다 (탭이 하나라도 있는 동안 · 데몬이 뜰 때와 30초마다 살핀다 · 탭이 다 없어지고 10분 뒤에 입력을 닫아 끝낸다) — 처음에는 트레이가 알림 · 세션 목록을 가져갈 때만 띄웠는데 사용자가 어느 PC 나 상시로 하자고 했다 (같은 날). 떠 있는 동안 전용 메모리 72MB (작업 집합 90MB)
  - 못 물었으면 (아직 없음 · 죽음 · 3초 안에 답 없음 · 오류) 전처럼 한 번 띄운다
- 확인 (이 PC · 실제 탭 · 데몬 없이 `focusTab` 을 바로 불러): 띄워 둔 도우미에 물으면 9ms (없는 이름 → `notfound`) · 탭 고르기까지 9 ~ 22ms (`ok` — 이미 골라져 있는 탭의 이름으로 물어 보이는 변화 없이) · 처음(뜨는 것까지)은 314ms 로 전과 같다 · 닫으면 프로세스가 남지 않는다
- 못 본 것: 다른 PC 에서의 시간 (PowerShell 이 느리게 뜨는 PC 일수록 차이가 크다) · 알림 창을 실제로 눌러 탭이 바뀌기까지 (운영 창에서는 남이 보고 있는 탭을 바꾸게 돼 누르지 않았다)

### 10.65 한도가 세션 하나에만 뜬다 — 「한도로 멈춘 세션」을 한도 자체처럼 보여 줬다 (2026-12-01 · 사용자 지적 · 다른 PC 의 화면 사진)
- 지적: 세션 한도(5시간)가 100% 인데 이상 구역에 `한도 · 세션 하나 · 1분` 한 줄 · 세션 표에서도 그 세션만 빨간 `한도`. 「5시간 한도 걸리면 그건 그냥 다 걸린 거지 1개 세션에만 뜨면 이상하다 · 주간 한도나 Fable 한도도 마찬가지」
- 까닭: 화면의 `한도` · `Fable 한도`는 계정의 상태가 아니라 「이 세션의 기록 마지막이 한도 오류다」(`stoppedByLimit` → 상태 `glimit` · `limit`)였다. 한도가 걸린 순간 일하던 세션만 그 오류를 받으므로 쉬던 세션은 표시가 없다 — 계정 전체의 일이 세션 하나의 고장처럼 보였다
  - 한도가 풀린 뒤에도 그 세션은 이어서 시킬 때까지 `한도`로 남았다 (한도는 이미 없는데)
  - 로그 · 알림도 세션마다 `한도 · 세션 이름 / five_hour` (세션 셋이 걸리면 경고 셋)
- 데몬이 이미 아는 것: 사용량 (세션 · 주간의 % 와 초기화 시각 · statusline 값 · 14.9) · 한도 오류의 `rateLimitType`(`five_hour` · `seven_day…`)과 `resetsAt` · Fable 복귀 예정 — 계정 단위로 말하는 데 모자란 것이 없었다
- 고침 (SPEC 7.7): 걸려 있는 한도는 계정의 일로 이상 구역에 한 줄 (`세션 한도 · 17분 남음 · 멈춘 세션 1`) · 그 한도로 멈춘 세션은 `멈춤`(강조색) · 풀린 뒤에도 멈춰 있으면 `멈춤 · 세션 · 30분` + `재개` · 경고 로그는 그 주기에 한 번
  - 한도로 멈춘 세션에 작업 명령을 아예 못 보내던 것도 같이 풀었다 — 한도가 풀린 뒤에는 `재개`를 보낼 수 있다 (전에는 재시작으로만 이어 줄 수 있었다)
- 확인: 꾸민 상태로 세 장면을 찍음 (실제 화면 코드 · 계정 한도는 실제 `lib/limits.js` 로 계산 — 걸려 있을 때 · 풀린 뒤 · Fable 한도 / PC · 폰) · 시험 504
- 못 본 것: 실제로 한도에 걸린 계정에서의 모습 · 세션 · 주간 밖의 `rateLimitType` 값들 (앞머리가 `five_hour` · `seven_day` 가 아니면 `한도`로 묶고, 초기화 시각이 없으면 걸려 있다고 보지 않는다) · 초기화권으로 같은 주기 안에서 사용량이 내려간 경우 (사용량 값은 주기가 끝날 때까지 100% 로 남는다 — 10.51 의 옛 값 거르기 · Fable 복귀를 지시하면 버린다 → 10.66 에서 고침)

### 10.66 초기화권을 써도 주간 한도가 그대로 — 초기화권은 초기화 시각을 그대로 둔 채 내린다 (2026-12-02 · 사용자 지적 · 다른 PC)
- 지적: 「회사 pc 초기화권 써서 초기화했는데 주간 한도가 초기화 안된 것처럼 보여」 (그 PC 의 화면은 못 봤다 — 아래는 코드와 Claude Code 로 확인한 것)
- 초기화권이 하는 일 (Claude Code 2.1.334 실행 파일의 문구 · 서버 쪽 동작은 못 봤다): 종류 넷 — 5시간 · 주간 · Fable · 전부. 「Refills your {limits} now · … · your weekly reset day stays {week}」 · Fable 것은 「what Fable used is back in your weekly limit」 → **주간 초기화 시각(`resets_at`)은 그대로이고 사용률만 내려간다**
  - statusline 의 `rate_limits` 는 응답 머리(`anthropic-ratelimit-unified-*`)에서 온다 · 한도 오류(429)의 머리도 같이 읽는다 · 초기화 시각이 지난 한도는 넘기지 않는다
- 까닭 셋 (확인)
  - 사용량: 10.51 의 옛 값 거르기가 「초기화 시각이 같으면 같은 주기 · 사용률은 줄지 않으니 큰 쪽」이었다 → 초기화권으로 내려간 값을 쉬던 세션의 옛 값으로 보고 버렸다. 풀 길은 `Fable` 복귀 지시뿐이었고 (주간 한도에는 맞지 않는 길), 그 뒤에도 쉬던 세션이 초기화 전 값(100%)을 다시 쓰면 큰 쪽이라 또 받았다
  - 걸려 있는 한도 (7.7): 주간 한도로 멈춘 세션의 오류에 적힌 초기화 시각이 토요일이라 그때까지 `주간 한도 · n일 남음 · 멈춘 세션 n` 이 남았다
  - 작업 명령: 같은 판단으로 그 세션들에 `재개`를 못 보냈다
- 고침 (SPEC 7.7 · 14.9)
  - statusline 이 그 세션의 기록 파일 수정 시각(`transcript_at`)을 같이 남긴다 → 데몬은 더 늦은 쪽을 믿는다 (내려가도 받고 · 옛 값은 높아도 버린다). 이 PC 의 `statusline.py` 를 고쳤다 · 다른 PC 는 README 「사용량」의 몇 줄
  - `transcript_at` 이 없는 PC: 100% 인 값을 받은 뒤 5분 넘어 어느 세션이든 응답을 받았으면 그 값을 버리고 파일의 값부터 다시 (100% 면 요청이 안 되므로 그 값은 이제 아니다). 100% 아래에서 쓴 초기화권은 이 길로는 못 가른다
  - 한도로 멈춘 세션: 그 오류 뒤 5분 넘어 어느 세션이든 응답을 받았으면 풀린 것 (세션 · 주간은 어느 모델이든 · Fable 은 Fable 로) → 이상 구역의 줄이 빠지고 `재개` 를 보낼 수 있다. 5분은 한도에 걸리기 전에 보낸 요청이 늦게 끝난 응답을 거르려고
- 확인: 시험 (초기화권 장면 — 같은 초기화 시각에 내려간 값 · 그 뒤 쉬던 세션의 100% · 옛 스크립트의 100% · 주간 한도로 멈춘 세션 뒤 다른 세션의 응답) · 이 PC 의 statusline 이 새 칸을 남기는 것 (실제 파일)
- 못 본 것: 초기화권을 실제로 쓴 계정의 파일 (이 PC 는 안 썼다) · 초기화권을 쓴 세션이 곧바로 새 사용률을 받는지 (Claude Code 는 쓴 뒤 사용량을 비운다 — 다음 응답까지 파일을 안 쓸 수 있다) · 다른 PC 의 statusline 스크립트 모양

### 10.67 Ultracode 는 설정 키 하나로 켜진다 — `--settings` 로 세션마다 (2026-12-02 · Claude Code 2.1.334 · 사용자 요청)
- 요청: 병렬로 할 수 있는 일을 최대한 병렬로 하게 하는 모드 → 따로 만들지 않고 Claude Code 의 Ultracode 를 대시보드에서 켜기로 (사용자: 「ultracode 를 켜는 것만으로도 …」 → 「상관없어 · Ultracode 를 대시보드에서 켤 수 있게만」)
- Ultracode (실행 파일의 문구로 확인): 켜지면 모델에게 「실질적인 일마다 워크플로를 짜서 돌려라 · 가장 철저하고 맞는 답 · 토큰 비용은 제약이 아니다 · 대화나 아주 작은 일만 혼자」. 워크플로 = 에이전트 여럿을 병렬로 · 서로 검증
  - 켜는 길: 설정 키 `ultracode` · `/effort ultracode` · `--effort ultracode` — 요청됐는지는 「설정 키 또는 effort 가 ultracode」 · 실제로 켜지는지는 「동적 워크플로가 켜져 있고 그 모델이 된다」
  - effort 와 따로다: `/effort` 의 문구가 「Ultracode on (this session only) … Effort stays …」 → 슬롯의 effort(max)를 그대로 두고 설정 키로 켠다
  - 동적 워크플로: `/config` 의 Dynamic workflows = 설정 키 `enableWorkflows` (기본값은 요금제 · 계정마다) · 관리 설정 `disableWorkflows` 면 못 켠다
- 실제로 해 봄 (`data/probe` 에서 `claude -p --no-session-persistence` · Opus · effort low · 질문에 「ultracode」 글자를 넣지 않음 — 그 글자가 프롬프트에 있으면 키워드로 켜진다):
  - `--settings {"ultracode":true}` → 모델이 보는 켜진 모드 「bypass permissions, ultracode」 · 없으면 「bypass permissions」
  - `--settings {"ultracode":true,"enableWorkflows":false}` → Ultracode 도 워크플로 도구도 없다 → `--settings` 의 `enableWorkflows` 가 먹는다 = 켤 때 같이 넘기면 동적 워크플로가 꺼진 PC 에서도 그 세션만 켜진다
  - 데몬은 이미 `--settings` 를 쓴다 (자동 압축 끔 · 쉴 때 압축 끔) → 여럿이면 하나로 합친다 (같은 옵션을 두 번 주면 하나만 먹을 수 있다 — 따로 재 보지는 않았다)
- 고침 (SPEC 6.7): 슬롯 설정 `ultracode` · 세션 설정 · 전체 설정 · 폴더 추가 · PC 상세 · 표의 모델 칸 메뉴 · 모델 줄과 폰 세션 줄의 표시 · 바꾸면 적용 대기
- 모델 (같은 날 · 사용자 질문 「Fable 과 sonnet 에서도 되는 거 맞지?」): Claude Code 가 Ultracode 를 받는 모델 = effort `xhigh` 를 받는 모델 (3.x · 4.x 들은 뺀다)
  - Sonnet 5.5 · Haiku 5.5: `-p` 로 켜짐 확인 (설정 없이는 꺼짐)
  - Fable 5.2: 그날 한도라 `-p` 로는 못 봤다 — 이 PC 의 Fable 5.2 응답 기록이 effort `xhigh` 11,477번 · `max` 3,824번이다 (기록의 effort 칸만 셈) → `xhigh` 를 받는 모델이라 켜진다 (추론)
- 못 본 것: Fable 에서 실제로 켜진 모습 · 다른 PC 의 동적 워크플로 기본값 · 실제 세션(탭)에서 켠 모습

### 10.68 코드 리뷰에서 본 실제 데이터 · 환경 (2026-12-02 · 이 PC · Claude Code 2.1.334 · 리뷰 기록은 REVIEW.md)
리뷰 갈래들이 실제로 재거나 실제 파일로 확인한 것만. 화면 숫자는 꾸민 데이터(세션 8개)를 실제 서버 코드로 띄우고 Edge headless 로 쟀다. PowerShell 은 데몬이 쓰는 Windows PowerShell 5.1 을 따로 띄워 쟀다 (운영 데몬 · 트레이는 건드리지 않음).
- **프로세스 시작 시각은 두 가지 정밀도다** (셸 종료가 막히던 까닭)
  - 프로세스 표(`Get-CimInstance Win32_Process` · `CreationDate.ToFileTime()`)는 µs 에서 버려 100ns 자리가 늘 0 · 조회(`Get-Process` · `StartTime.ToFileTime()`)는 100ns 까지. 실제 프로세스 6개가 모두 끝자리만 달랐다 (예 `…657600` / `…657607`). 355개를 견주니 354개가 「조회 값을 µs 에서 버린 것 = 표 값」 (나머지 하나는 Idle) — 반올림이 아니라 버림
  - 화면의 셸 종료는 표 값을 보내고 끄기 직전 확인은 조회 값과 100ns 째 견줘서, 열에 아홉이 `시작 시각 다름`으로 막혔다 (시험은 가짜 표 값을 손으로 맞춰 못 잡았다) → µs 로 견준다 (`win/proc.js` `startUs` · SPEC 18). 같은 µs 면 어느 쪽이 먼저인지 모른다 (탭 깨우기는 바쁜 것으로 본다)
- **기록에 version 없는 메타 줄이 많이 붙는다** (형식 점검 · SPEC 14.12)
  - 워크플로를 기다리는 세션은 표지 줄(응답 · 압축 …) 없이 메타 줄이 1분에 20 ~ 35줄씩 붙는다: 그때 일하던 세션 셋이 25 ~ 35분 동안 874 · 1,517 · 1,549줄 · version 이 든 줄 0. 메타 type 21가지(`data-flow-records` · `session-owner` · `last-prompt` …)에는 version 이 없다
  - 이 PC 기록 35개 (줄의 모양만 셈 · 내용은 안 봄): 표지 없는 줄이 이어진 최대 2,117줄 · 대화 줄만 세면 42줄. 표지 없는 줄 가운데 version 이 있는 type 은 `user` · `api-request` · `attachment` · `system` · `api-request-shape`. `user` 줄의 version 은 message 뒤라 줄 앞 4KB 너머인 것이 많다 (2만 3천여 줄) → type 으로 잡는다
  - 그래서 「표지 없는 줄 2000줄」을 그대로 세면 거짓 경고가 난다 (1차 고침으로 재 보니 워크플로를 기다리던 세션 하나가 2,119줄 · 다음 user 줄에서 경고) → 대화 줄만 센다 (`claude/transcripts.js` `noteMiss`)
- **기록 폴더 이름은 겹칠 수 있다**: Claude Code 는 폴더 경로의 영문 · 숫자 밖을 모두 `-` 로 바꾼다 (실행 파일의 규칙 · 200자가 넘으면 해시 · `~/.claude/projects` 의 이름도 그 모양) → `my_app` · `my-app` · `a\b` · `a-b` 가 기록 폴더 하나를 같이 쓴다 (이 PC 에는 겹침 없음). 기록 35개 모두 앞 2.8KB 안에 `cwd` · `entrypoint` 가 있다 → 파일마다 읽어도 처음 3.5ms · 그 뒤 0.6ms (SPEC 6.4)
- **PowerShell 한 번의 값** (이 PC)
  - 셸 탭 깨우기 한 탭: 프로세스 조회 0.27 ~ 0.29초 · 프로세스 표 0.28 ~ 0.30초 · 콘솔 입력(`Add-Type`) 0.22 ~ 0.25초 → 탭 하나 0.8초. 차례로 하면 셸 탭 8개 전체 켜기에 6.4 ~ 7초 (명령 뒤 5초 · 10.53 을 넘는다) → 한꺼번에 (SPEC 10.2)
  - 트레이의 `Get-ScheduledTask`: 평균 383ms (15번 · 369 ~ 475ms) · WMI 를 거쳐 WmiPrvSE CPU 0.11초씩 — 5초마다 화면 스레드에서 돌아 그동안 메뉴 · 알림 창이 멎었다 (운영 트레이 CPU 누적 57초 · 약 7시간). 작업 스케줄러 COM(`Schedule.Service` · `GetFolder('\').GetTask`)은 1ms 이고, 보통 권한(`runas /trustlevel`)에서도 답이 같다 → COM 으로 (SPEC 14.7). `tailscale status` 는 18ms
  - 자원 읽기(`res-probe` · 1초마다): 프로세스 표(331개) 58ms · CPU 12 ~ 16ms + WmiPrvSE 약 47ms · GPU 카운터 2ms (처음만 느림) → 코어 하나의 6.5% · 32코어 PC 의 0.2% (10.49 와 같은 크기)
    - 고친 뒤 (같은 날 오후 · `1327ac4` · SPEC 14.15): 프로세스 표를 C# 의 `NtQuerySystemInformation(SystemProcessInformation)` 한 번으로 — Win32_Process 가 안에서 읽는 것과 같은 값이고 프로세스 핸들을 열지 않는다. 옛것과 같은 때 읽어 견주니 pid 349개의 부모 · 이름 · 뜬 시각(µs 에서 버림)이 모두 같았다 (Idle · System 이름도). 컴파일을 일부러 깨면 WMI 로 돌아가 같은 표
    - 잰 값 (1초마다 20 ~ 30번 · 다른 일이 돌아 바탕 WmiPrvSE 가 0 ~ 40ms/초로 흔들려 따로 쟀다): 한 번 80ms → 6ms · CPU 약 100ms (PowerShell 24 ~ 34 + WmiPrvSE 65 ~ 75) → 7ms (WmiPrvSE 0) · 첫 답(뜨기 + 컴파일) 0.28 ~ 0.5초 → 0.25초. 문서를 맞추며 다시 재 봄 (옛 · 새 스크립트 20번씩 두 차례 · 프로세스 약 390개): 중앙값 107 · 150ms → 6 · 7ms
  - 평소 점검: 생존 확인 PowerShell 1분에 한 번 280ms · git 은 슬롯마다 1분에 두 번 17 ~ 23ms
- **git status 는 clean 필터를 띄운다**: `--no-optional-locks status` 는 stat 만 바뀐 파일에 clean 필터(LFS 등)를 부르고 인덱스를 고쳐 쓰지 않아 다음에도 또 부른다 (필터를 건 스크래치 저장소에서 두 번 돌리니 두 번 뜸) → 필터를 끈 채 묻는다 (SPEC 14.11). reflog 제목을 `%<(18,trunc)` 로 자르면 첫 커밋이 `commit (initial)..` 이 되어 오늘 커밋 수에서 빠졌다 → 20칸
- **화면 · 서버 크기** (꾸민 세션 8개)
  - `/api/status` 9.6KB · 만드는 데 0.03ms · gzip 이면 2.4KB (5초마다면 시간당 약 7MB → 2MB). 화면 글자 파일 273KB → gzip 100KB. 글꼴 `PretendardVariable.woff2` 2,057,688B (`font-display: swap` 이라 그리기를 막지 않는다)
  - 화면을 통째로 다시 그려도 PC 3ms · 폰(CPU 4배 느리게) 6ms. PC 세션 표 `#scr` 51KB · 노드 1,051 가운데 닫힌 메뉴가 31KB · 639 → 열 때만 그려 19KB · 412
  - 화면 모듈은 import 를 따라 HTML 뒤로 네 번 왕복한 뒤에야 상태를 읽었다 → `modulepreload` 21개
- **트레이 나누기** (같은 날 오후 · `bdf0175`): `tray.ps1` 1,473 → 437줄 — C# 약 740줄을 `bin/tray/*.cs` 넷(Menu · Gdi · Card · Stack — 뜰 때 한 번에 컴파일)으로 · 나머지를 점 소싱 셋(`state.ps1` · `act.ps1` · `draw.ps1` — 함수 · 변수만 · 흐름 · exit 는 `tray.ps1` 에)으로. 나누기 전과 `-Dump` 글자 · `-Render` 그림(100% · 150% · 알림 창)이 바이트까지 같고 함수 41개가 그대로다 (AST). 문서를 맞추며 옛 · 새 `bin` 을 따로 꺼내 `-Dump -State on,opus` · `-Render -State toast` · 150% 메뉴를 다시 견줌 — 같음
- **다크의 빨강 · 강조색** (uiux#13 · 토큰 값으로 계산 · 그대로 둠 — DESIGN 7): 빨강 ↔ 강조색 ΔE2000 다크(`#f07466` ↔ `#e2895c`) 11.5 · 라이트(`#c4302b` ↔ `#a9532e`) 10.7 — 다크만의 일이 아니다. a* 차이는 다크 17 · 라이트 25 라 9px 등에서는 다크가 더 가깝게 보인다. 제2색맹 흉내(Machado 2009 · 정도 1.0)에서는 빨강 ↔ 강조색 라이트 1.6 · 다크 2.4 로 거의 같은 색 · 초록과도 9 ~ 14 (등 옆의 낱말로 읽힌다)
- **로그 · 기록 읽기**: 실제 `events.jsonl` 121KB (813줄 · 20일) — 최근 8줄 0.20ms · 세션 · 경고로 거르기 0.38ms · 하루 6KB 쯤이라 2MB(돌려쓰기)까지 약 11개월 · 꽉 찬 로그(3만 3천 줄)도 14 ~ 18ms. 큰 기록의 처음 읽기: Fable 흔적 없는 200MB 185ms · Opus 만 쓴 150MB 284ms (뜰 때 한 번). `state.json` 26KB
- **시험**: 510개 80초 → 622개 36초 (`node --test test/` · 32코어) → 남은 제안 고침 뒤 637개 34초. `tab.test.js` 의 `Promise.race` 60초 타이머가 남아 시험이 끝난 뒤 그 파일이 60초를 더 살았다 → `unref`. 510개 때 줄 커버리지 94.9% · 분기 89.8% — 화면 JS 3,833줄(`web/js` 3,657 + `web` 바로 아래 176)은 측정 밖이었다 (지금은 node 에서 화면 모듈을 그려 보는 시험이 있다)

### 10.69 떠 있는 세션에 친 명령 — `/model` · `/effort` · `/effort ultracode` · 설정 파일 (2026-12-03 · Claude Code 2.1.335 · 사용자 요청 · SPEC 8.3)
스크래치 폴더에 claude 하나를 따로 띄우고(별도 WT 창 · 관리 대상 아님 · Sonnet · 짧은 질문 몇 번) 작업 명령과 같은 콘솔 입력으로 쳐 봤다. 기록에서는 모델 · effort 필드와 명령 결과 줄만 봤다.
- **effort 환경 변수가 `/effort`를 막는다**: 실행 파일에 `Not applied: CLAUDE_CODE_EFFORT_LEVEL=… overrides effort this session` 문구가 있다 — 래퍼가 정한 effort 를 이 변수로 넘겨서(10.12) 탭에서 친 `/effort`가 먹지 않았다
  - 변수 없이 `--effort max`로 띄우면 응답의 effort 는 max · 그 뒤 `/effort medium` → 다음 응답 medium (바로 먹는다)
- **`/model haiku`**: 바로 바뀐다. 캐시가 따뜻하고 계열이 바뀌면 확인 창이 뜬다 — 처음에 1초 뒤 친 질문이 그 창에 먹혀 사라졌다 · 2.5초 뒤 Enter 를 치니 바뀌었다 (실행 파일: 캐시가 따뜻할 수 있고 · 마지막 응답의 계열과 다르면 확인) · 같은 계열로 돌아갈 때는 창이 없었다. effort 는 모델을 바꿔도 그대로였다
- **`/model` · `/effort`는 기본값에도 저장한다**: 결과 줄 `Set model to \`Haiku 5.5\` and saved as your default for new sessions` · `Set effort level to medium (saved as your default for new sessions): …` — `~/.claude/settings.json`의 `model` · 모델별 `effortLevel`이 바뀌었다 (시험 뒤 되돌렸다). `--model` 로 띄운 세션에서도 저장했다
- **결과 줄의 형식이 바뀌었다**: `/model` · `/effort` 결과가 `system` · `local_command` 줄이 아니라 `user` 줄의 `<local-command-stdout>…</local-command-stdout>`로 적힌다 (`/context`는 아직 `system` 줄). 전처럼 `system` 줄만 읽으면 탭에서 친 것을 못 본다 → 둘 다 읽는다 (`claude/transcript-lines.js`)
- **Ultracode**: `/effort ultracode` → `Ultracode on (this session only): … Effort stays medium.` · `/effort ultracode off` → `Ultracode off. Effort stays high.` — `--settings {"ultracode":true}`로 띄운 세션도 꺼진다 · 기본값 파일은 그대로
- **설정 파일은 바로 다시 읽는다**: 세션 폴더의 `.claude/settings.local.json`에 `{"autoCompactEnabled": false}`를 쓰고 `/context`를 치니 `Autocompact buffer`가 `Compact buffer: 3k`로 바뀌었다 (창 400k → 1m) · `{"env": {"CLAUDE_CODE_AUTO_COMPACT_WINDOW": "250000"}}` → `Auto-compact window: 250k tokens` · 설정 키 `{"autoCompactWindow": 200000}`은 `1m tokens`로 보여 쓰지 않는다
  - 쉴 때 압축 기준(`CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS`)은 압축할 때 환경 변수를 읽는다 (실행 파일) — 같은 `env`로 넣는다. 쉴 때 압축 끔(`idleCompaction`)은 자동 압축 끔과 같은 설정 읽기 함수다. 둘은 54분을 기다려야 해서 직접 보지는 못했다
  - 실행 옵션(`--settings` · `--autocompact`)은 이 파일보다 앞선다 → 띄울 때도 이 파일로만 준다
- `.claude/settings.local.json`을 git 이 무시하는지는 저장소마다 다르다: 관리 폴더 둘은 무시 · 이 저장소는 안 해서 `.gitignore`에 넣었다. 데몬은 기본값과 다른 설정이 있을 때만 이 파일을 만든다

### 10.70 백그라운드로 넘어간 세션 — `/bg` · `←` · 새 sessionId · `continued-in` (2026-12-05 · Claude Code 2.1.337 · 사용자 신고 12-04 · SPEC 10.5)
신고: 「백그라운드 세션을 실수로 띄웠더니 전원 버튼도 사라지고 제어가 불가능 · 그 뒤 켜면 `claude --continue` 가 아니라 새 세션으로 시작」. 스크래치 폴더에 claude 하나를 띄우고(별도 WT 창 · Haiku · 짧은 질문) 콘솔 입력으로 눌러 봤다. 세션 목록 · Claude Code 의 작업 명부 · 기록의 줄 종류만 봤다.
- **보내는 길 둘**: 입력창에 `/bg`(`/background` · 「Send this session to the background and free the terminal」) · 빈 입력창에서 `←` (세션 목록 화면으로 간다 — 「Your session moved to the background · enter opens it · esc returns to it · ctrl+c twice exits and it keeps running」). `←` 는 실수로 누르기 쉽다
- **대화가 갈라진다**: 새 sessionId 의 세션이 Claude Code 의 작업자 프로세스 아래에 뜬다 (명부 `~/.claude/daemon/roster.json` — `mode: resume` · `fork: true` · 띄울 때의 옵션을 그대로 받는다). 세션 목록의 그 항목은 `kind: "bg"` · `entrypoint: "cli"` · 같은 `cwd` · `jobId`(= sessionId 앞 8자리 · `claude stop` 이 받는 번호). 원래 기록 끝에는 `{"type":"continued-in","continuedInSessionId":…}` 줄이 남는다
  - `/bg`: 탭의 claude 는 끝난다 (탭은 평소 프롬프트)
  - `←`: 탭의 claude 는 살아서 목록 화면이 된다 — 세션 목록의 그 항목은 원래 sessionId 그대로에 `parkedJobId`(맡겨 둔 작업)가 붙는다. Enter · Esc 로 그 세션을 열어 계속 쓰면 탭은 전과 똑같아 보이지만 일은 넘어간 세션이 한다
  - 미리 띄워 둔 빈 세션도 같은 폴더에 뜬다 (`kind: bg` · `spare: true` · 몇 분 산다 · 넘어간 세션보다 늦게 뜬다)
- **데몬이 본 것 (고치기 전)**: 그 폴더의 `entrypoint: cli` 세션 가운데 가장 늦게 뜬 것을 그 슬롯의 세션으로 잡았다 → 빈 세션이나 넘어간 세션 → 래퍼의 자식이 아니라 「기존 탭」 → 전원 스위치를 숨기고 재시작 · 끄기를 거절 (`legacy`). 넘어간 세션이 살아 있는 동안 내내 그랬다
- **넘어간 쪽의 기록**: 일을 하기 전에는 기록 파일이 없거나 이름표 줄 둘(`ai-title` · `agent-name` · 210바이트)뿐이다. 한 번이라도 일하면 대화 전체가 든 제 기록 파일이 생긴다 (405KB)
- **무엇이 이어지나**: `claude --resume <원래 ID>` → 갈라지기 전의 대화 (넘어간 뒤에 한 일이 없다) · `claude --continue` → 넘어간 쪽 (가장 최근 대화). 데몬은 아는 ID 로 `--resume` 해서 옛 대화가 떴다 = 신고의 「새 세션」
- `claude --resume <넘어간 ID>`: 그 세션이 백그라운드에 살아 있으면 바로 끝난다 (코드 1 · 0.8초) · `claude stop <번호>` 로 멈춘 뒤(0.6초 · 「stopped …」 · 대화는 남는다)에는 탭에서 전체 대화로 이어진다 (`kind: interactive` · 그 sessionId). 없는 번호는 코드 1
- `claude agents --json [--all]` 로 목록을 읽을 수 있다 (`id` · `kind: background` · `state` — blocked · done · stopped). `claude rm <번호>` 는 목록에서만 지운다 (대화는 남는다)
- 개발 데몬 + 실제 탭으로 확인 (샌드박스 슬롯 · Sonnet): `←` → 1초 안에 태그 `백그라운드` · 전원 스위치 그대로 · 넘어간 세션의 작업 중 → 대기 · 문맥이 보인다 → `재시작` 5초 뒤 같은 대화가 탭에서 보통 세션으로 · `/bg` → `백그라운드`(탭 없이) → `끄기` → `켜기` 로 같은 대화. 미리 띄워 둔 빈 세션은 내내 무시했다
- 찾다가 하나 더: 프로세스 조회(`win/proc.js` `queryProcesses`)가 **마지막 pid 가 없는 프로세스면 조회 전체가 실패**했다 — PowerShell 이 마지막 `Get-Process` 의 실패를 끝 코드 1 로 돌려준다 (`[있는 pid, 없는 pid]` → 실패 · `[없는 pid, 있는 pid]` → 됨). 생존 확인은 있는 pid 만 넘겨 거의 안 걸렸지만 끄기 전 확인의 「프로세스 없음」이 「프로세스 확인 실패」로 나왔다 → 스크립트 끝에 `exit 0`

### 10.71 탭에서 친 명령이 화면에 보이기까지 — 점검 주기 + 읽기 주기 (2026-12-05 · 사용자 요청 12-04 · SPEC 14.5)
요청: 「세션에서 자체로 입력한 명령(model, effort 등)도 대시보드에 실시간 반영」 · 「자동 새로고침 주기를 더 짧게 · 설정할 수 있게」.
- 고치기 전: 탭에서 `/model` · `/effort` 를 치면 기록에는 바로 적히지만 세션 목록 파일은 안 바뀐다 (상태가 그대로) → 데몬은 다음 점검(`tickSec` 5초)에 읽고 · 화면은 그 값을 5초마다 읽었다 = **10초까지**
- 운영 데몬의 점검 한 번(세션 8개): 보통 **1ms** · 프로세스 조회(PowerShell)가 낀 점검만 0.84초 (생존 확인은 pid 마다 1분 기억) — 화면이 읽을 때마다 점검해도 부담이 없다
- 고친 뒤 (개발 데몬 + 실제 탭 · Sonnet · 점검 주기 5초 그대로): 탭에 `/effort high` → 1초마다 읽으니 Enter 뒤 **1.0초**에 보였다 (첫 읽기) · `/effort ultracode` · `/effort ultracode off` → 2초마다 읽으니 2.0초 (그 읽기의 값은 2 ~ 4ms 전 점검). 로그 `탭에서 effort · high` · `탭에서 Ultracode · 켬` · `끔`
- `/effort ultracode` 의 결과 줄은 `Ultracode on (this session only): …` · `Ultracode off. Effort stays …` (user 줄 · 10.69) — 전에는 읽지 않아 탭에서 켜고 끈 것이 화면에 없었다 (모델 줄의 `Ultracode` 는 띄울 때 넘긴 것만)
- 화면 시험의 구멍 하나: 세그먼트(고르기 단추 묶음)마다 고른 것이 하나인지 보는 시험이 단추 안의 `<span>` 에서 끊겨 첫 단추만 봤다 (기본값이 첫 단추일 때만 통과) → 마지막 단추까지 본다
- 다른 쪽에서 올린 「넣은 명령의 결과 확인」(SPEC v0.74 · `engine/live-ack.js` — 실제 탭에서는 돌려 보지 못했다고 적혀 있었다)과 합친 뒤 실제 탭으로 확인 (개발 데몬 · Sonnet): 대시보드에서 effort 변경(쉴 때) → 3.4초 뒤 `적용 · Sonnet · high` (결과 줄을 본 뒤) · 모델 Sonnet → Opus → 9초 뒤 `적용 · Opus · high` (`/model` · 확인 Enter · `/effort` · 결과 줄 둘) — `적용 확인 안 됨`은 없었다. 넣은 Ultracode 도 넣은 값으로 남겨 탭에서 켜고 끈 것과 가른다 (`liveTyped.ultra`)

### 10.72 데몬이 시키지 않은 압축은 끝날 때까지 흔적이 없다 → Claude Code 훅 (2026-12-06 · Claude Code 2.1.337 · 사용자 신고 「직접 친 compact 가 작업 중으로 뜬다」 · SPEC 8.4)
- 본 것 (운영 세션 하나 · 사용자가 폰에서 `/compact` · 문맥 90만 · 124초): 압축하는 동안
  - 세션 목록(`~/.claude/sessions/<pid>.json`)은 `status: busy` 뿐이다 — 압축을 가리키는 칸이 없다 (`waitingFor` · `detail` 없음 · 파일도 그동안 다시 쓰이지 않는다)
  - 기록에는 시작할 때 `queue-operation`(enqueue · dequeue) 둘과 머리 줄들만 붙는다 (명령 이름 없음 · 탭에서 바로 친 지난 압축들에는 그것도 없다). `/compact` 명령 줄(시각은 시작한 때) · `compact_boundary` · 요약은 **끝날 때 한꺼번에** 적힌다
  - 입력 기록(`~/.claude/history.jsonl`)에는 폰(Remote Control)에서 넣은 것이 안 남는다 (그날 마지막 줄이 3시간 전) → 쓸 수 없다
  - → 기록 · 세션 목록만으로는 「작업 중인데 새 줄이 없다」는 것밖에 모른다 (긴 `!` 명령과 구분이 안 된다) — 추정으로 `압축 중`을 띄우지 않기로 했다
- Claude Code 훅 (실행 파일의 설명 · 스키마 + 샌드박스 세션에서 실제로):
  - 사건 `PreCompact` · `PostCompact` (matcher `manual` · `auto`). PreCompact 입력 = `session_id` · `transcript_path` · `cwd` · `hook_event_name` · `trigger` · `custom_instructions` (+ `scratchpad_dir` · `prompt_id`). PostCompact 에는 `compact_summary`(대화 요약)가 더 온다 → 쓰지 않는다
  - PreCompact 의 끝 코드: 0 = **찍은 글이 압축 지시문에 붙는다** (`{"suppressOutput":true}` 를 찍었더니 그 글자가 그대로 붙었다) · 2 = **압축을 막는다** · 그 밖 = stderr 만 보이고 압축은 한다 → 훅 프로그램은 아무것도 찍지 않고 늘 0
  - **떠 있는 세션에도 바로 먹는다**: 세션이 뜬 뒤에 `<폴더>/.claude/settings.local.json` 에 훅을 넣고 `/compact` → 불렸다 (묻는 창 없음). 세션이 `busy` 가 된 지 10 ~ 40ms 뒤 (실행 형식 10ms · 셸 형식 40ms)
  - 실행 형식: `{"type":"command","command":"<node.exe>","args":[…]}` 는 셸 없이 바로 띄운다 (경로의 빈칸 그대로 · 2.1.335 · 2.1.336 · 2.1.337 실행 파일에 있다). `args` 가 없으면 셸로 (bash · Git Bash 가 없는 Windows 는 PowerShell). `async: true` 도 된다
  - 화면: 압축 결과 아래에 `PreCompact [command hook] completed successfully` 한 줄이 붙는다 (훅마다 · `async` 여도 · 찍은 글이 있으면 `…successfully: <글>`) — 없애는 설정을 못 찾았다
  - 압축할 것이 없을 때(「Not enough messages to compact.」)도 PreCompact 는 불린다 (그 뒤 30ms 안에 쉰다 · 화면에 훅 줄은 안 붙는다) · 방금 압축한 세션도 요약만으로 또 압축될 때가 있다
  - 훅 종류에는 `http` 도 있다 (주소로 입력을 그대로 보낸다) — 토큰을 설정 파일에 적어야 해서 쓰지 않았다
- 고침: 관리 폴더의 설정에 PreCompact 훅 하나 → `bin/hook.js` → `POST /internal/hook` → 그 슬롯 `압축 중` (SPEC 8.4 · `engine/hooks.js` · `claude/local-settings.js` ensureHook)
  - 연습 데몬 + 실제 세션: `/compact` → 세션이 `busy` 로 읽힌 그 점검에 `compacting` · 끝나면(7초) 거둠 · 로그 `압축 · 47k → 11k` · 할 것 없는 압축은 0.15초 만에 거둠 (그 뒤 「작업 중일 때만 보인다」로 고쳐 아예 안 보인다)
  - 운영 세션 (12-06 14:31 · 반영 28분 뒤 사용자가 떠 있던 관리 세션 하나를 손으로 압축): 화면에 `압축 중` (사용자 확인 — 「아주 잘 된다」) · 로그 `압축 · 385k → 24k` · 끝난 뒤 표시가 남지 않음 · 탭에는 훅 줄 하나 — 다시 띄우지 않은 세션에서 된 것
  - 이 PC 의 관리 폴더 8개는 모두 그 설정 파일을 git 이 무시한다 (Claude Code 가 전역 무시 목록 `~/.config/git/ignore` 에 `**/.claude/settings.local.json` 을 넣어 둔다 · 하나는 저장소가 아님)
  - 못 본 것: 자동 압축(`trigger: auto`)에서 실제로 불리는 모습 (스키마에는 있다) · Esc 취소 (콘솔에 넣은 Esc 로는 압축이 안 멈췄다 — 끝 규칙은 시험으로만)

### 10.73 실폰 점검 — 글자 115% 에서 잘리는 것 · 길게 누를 때 진동 두 번 (2026-12-07 · 폰 384 × 글자 115% · 다크 · WebView 158 · 앱 v1.2.6 · SPEC 12.8 · 14.14)
- 사용자 요청 「실폰에서 이상한 점 없는지 전수조사」 — 무선 디버깅으로 화면을 찍고 누르며 봤다 (세션 · 상세 시트 · `전체` 메뉴 · 길게 눌러 고르기 · 폴더 · 새 폴더(키보드) · 자원 · 로그 · 설정 여섯 · 라이트 테마 · 당겨서 새로 읽기 · 다시 열기 · 시험 알림 · 세션 설정 · 전체 설정 · 확인 창). 되돌릴 수 없는 것은 누르지 않았다 (확인 창은 취소 · 테마는 다크로 되돌림)
- 찾은 것:
  - 폴더 줄: 긴 이름(22자)이 뒤의 `관리 중` 태그까지 `…` 로 덮었다 (이름과 태그가 한 칸에서 줄어서) → 이름만 줄이고 태그는 남긴다 · 폰은 이름 가운데를 줄인다 (세션 줄과 같은 `…` + 끝 세 글자)
  - 편집 창(세션 설정 · 전체 설정 · 새 폴더 · 폴더 추가)의 칸 이름: 원본의 60px 칸에 `자동 압축` · `쉴 때 압축` · `폴더 이름` 이 두 줄로 꺾이고 `Ultracode` 는 `Ultraco / de` 로 갈렸다 → 칸 폭을 글자 기준(5.2em)으로 · 한 줄
  - 길게 누를 때 진동: 폰 진동 기록(`dumpsys vibrator_manager`)에 한 번 누를 때마다 이 앱의 `performHapticFeedback(LONG_PRESS)` 가 0.14초 간격으로 둘 — 하나는 화면이 0.45초에 부른 앱 알림(`csmApp.haptic`) · 하나는 WebView 가 길게 누르기 시간(이 폰 0.5초)에 스스로. WebView 것은 누름 메뉴를 막든(`preventDefault`) 안 막든 났다 → 화면은 앱에 알리지 않는다 (고친 뒤 한 번). 사용자 폰은 터치 진동이 꺼져 있어(`haptic_feedback_enabled 0`) 둘 다 `ignored_for_settings` 였다 — 켜면 두 번 울렸을 것
  - 작은 것: 하위 폴더가 없는 줄은 `›` 자리가 없어 `추가` 단추가 다른 줄보다 오른쪽에 섰다 · 상세 시트의 `열기` 아래가 위보다 좁았다
- 괜찮았던 것: 위 띠 (날짜 · 상태 · `+ 추가`) · 길게 눌러 고르기 · 뒤로 키(시트 · 고르기 · 폴더 화면 순으로 닫힘) · 키보드가 뜨면 창이 그 위로 줄어듦 · 당겨서 새로 읽기 · 다시 열 때 빈 화면 없음 · 시험 알림이 오고 누르면 앱 · 라이트 · 다크
- 같이 (PC 화면 배율 · SPEC 14.3): 이 화면의 CSP(`style-src 'self'`)는 `<style>` 요소를 막는다 (빈 것도 콘솔에 막았다고 남는다) → 원본 `ui-zoom.js` 처럼 `<style>` 에 배율을 쓰지 않고 요소의 style(CSSOM)로 건다. 화면 점검 도구의 잘림 검사는 보이는 글자 폭(배율이 곱해짐)을 배율 전 칸 폭과 비교해 배율에서 모두 잘렸다고 했다 → `currentCSSZoom` 으로 나눔

### 10.74 로그의 `재시작기 오류` · `git 상태 못 읽음` (2026-12-12 · Claude Code 2.1.346 · 사용자 질문 · SPEC 8 · 14.11)
- `재시작기 오류 · Cannot read properties of undefined (reading 'sessionId')` (12-12 16:54 · Claude Code 업데이트로 세션 4개를 한꺼번에 다시 띄울 때 · 한 번): 순서가 엇갈린 것
  - 재시작기는 의도(`restartIntent`)를 적고 → claude 를 끄고 → 「2분 안에 다시 뜨는지」 확인을 걸면서 그 의도의 sessionId 를 다시 읽었다. 끄기(taskkill)가 돌아오기 전에 그 탭의 래퍼가 먼저 의도를 받아 가면(받으면 지운다) 읽을 것이 없어 던졌다
  - 네 세션 모두 제대로 다시 떴다 (로그 `재시작` 4줄 · 모두 같은 초). 빠진 것은 던진 세션 하나의 다시 뜨기 확인뿐 — 그때 안 떴다면 `다시 시도` 없이 지나갔을 것이다
  - 고침: sessionId 를 끄기 전에 따로 들고 있는다. 탭 다시 만들기 · 기존 탭 교체 · 끄기 · 탭 깨우기에는 같은 모양이 없다
- `git 상태 못 읽음 · Command failed: git -C …` (한 달에 두 번 · 12-02 22:49 · 12-10 23:17): 8초 안에 답이 없어 버린 것. 두 번 다 Windows 업데이트를 받거나 설치하던 때다 (시스템 기록 · 12-10 은 보안 업데이트 + 악성 소프트웨어 제거 도구 · 시각이 겹치는 것으로 본 추정) — 평소에는 40ms 쯤
  - `execFile` 은 시간이 넘으면 `code` 없이 `killed: true` 만 준다 → 글이 명령줄 앞부분으로 남아 까닭을 알 수 없었다
  - 고침: 1분 뒤면 다시 읽히는 것이라 세 바퀴 이어질 때만 알린다 · 까닭은 `응답 없음 8초` · 오류 이름 · 끝 코드로 (명령줄은 적지 않는다)

### 10.75 전체 압축이 손으로 띄운 세션을 강제로 껐다 · 다시 띄우기가 막혔다 (2026-12-18 · 회사 PC 의 사고 기록 · 집 PC 샌드박스 · SPEC 8.1 · 8.3 · 10.3 · 14.7)
- 회사 PC 에서 있던 일 (그 PC 의 관리 세션이 조사해 사용자가 전해 줌 · 세션 11개): `전체 압축` → 데몬이 띄운 세션 5개는 탭에 `/compact` 를 넣었다 (입력 성공) · 탭에서 손으로 다시 띄운 세션 6개는 **강제로 꺼졌다** → 30초 뒤 6개 모두 `탭 깨우기 안 됨 · attach` (그 PC 에서 처음) · `전체 켜기` 도 그 6개는 못 깨움 · 데몬이 띄운 5개는 30초 안에 claude 와 띄우는 프로그램이 같이 사라졌다 (`claude-exit` 보고 없음) · 트레이의 `데몬 재시작` 은 끄기만 되고 시작이 세 번 실패 (`Start-ScheduledTask` · 「지정된 파일을 찾을 수 없습니다」 · 작업 스케줄러 기록에는 요청조차 없음) · 재부팅으로 돌아옴
- 확인한 원인
  - **압축이 재시작으로 갔다**: 명령 넣기(8.3)는 `launchedSpec.live` 가 있는 세션만이었다. 손으로 띄운 세션은 받아들일 때 띄운 사양을 지금 목표로 채워 넣는데(`computeSpec` — `live` 없음) → 압축도 「재시작 + 첫 입력 `/compact`」 길로 가서 claude 를 `taskkill /T /F` 했다. 그런데 재시작 전 압축(8.3 · `compactFirst`)은 이미 손으로 띄운 세션에도 `/compact` 를 치고 있었다 — `/compact` 는 어느 세션에도 먹는데 압축만 막혀 있었다
  - **끈 뒤 터미널 모드가 남는다**: 래퍼가 띄운 claude 는 래퍼가 끝날 때 마우스 추적 · 포커스 알림 · 키보드 확장 · 입력 모드를 되돌린다 (`bin/tab.js` resetTerminal). 손으로 띄운 claude 는 정리해 줄 프로그램이 없다 → 마우스를 움직일 때마다 보고 글이 셸 프롬프트에 쳐지고, 깨우는 키(F24)는 프롬프트가 비어 있을 때만 먹으니 막힌다
    - 실측 (집 · `conhost --headless` 아래 프로그램이 `ESC[?1003h` · `?1006h` · `?2004h` 를 켜 둔 콘솔): 데몬이 그 콘솔에 붙어 되돌리기 글을 쓰면 `ESC[?1000l` … `ESC[?2004l` · `ESC[<u` · `ESC[>4;0m` 이 터미널 쪽 흐름까지 간다. `ESC[?1004l`(포커스)은 안 나간다 — conhost 가 포커스 보고를 스스로 켜 두고 입력 사건으로 바꾸므로 프롬프트에 쳐질 것이 아니다
  - **콘솔 입력 실패의 까닭이 안 남았다**: `attach` 한 낱말뿐 (오류 코드 없음). 트레이 시작 실패도 오류 코드 없이 한 번 길뿐
- 고침 (SPEC v0.83)
  - 압축은 관리 탭에 떠 있는 세션이면 어느 세션이든 탭에 `/compact` (모델 · effort 등은 그대로 `launchedSpec.live` 세션만 — 띄운 사양을 몰라서)
  - 손으로 띄운 claude 를 끈 직후(재시작 · 끄기 · 빼기 · 탭 다시 만들기) 그 탭의 셸을 다시 확인하고 콘솔에 붙어 되돌리기 글 + 입력 모드 보통으로 (`win/console-input.js` resetConsole · 글은 래퍼와 같은 `src/lib/term.js`) · 안 되면 `탭 정리 안 됨 · <까닭>`
  - F24 처리: 입력이 마우스 · 포커스 보고 조각뿐이면(`[<35;10;5M` · `[I` · `[O`) 지우고 띄운다 (고친 뒤 연 탭부터)
  - 콘솔 입력 · 되돌리기 실패에 Windows 오류 코드 (`attach 6` = 그 프로세스에 콘솔이 없다 · `attach 87` = 프로세스 없음 · 이 PC 에서 일부러 내 봤다) · `taskkill` 이 끈 것을 데몬 로그에 한 줄 (`taskkill 38184 · 2개 · 45336←38184 38184←31464`) · 트레이 시작은 오류 코드(HResult)를 남기고 `schtasks /run` 으로 한 번 더
- 집 PC 에서 본 것
  - **데몬이 띄운 세션에 `/compact` 를 쳐 넣어도 꺼지지 않는다**: 운영 기록 12-17 05:54 `전체 압축` — 세션 5개 모두 탭에 넣었고 모두 압축이 끝났다 (`168k → 21k` · `287k → 14k` …) · 꺼진 세션 없음
  - 샌드박스 (개발 데몬 · 창 `csm-dev` · Sonnet · 고친 코드): 데몬이 띄운 세션 하나 + 손으로 띄운 세션 하나 (`claude --continue …`) → `전체 압축` → 손으로 띄운 쪽에도 `/compact` 가 들어가 `59k → 13k` · 같은 pid · 끄지 않음. 이어서 손으로 띄운 쪽을 `재시작`(지금) 하는 동시에 다른 쪽에 압축을 넣음 → 끄기 → 탭 정리(경고 없음) → F24 → 3초 뒤 다시 뜸 · 다른 쪽 claude 와 띄우는 프로그램은 그대로 살아 있음
  - `Start-ScheduledTask` 를 없는 작업 이름으로 부르면 바로 그 글 「지정된 파일을 찾을 수 없습니다」(HResult 0x80131500)가 나온다 — 그 순간 트레이가 작업을 못 찾았을 수 있다 (추정 · 회사 PC 에서 재현 안 됨)
  - `taskkill /T` 가 부모 pid 가 재사용된 고아까지 끄는지 보려 했으나, 끈 프로세스의 pid 를 90초 동안 2만 5천 번 띄워도 다시 받지 못했다 — 몇 시간 안의 pid 재사용으로 남의 탭이 휩쓸렸을 가능성은 낮다고 본다
- 못 가린 것: 데몬이 띄운 5개가 같이 죽은 까닭 (집에서는 같은 순서로 재현 안 됨 · 이제는 압축이 아무것도 끄지 않아 그 순간 같은 겹침이 없다) · `attach` 실패의 까닭 (이제 코드가 남는다 — `attach 6` 이면 그 탭의 콘솔이 이미 없는 것) · 트레이 시작 실패의 까닭 (이제 오류 코드와 `schtasks` 결과가 `data/tray.log` 에 남는다)

### 10.76 앱이 폰 배터리 3위 — 4분마다 깨우고 답마다 5초 (2026-12-19 · 앱 v1.2.7 · 폰 배터리 기록 · SPEC 14.14)
- 잰 것 (12-19 0 ~ 3시 · 화면 꺼짐 · Tailscale 켜짐 · 이 PC 의 다른 세션이 폰의 배터리 기록으로): 앱 15.4mAh 로 3위 (시스템 다음 · 같은 길을 쓰는 다른 앱과 비슷). CPU 는 0.3초뿐이고 깨어 있던 시간이 3분 19초 = 걸어 둔 요청(240초)이 끝날 때마다 깨서 다음 요청을 걸고, 답을 받은 뒤 잠금(`wake.acquire(5_000)`)을 5초 꼬박 들고 있었다 (43번 × 5초)
- 고침 (v1.2.8): 걸어 두는 시간 240 → 600초 (데몬 상한 280 → 600) · 다음 요청이 붙으면(`connect()` · TLS 까지) 잠금 시한을 1초로 바꾼다 (참조를 세지 않는 잠금이라 `acquire(ms)` 가 시한을 바꾼다 · GET 의 요청 머리는 `getResponseCode()` 에서 바로 나간다). 5초는 다음 요청이 붙을 때까지의 상한으로 남김
  - 셈: 3시간에 깨우는 것 45 → 18번 · 깨어 있는 시간 약 225 → 25초
  - 600초를 걸어 둬도 tailscale serve 를 지나 끊기지 않는다 (12-19 09:11 ~ 09:21 · 같은 길을 쓰는 다른 앱으로 실폰에서 · 폰의 `/proc/net/tcp` 를 30초마다: 요청 연결이 600초 내내 살아 있었고 600초 뒤 다음 연결 · 그사이 다시 붙음 · 알람 없음). 이 앱의 실제 배터리 값은 v1.2.8 을 깐 뒤에 다시 본다
  - 길어진 만큼 늦어지는 것: 자는 사이 소리 없이 죽은 연결을 알람이 끊는 데 285 → 645초. 알림은 잃지 않는다 — 걸어 둔 요청이 죽었으면 데몬이 앱에 넣은 알림이 15초 안에 ack 가 없어 예비 길(웹 푸시)로 간다 · 데몬을 다시 띄우는 것처럼 PC 쪽이 끊으면 폰에 오류 답이 가서 바로 다시 붙는다 (전과 같음)
- 같은 날 03:47 폰의 Tailscale 이 Play 스토어 업데이트로 꺼진 채 남았다 (그동안 앱은 `Tailscale 꺼짐` · 알림은 예비 길)

### 10.77 전체 리뷰에서 잰 것 (2026-12-22 · Claude Code 2.1.354 · PowerShell 7.6.10 · 집 PC · SPEC v0.85)
- **요청 줄 `api-request`** (멈춘 세션 · SPEC 14.10): 모델에 요청을 보내는 순간 기록에 적힌다 — 이 세션의 기록을 0.15초마다 보니 도구 결과와 같은 때 적혔고(줄의 시각 +0.4초), 응답 줄은 그 뒤 40초 넘게 없었다. 도구 호출 응답 뒤에는 그 도구들의 결과가 다 모인 다음에만 온다 (세션 넷의 기록 끝 24MB · 도구 응답 898번 가운데 결과보다 먼저 온 것 0)
  - 2.1.351 부터 도구가 시작되면 줄 `call-started`(도구 이름 · 번호)가 하나 더 붙는다 — 응답 줄보다 5초 넘게 늦은 것이 237번 중 220번. 「응답 뒤 5초 안에 파일이 그대로면 도구」로 가르던 것이 이것 때문에 틀렸다
- **PreCompact 훅은 미리 만드는 요약에도 불린다** (추정 · 실행 파일의 문구 `Precomputed compact blocked by PreCompact hook …`): 문맥이 기준에 가까워지면 일하는 뒤에서 요약을 만들어 두었다가 기준에 닿을 때 바꿔 끼운다 — 자동 압축 줄 10개가 모두 `precomputed: true` 이고 10 ~ 42ms 만에 끝났다. 실제로 불리는 순간은 못 봤다
- **터미널 모드 되돌리기 글의 차례** (`conhost --headless`): `ESC[r`(스크롤 영역 풀기)은 커서를 맨 위로 보낸다 · `ESC[?1049l`은 적어 둔 자리로 되돌리는데 적은 적이 없으면 역시 맨 위다 → claude 가 끝날 때마다 프롬프트가 0행에 찍혀 앞의 글을 덮었다. `ESC 7` → `ESC[r` → `ESC[?1049l` 이면 보통 화면 · 대체 화면 모두 제자리
- **강제로 끝난 claude 뒤의 콘솔 입력 모드** (정상: 명령이 도는 동안 `0x1f7` · 프롬프트 `0x1e4`)
  - claude 가 남긴 `0x208`(VT 입력)을 PSReadLine 이 프롬프트를 띄우며 「원래 값」으로 적어 두고, 다음 명령을 돌릴 때마다 되살린다 → 프롬프트가 뜬 뒤에 데몬이 되돌려도(`0x7`) 다음 명령부터 다시 `0x208` — 도는 `ping`에 Ctrl+C 가 안 먹었다. 프롬프트로 돌아가기 전에 되돌리면 `0x7`이 남고 먹는다
  - node 로는 못 되돌린다: `setRawMode(true)` → `(false)` 를 해도 끝날 때 뜰 때의 모드를 되살린다 (`process.reallyExit` 도 같다). `bin/tab.js`가 claude 를 띄운 탭이 괜찮은 것은 뜰 때 정상이었기 때문이다
- **PowerShell 함수가 인자를 바꾼다** (`function claude { & $exe @args }`): `--` 가 사라지고 · `user,project` 가 둘로 · `-d:foo` 가 갈라진다. `$MyInvocation.Statement`에 친 글이 있다 (7.6.10 · 리다이렉션은 들고 파이프 앞뒤는 빠진다 · `& claude …`면 `&`부터)
- `Start-ScheduledTask` 의 진짜 오류 코드는 `FullyQualifiedErrorId`에 있다 (`HRESULT 0x80070002,…`) — `Exception.HResult` 는 늘 `0x80131500` 이다 (10.75 의 HResult 는 뜻이 없는 값이었다). `schtasks … 2>&1` 은 5.1 에서 `ErrorActionPreference = Stop` 이면 오류 글 첫 줄에 던져 끝 코드를 볼 수 없다
- **Fable 한도가 오류 줄 대신 선택 창으로 올 수 있다** (추정 · 실행 파일의 문구 `You've reached your Fable limit for this week. Switch models?` · `Fable limit reached … continuing on`): 이 PC 의 마지막 실제 한도(12-04 · 2.1.336)는 오류 줄이었다. 창으로 오면 `답 대기 · 선택 창`만 보이고 자동 전환이 안 된다 — 다음 한도 때 본다

### 10.78 신뢰한 폴더 아래여도 git 저장소가 되면 폴더 신뢰를 따로 묻는다 (2026-12-24 · Claude Code 2.1.358 · 집 PC · SPEC v0.88)
- 증상: `전체 재시작` 뒤 세션 하나만 안 떴다. 데몬 기록은 `다시 시도 · 응답 없음 2분` → `확인 필요 · 다시 뜨지 않음` — 까닭을 알 수 없었고 `켜기`도 소용없었다
- 실제: claude 는 떠 있었고 탭에 `Trust this folder?` 창이 답을 기다렸다 (기본 선택은 `No, exit`). 세션 목록 파일은 답한 뒤에야 생긴다
- 까닭: 그 폴더는 처음 띄울 때 저장소가 아니어서 `.workspace`의 신뢰를 물려받았다(10.3). 그 뒤 `git init` 했고, 다시 뜰 때 물었다
- 확인: 샌드박스에 새 폴더 둘 — 그냥 폴더는 안 묻고 `git init` 한 폴더는 묻는다 (같은 버전 · 같은 때). 관리 폴더 가운데 자기 신뢰 값이 `false` 인데 잘 뜬 것은 저장소가 아니었다. `.git` 이 파일인 워크트리는 안 봤다
- 그 창은 화살표와 Enter 만 받는다 (`j` · 숫자 · Tab · `y` 는 안 먹었다)
- 같이 나온 버그 둘: 답해서 살아나도 `확인 필요`가 안 풀린다 (표시를 푸는 자리가 새 claude 를 띄울 때뿐) · 다시 시도가 남긴 재시작 의도가 그대로라, 그 창에서 `No` 를 고르니 바로 또 떴다

### 10.79 다시 로그인해도 만료 알림이 남는다 (2026-12-25 · Claude Code 2.1.358 · 집 PC · SPEC v0.89)
- 증상: 다시 로그인했는데 이상 구역에 `로그인 · 2일 13시간 남음`이 그대로
- 까닭: 데몬이 로그인 상태를 한 시간마다 묻는다. 14:10:58 에 묻고 14:12:06 에 로그인 파일이 바뀌어, 새 시각을 15:10 에야 볼 참이었다. `claude auth status`는 새 시각을 바로 답했다
- 고침: `~/.claude/.credentials.json`의 고친 시각 · 크기를 점검마다 보고, 바뀌었으면 다시 묻는다 (쓰는 중일 수 있어 두 번 이어 같을 때). 접근 토큰이 갱신될 때(여덟 시간쯤)도 바뀌어 한 번 더 묻지만 1초 안팎이다

### 10.80 다른 PC 에서 온 리뷰 다섯 (2026-12-28 · SPEC v0.90 · 첫째는 v0.91 에서 다시 고침)
- **`세션 겹침`이 세션 하나인데 뜬다**: `~/.claude/sessions`에 남은 지난 파일의 pid 를 다른 프로세스가 쓰고 있었다. 그 프로세스가 **다른 슬롯의 관리 탭 셸**이면 한 점검이 둘(목록 파일 · 셸)을 같이 묻는데, 답을 pid 로만 묶어서 뒤에 온 셸의 답(살아 있음 · 확인됨)이 지난 세션의 「아님」을 덮었다 → 답을 pid + 시작 시각으로 묶는다 (`registry.js` `liveKey` · SPEC v0.91)
  - 같은 까닭으로 틀리던 것 둘: 지난 파일만 있고 claude 가 꺼진 슬롯이 「떠 있음」 (끄기는 시작 시각 · 이름을 다시 봐서 셸을 끄지 않는다) · 다른 슬롯에 남은 옛 셸 pid 가 산 탭의 셸 pid 와 같으면 산 탭까지 닫힌 것으로 보고 지움 (이것은 시험으로만 봤다)
  - 처음 고친 것(v0.90)은 원인을 잘못 짚었다: 조회에 실패한 점검에서 지난 세션이 `verified: false`로 살아나는 것만 막았다. 그래서 고친 뒤에도 떴고, 전에는 점검 한 번 걸러 덮이던 것이 매번 덮였다. 그때 넣은 둘(확인한 것만 셈 · 한 번 아니라고 본 것은 다시 안 물음)은 그대로 둔다
  - 다른 PC 에서 두 번째 리뷰로 찾았다. 집 PC 에는 지난 목록 파일이 없어 가짜 조회로 재현했다 (고치기 전: 겹침 · 꺼진 슬롯이 떠 있음 · 산 셸 지워짐 → 고친 뒤 셋 다 없음)
- **`열리자마자 종료 의도를 받으면 그대로 닫힌다`가 60초를 넘긴다**: 느린 것이 아니라 버그였다. 데몬은 탭의 물음(`/internal/launch`)에 답하기 전에 PowerShell 을 차례로 두 번 부르고, 탭은 8초에 포기한다. 넘기면 데몬은 뒤늦게 종료 의도를 써 버리고 답은 받을 쪽이 없다 → 탭은 영영 안 닫힌다
  - 재현 (집 PC · 프로세스 조회를 일부러 늦춤): 조회마다 +2.5초면 6.1초에 닫힘 · +5초면 60초가 지나도 열려 있음. 고친 뒤 +5초 · +9초 모두 3.5초
  - 실제 탭에서도 나는 일이다 (바쁠 때 끄기 · 빼기가 안 먹음). 재시작 의도도 같은 길로 사라질 수 있었다
- **기록 폴더 이름의 규칙**: 절대 경로에서 영문 · 숫자 밖을 모두 `-`로. 집 PC 의 기록 33개 가운데 32개가 앞부분 `cwd`와 맞고, 안 맞는 하나는 폴더 이름을 바꾸며 기록 폴더도 바꾼 것이다 → 안 맞는 것만 폴더 이름으로 짝짓는다
- **`~/.claude.json`에 경로가 있는 자리**: `projects`의 키 (`C:/…` 모양 · 폴더 신뢰가 여기 있다) · `githubRepoPaths`의 값
- **탐색기 즐겨찾기**: 셸 폴더 `{679f85cb-0220-4080-b29b-5540cc05aab6}`의 항목 · 고정한 것은 `System.Home.IsPinned` · 빼기 `unpinfromhome` · 넣기 `pintohome` (맨 끝에 붙는다). 고정한 하위 폴더가 상위 폴더 이름 바꾸기를 막는다는 리뷰의 말은 집 PC 에서 재현되지 않았다 (탐색기 창이 없을 때) — 그래도 옛 경로를 가리키게 되니 뺐다가 다시 넣는다
- 옮기기 도구는 저장소 사본 · 가짜 `~/.claude` · 진짜 즐겨찾기로 끝까지 돌려 봤다. **못 본 것**: Tortoise 캐시 끄기 (집 PC 에 없다) · 실제 워크스페이스에서 데몬 · 작업 스케줄러까지 이어지는 것

### 10.81 화면의 「열기」를 터미널 탭으로 (2026-12-30 · 사용자 요청 · 집 PC · SPEC v0.92)
- 요청: 「열기 했을 때 왜 웹 클로드로 연결돼? 터미널 위에 떠있는 세션으로 연결되게 하고 싶은데」 — `열기`는 폰을 기준으로 만든 Remote Control 링크였고(2026-11-12), 탭으로 가는 길(10.45)은 트레이만 썼다
- **이 PC 의 브라우저인지 아는 법**: `tailscale serve`는 접속한 기기의 tailnet 주소를 `X-Forwarded-For`에 적는다. 이 PC 의 브라우저가 제 tailnet 주소로 들어오면 그 값이 이 PC 의 주소다 (운영에서 확인 — 상태의 `here`가 참). `os.networkInterfaces()`는 한 번에 2.6ms 라 10초 동안 기억한다
- **앞으로 가져오기는 허락 없이도 된다**: 트레이는 누른 직후 `AllowSetForegroundWindow`로 허락하지만 브라우저는 그럴 수 없어 막힐 줄 알았다. 크롬이 앞인 채로 시험 창에 옛 도우미를 그대로 불러 네 번 모두 앞으로 왔다 (마우스가 방금 움직인 상태 포함) → 도우미는 고치지 않았다. 까닭은 모른다 (데몬 · 도우미가 관리자 권한인 것과 관계있을 수 있다 · 다른 PC 에서 탭만 골라지고 창이 안 나오면 여기부터)
- 운영에서 확인 (손이 멎은 사이 · 앞 창과 고른 탭은 바로 되돌림): 크롬이 앞일 때 세션 다섯의 `POST /api/slots/:id/focus` → 모두 `ok` · 36 ~ 66ms · 앞 창 = Windows Terminal · 고른 탭 = 그 세션의 탭
- 못 본 것: 실제 손으로 단추를 누른 것 · 로컬 모드의 PC · 다른 가상 데스크톱에 있는 터미널 창

### 10.82 떠 있는 터미널 탭의 자리를 옮긴다 (2026-12-30 · 사용자 요청 · Windows Terminal 1.25.3551 · SPEC v0.93)
- 10.21 의 「WT 명령줄로는 탭을 옮길 수 없다」는 그대로다. 대신 탭의 오른쪽 단추 메뉴에 `탭 이동 › 탭을 새 창으로 이동 · 오른쪽으로 이동 · 왼쪽으로 이동`이 있다 (영어 `Move tab` · `Move right` · `Move left`)
- **메뉴를 입력 없이 연다**: `IUIAutomationElement3::ShowContextMenu` (COM · .NET 의 UIAutomationClient 에는 없다 · 메서드 표의 88번째 자리). 하위 메뉴는 `ExpandCollapse`, 항목은 `Invoke`. 메뉴 항목에 AutomationId 가 없어 이름으로 찾아야 한다
- 잰 것 (시험 창 · 탭 4 ~ 5개): 한 칸 70 ~ 130ms · 거꾸로 뒤집기 6칸 0.67초 · 최소화한 창에서도 된다 (최소화 그대로) · 탭의 RuntimeId 는 옮겨도 그대로다
- 옮기면 그 탭이 골라지고, 메뉴가 열리는 동안 터미널 창이 앞으로 나온다 → 고른 탭 · 앞 창을 되돌린다. 터미널이 앞에 있었으면 끝난 뒤 키보드는 다시 터미널 본문으로 간다 (`TermControl`)
- 앞 창 되돌리기가 스무 번쯤에 한 번 실패했다 (`SetForegroundWindow` 다섯 번 모두) → 세 번 해도 안 되면 앞 창의 입력 줄에 잠깐 붙어서 한다. 고친 뒤 34번 모두 됨 (예비 길을 실제로 탔는지는 모른다)
- 운영에서 확인 (탭 5개 · 작업 창): 맨 끝 두 슬롯의 순서를 바꿨다가 되돌림 → 탭이 두 번 다 따라감 (0.3초 · 1.7초 — 손이 멎기를 기다린 것까지) · 고른 탭 · 앞 창 그대로 · 다시 뜬 세션 없음
- 못 본 것: 다른 언어 · 옛 버전의 Windows Terminal · 다른 가상 데스크톱의 창 · 잠금 화면

### 10.83 Windows 에 닿는 부분을 Node 로 — `node:ffi` (2026-12-30 · 사용자 요청 · Node 26.13 · 집 PC · SPEC v0.94)
- Node 26.1 부터 `node:ffi`가 기본으로 켜져 있다 (공식 문서 「실험 기능」 — 틀린 서명 · 끝난 포인터는 프로세스를 죽인다). 함수 주소를 바로 부르는 길은 없어서 COM(UI Automation)은 `oleaut32 DispCallFunc`로 메서드 표를 부른다
  - 주소를 넘기는 메모리는 `new ArrayBuffer`로 만든다 (작은 `Buffer.alloc`은 V8 이 옮길 수 있다)
- **메모리** (전용): PowerShell 도우미 72MB + 71MB → Node 도우미 25MB. 물음을 종류마다 3,000 ~ 18,000번 해도 늘지 않는다 · 모든 프로세스와 명령줄을 되풀이하면 54MB 까지 부풀어 `--max-semi-space-size=2`를 준다 → 36MB 아래. (작업 집합 129MB 는 다른 node 와 나눠 쓰는 것까지다 — 견줄 때는 전용으로)
- **속도**: 모든 프로세스와 명령줄 340 ~ 390ms → 9ms · 프로세스 몇 개는 PowerShell 을 띄우지 않아 10ms 안쪽 · GPU · 네트워크 4 ~ 8ms → 1 ~ 2ms
- **값이 같은가**: 프로세스 344개를 세 번 견줌 — 시작 시각(100ns 까지) · 이름 · 부모 모두 같다. 명령줄은 보호된 시스템 프로세스 18개만 다르다 (본 예는 전에 빈칸 · 지금 읽힘). GPU 메모리 · 네트워크는 같고 GPU 사용률은 0.5% 안에서 다르다 (재는 순간이 다르다)
- **탭**: 시험 창에서 정렬 40번 · 탭으로 가기 14번 모두 성공 · 앞 창 되돌리기 40번 모두 됨
- **같이 찾은 버그**: 보던 탭 자체가 옮겨지면 키보드 초점이 탭 머리(`ListViewItem`)에 남아 1초 뒤에도 안 돌아온다 — 친 글자가 아무 데도 안 들어간다. 같은 날 먼저 넣은 C# 판(v0.93)도 같은 방식이었다. 메뉴가 닫히며 초점이 메뉴를 연 탭 머리로 가고, WT 는 고른 탭이 **바뀔 때만** 본문으로 옮긴다 → 옆 탭을 골랐다가 다시 고른다. 터미널이 앞일 때 · 뒤에 있다가 나중에 갈 때 모두 `TermControl`
- **CPU**: 자원 화면처럼 1초마다 읽을 때 한 번에 13.8ms → 6.3ms (나란히 25번)
- 운영에서 확인: 도우미를 일부러 끄니 데몬 · 세션은 그대로이고 5초 뒤 다시 떴다 · 세션 다섯의 `열기` 모두 됨 (37 ~ 45ms) · 순서를 바꿨다 되돌리니 탭이 따라감 · 자원 화면 값 정상 · 도우미 29MB
- **고침 (같은 날 오후)**: 「늘지 않는다」는 틀렸다 — 운영에서 다섯 시간 만에 29 → 43MB. 새는 것은 아니다 (정리를 시키면 바로 27MB · 힙은 6MB 그대로이고 힙 밖 버퍼만 는다): Node 가 힙이 작으면 큰 정리를 미룬다 → `--max-old-space-size=24` (쓰는 힙은 7MB). 물음을 섞어 5,700번: 없으면 46MB 로 계속 늚 · 주면 39MB 에서 33MB 로 스스로 내려옴 · 답하는 시간은 같다. 처음에 명령줄 버퍼(4KB)를 까닭으로 짚었는데 돌려쓰게 해도 똑같아서 되돌렸다
- 못 본 것: 다른 PC (Node 26.0 이면 도우미가 안 뜬다 — `npm run check`가 알린다) · arm64

### 10.84 트레이가 163MB 를 쓴 까닭 — .NET 이 CPU 캐시만큼 쓰레기를 쌓아 둔다 (2026-12-30 · 집 PC · 라이젠 9 9950X · SPEC v0.95)
- 49시간 떠 있던 트레이: 전용 163MB 가운데 .NET 이 쥔 것 103MB (쓰는 것 86MB 로 셈하지만 gen1 이 50MB) · 49시간 동안 gen0 청소 2,822번 · gen2 청소 2번. 새는 것이 아니다 — 가장 컸을 때(164MB)와 같은 자리에 머문다
- .NET Framework 는 첫 칸(gen0)의 크기를 CPU 캐시에 맞춘다. 이 PC 는 L3 가 64MB 라 1초마다 조금씩 일하는 트레이도 수십 MB 를 쌓아 둔 뒤에야 치운다
- 견줌 (아이콘을 안 띄운 사본 · 500배 빠르게 1분 · 두 벌씩): 그대로 105 ~ 122MB · `COMPlus_GCgen0size=400000`(16진수 · 4MB) 85 ~ 86MB · `COMPlus_GCgen0MaxBudget=400000`까지 76 ~ 77MB · CPU 는 8.2 ~ 8.6초로 비슷. 가끔 `[GC]::Collect()`를 부르는 것은 줄지 않았다
- 바닥: Windows PowerShell 5.1 이 아무것도 안 해도 63 ~ 66MB · 창 부품까지 읽으면 67 ~ 71MB → 더 줄이려면 PowerShell 이 아니어야 한다
- 고침: `bin/tray.wsf`가 트레이에만 두 값을 준다 (뜰 때 한 번 읽힌다 · 트레이가 띄우는 것에는 안 물려준다)
- 못 본 것: 며칠 뒤의 값 · 캐시가 작은 PC (거기서는 원래 덜 쓴다)

### 10.85 탭에 붙어 있던 node 를 없앤다 · 탭에 글 넣기를 Node 로 (2026-12-30 · 사용자 요청 · Node 26.13 · PowerShell 7.6 · SPEC v0.96)
- **붙어 있던 node 는 옵션으로 줄지 않는다**: 그대로 22.6MB · `--lite-mode` 19.1MB · `--max-semi-space-size=1` · `--single-threaded` · `--optimize-for-size`는 거의 그대로 → 없애야 준다. 셸 아래에 claude 하나만 남는다
- **PowerShell 이 바로 띄울 때 챙긴 것**: 인자 넘기기는 `$PSNativeCommandArgumentPassing = 'Standard'`(함수 안에서만 — `--settings`의 JSON 따옴표) · 표준 출력을 셸이 받으므로 글자는 ASCII 로(받는 글자표가 PC 마다 다르다) · 환경 변수는 그동안만 바꿨다가 되돌린다 · claude 의 PID 는 알려 줄 프로그램이 없어 데몬이 셸의 자식에서 찾는다
- **진짜 claude 로** (시험 창 `csm-step` · 시험 폴더): 켜기 1.2초 · 재시작 1.3초(같은 대화 · 같은 탭) · `/exit` 뒤 평소 프롬프트 · 깨우는 키로 다시 켜기 1.3초 · 손으로 띄운 것의 재시작 4.2초(프롬프트를 거쳐 깨운다 — 전과 같다) · 데몬을 다시 띄워도 관리 탭 그대로 · 데몬 없이 끝낸 세션은 데몬이 뜬 지 10초 뒤 거둠 · 빼기로 탭이 닫힘
- **콘솔 입력 모드**: claude 가 도는 동안 0x208 · 스스로 끝난 뒤 프롬프트 0x1e4 · 강제로 끈 뒤 프롬프트는 0x4 였다(명령이 도는 동안 0x7 — Ctrl+C 는 된다) → 되돌릴 때 콘솔의 기본값(0x1e0)까지 켠다
- **글 넣기**: PowerShell + C# 컴파일 0.27 ~ 0.30초 → Node 한 번 0.05초. 붙기 실패의 오류 코드(`attach 87`)도 같다
- **PATH 읽기에서 잡은 것**: `RegGetValue`가 알려 준 길이가 글보다 길 때가 있어 마지막 항목 뒤에 찌꺼기가 붙었다 (PowerShell 로 읽은 값과 견줘서 찾음) → 첫 끝 표시에서 자른다
- **운영에서 확인** (같은 날 15:19 · `전체 켜기`로 새 탭 다섯): 셸마다 claude 하나뿐 · node 0 · 데몬이 다섯 모두 확인 · 같은 대화 · 탭 순서대로 · 콘솔 입력 모드 0x208
- 운영 탭에서 (같은 날 오후 · 사용자가 PC 를 비워 줌): 재시작 · 끄기 · 켜기 · 탭을 닫고 새 탭으로 켜기(제자리로 옮겨짐) · 순서 뒤집기 · effort 를 다시 띄우지 않고 바꾸기 모두 됨. 재시작 0.9 ~ 1.4초. 여기서 나온 버그는 10.86
- 못 본 것: 며칠 쓴 것 · 재부팅 뒤 기동 · 회사 PC

### 10.86 여럿을 한꺼번에 재시작하면 가끔 하나가 꺼진 채 남던 것 — `taskkill`의 종료 코드 (2026-12-30 · 집 PC · 운영 탭)
- 셋을 한꺼번에 재시작 → 하나가 `재시작 실패 · 128`. claude 는 실제로 꺼졌는데(종료 보고 있음) 데몬이 「못 껐다」로 보고 재시작 의도를 지워서 다시 안 떴다
- 까닭: `taskkill /T`는 나무를 먼저 읽고 하나씩 끈다. 그 사이 짧은 자식(상태 줄 스크립트 · git 등)이 스스로 끝나면 「그 자식을 종료할 수 없습니다」와 함께 **128 이나 255** 를 준다 — 나머지는 다 껐는데도. 금방 끝나는 자식을 계속 띄우는 시험 프로세스로 75번: 쉼 없이 67번 · 40ms 쉬며 21번 · 그때마다 부모와 오래 도는 자식은 모두 꺼져 있었다
- 고침: 껐는지는 종료 코드가 아니라 그 프로세스가 없어졌는지로 본다 (`win/kill.js killTree` · 1초까지 기다림 · 남아 있으면 전처럼 실패). 데몬 로그의 `taskkill` 줄 끝에 `코드 n`을 남긴다
- 운영에서: 고친 뒤 셋씩 네 번(12번) 가운데 두 번이 그 경우였고(128 · 255) 모두 다시 떴다
- 오늘 바꾼 것과 상관없다 (v0.1 부터 그랬다). 자동 전환 · 전체 재시작에서도 같은 일이 날 수 있었다

### 10.87 뜨는 중에 켜기를 누르면 탭이 둘이 되거나 재시작이 막히던 것 (2026-12-30 · 집 PC · 시험 창에서 재현)
- 켜기를 15ms 마다 계속 누르며 봄. 「띄우는 중」을 놓치는 틈이 셋 있었다
  - 탭이 닿아 「띄워라」를 받은 뒤 ~ 다음 점검: 그 점검의 목록에 탭이 없어 **탭을 하나 더 연다**
  - 탭은 보이는데 claude 가 세션 목록에 아직 없는 0.5초쯤: 뜨는 탭에 재시작 의도를 남긴다 → 아무도 안 받아 **2분 동안 그 세션의 재시작 · 다시 만들기가 막히고**, 나중에 claude 를 끝내면 저절로 다시 뜬다
  - 탭 다시 만들기 직후: 같은 점검의 뒷부분(재시작기)이 탭을 닫기 **전에** 만든 목록의 「탭 있음」을 보고 「오는 중」을 지운다 → 그때의 켜기가 **탭을 둘씩** 만든다 (`세션 겹침`)
- 고침: 「띄우는 중」을 오는 탭(`launchedAt`) · 띄우라고 답한 것(`pendingLaunch`) · 떴지만 아직 안 보이는 것(`claudePid`)까지 이어서 본다 (`engine/wrappers.js comingAt` · `restarter.js launchingOf`) · 「오는 중」은 그 뒤에 만든 목록으로만 지운다
- 고친 뒤: 추가하자마자 270번 · 다시 만들기 도중 680번 눌러도 탭 하나씩 · 경고 없음

### 10.88 자동 압축 기준 `auto`는 100만이 아니라 40만이다 (2026-12-31 · 집 PC · Claude Code 2.1.358)
- 사용자: 「(한) 세션 현재 컨텍스트 77% 인데 사이트에서는 309k 라고 나온다」. 토큰 수는 맞았다. 틀린 것은 막대의 100% — 그 세션만 기준이 `auto`였고 데몬은 `auto`를 100만으로 봐서 막대가 31%였다 (309k ÷ 40만 = 77%)
- 공식 문서 (model-config 「Compaction near 400K on a 1M model」): 2.1.334 부터 문맥 100만 모델의 `auto`는 40만 · 약 36.7만에서 압축한다. 상태 줄의 `used_percentage`도 2.1.336 부터 이 기준에 대한 %다 (그 전에는 문맥 창에 대한 %)
- 기록에서도: `auto` 세션의 자동 압축은 36.5만 ~ 38만에 몰려 있다 (12-23 부터 스무 번 넘게) · 기준을 1M 으로 준 세션은 96.5만. 10.9 의 「96만 ~ 97만」은 바뀌기 전의 값이다
- 40만이 아닌 때 (문서): 탭에서 `/autocompact`로 크기를 저장해 둠 (`~/.claude/settings.json`의 `modelSettings.<모델>.autoCompactWindow` · 없으면 `autoCompactWindow`) · 이미 40만을 넘긴 대화를 이어 띄움 (압축될 때까지 100만) · 2.1.334 전 버전. 셋 다 따른다 (`claude/autowindow.js`). 시스템 글 · 도구가 18만 토큰을 넘으면 그 대화만 기준이 올라가는데, 그 크기는 밖에서 알 수 없어 40만을 넘기 전까지는 막대가 더 차 보인다
- 같이 틀렸던 것: 기준의 90%부터 켜지는 강조색(곧 압축)이 `auto` 세션에서는 켜질 수 없었다 (36.7만 ÷ 100만 = 37%에서 압축되므로)

### 10.89 작업 중에 친 슬래시 명령 — `/model` · `/effort`는 끊지 않고 먹는다 (2026-12-31 · Claude Code 2.1.358 · 사용자 신고 · SPEC 8.3)
신고: 「슬래시 명령어 중 대부분은 굳이 중지하고 명령어 칠 필요 없는데 중지하고 바꾸더라」. 데몬은 작업 중에 `지금`이면 무엇을 바꾸든 Esc → 명령 → `이어서 진행`이었다 (설정 파일만 고치면 되는 자동 압축까지). 창 없는 콘솔(`conhost --headless`)에 샌드박스 폴더의 claude 를 띄우고(Sonnet · 도구를 하나씩 여러 번 부르는 일) 작업 명령과 같은 콘솔 입력으로 쳐 봤다.
- **`/effort` · `/effort ultracode [off]`**: 바로 실행 · 하던 일은 끝까지 간다 · 새 effort 는 다음 메시지부터 (하던 차례의 응답은 끝까지 옛 effort — 공식 문서도 그렇다)
- **`/model`**: 바로 실행 · 캐시가 따뜻하면 작업 중에도 확인 창(`Switch model?`)이 뜬다 → Enter → 같은 차례의 **다음 응답부터** 새 모델. 확인 창이 떠 있는 동안에도 일은 돈다 (세션 목록의 상태는 `busy` 그대로)
- **`/compact`**: 줄을 선다 (`Queued`) → 차례가 끝나면 돈다
- **Esc 만 빼면 안 되는 까닭 셋**
  - 질문 창(AskUserQuestion)이 떠 있을 때 `/model haiku`를 치면 그 글이 **질문의 답**이 된다 (`색? → /model haiku`)
  - `/model` 뒤에 무조건 치던 Enter: 확인 창이 안 뜨는 때(같은 모델 · 식은 캐시)에 그사이 질문 창이 뜨면 **첫 답을 고른다**. 확인 창이 떠 있는데 질문이 오면 확인 창이 앞이라 괜찮다
  - 결과 줄이 기록에 **그 차례가 끝나야** 적힌다 (20초 뒤에 본 것도 있다 · 시각은 친 때) → 20초 확인이 `적용 확인 안 됨`이 되어 세션을 다시 띄운다
- 그래서 화면을 본다. 입력칸은 테두리(`─` 줄) 둘 사이의 `❯ …`이고
  - 비어 있으면 커서가 `❯ ` 바로 뒤 (흐린 안내 글 · 제안 글이 떠 있어도) · 쓰던 글이 있으면 그 끝
  - 질문 창: 입력칸이 없다 · 확인 창: 입력칸은 보이지만 커서가 숨는다 · 설정 창: 커서가 그 창 안에
  - 결과 글(`Set effort level to …` · `Set model to …` · `Ultracode on/off` · `Effort level set to auto`)은 작업 중이면 입력칸 아래에, 쉬는 중이면 대화에 `⎿ …`로 뜬다
  - 쓰던 글에 붙었을 때 친 글자 수만큼 지우기(Backspace)를 넣으면 쓰던 글은 그대로 남는다
- 고친 뒤 (진짜 claude · 작업 중): `/effort` 0.46초 · `/model` + 확인 창 0.89초 · 질문 창이 떠 있으면 `covered` · 쓰던 글이 있으면 `draft`(0.04초 · 글 그대로) · 하던 일 5번 모두 끝까지
- 하나 더: 2.1.358 은 `/effort ultracode`의 결과도 `system` · `local_command` 줄(`commandRun.command: effort`)로 적는다 — 탭에서 켜고 끈 Ultracode 를 데몬이 못 읽고 있었다 → 읽는다
- 반영한 뒤 운영에서 하나 (같은 날): 한 차례 안에서 effort 를 두 번 바꾸면 결과 줄 둘이 차례가 끝날 때 한꺼번에 적힌다 — 데몬은 마지막에 넣은 값만 기억해서 앞의 것을 `탭에서 effort`로 잘못 적었다 → 앞에 넣은 것도 다섯까지 기억한다 (`live-ack.js past`)
