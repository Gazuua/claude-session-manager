# Claude Session Manager

Windows Terminal 탭에 띄워 둔 Claude Code 세션 여러 개를 데몬 하나가 지켜보고, 폰에서 확인하고 다루는 도구입니다. 혼자 쓰려고 만든 프로젝트이고, 화면은 한국어입니다. Anthropic의 공식 도구가 아닙니다.

![세션 화면](docs/screenshots/pc-sessions.png)

## 할 수 있는 것

- **모델 자동 전환**: Fable 주간 한도에 걸리면 세션을 Opus(effort max · Sonnet으로 바꿀 수 있습니다)로 다시 띄우고, 한도가 풀리면 Fable로 되돌립니다. 손으로도 모든 세션의 모델을 한 번에 바꿉니다(Fable · Opus · Sonnet). Fable로 돌아갈 때는 지금 모델로 먼저 압축해서, 큰 문맥을 Fable이 처음부터 다시 읽지 않게 합니다.
- **이어서 진행**: 다시 띄운 세션에 하던 일을 이어 가라는 메시지를 보냅니다. 모든 세션 · 끊긴 세션만 · 보내지 않음 중에서 고릅니다.
- **한눈에 보는 첫 화면**: 계기판(지금 모델 · 사용량 · 이 PC의 CPU · 메모리), 이상(답 대기 · 멈춘 세션 · 한도 · 로그인 만료 — 있을 때만), 세션 목록 셋으로 고정입니다. PC에서는 계기판 · 목록 · 고른 세션의 상세가 나란히 보입니다. 세션은 한 줄씩이고, 상태는 색 점과 막대로 보입니다(작업 중 · 대기 · 답 대기 · 백그라운드 셸 · 꺼 둠, 문맥이 얼마나 찼는지).
- **세션 상세**: 줄을 누르면 할 수 있는 동작과 지금 모델, effort, 문맥 크기가 한 화면에 나옵니다. 폰에서는 아래에서 올라오고, PC에서는 목록 옆에 늘 보입니다.
- **로그**: 전환 · 재시작 · 설정 · 경고를 날마다 묶어 보여 주고, 종류와 세션으로 거릅니다.
- **세션마다 더 보이는 것**: 폴더의 git 상태(브랜치 · 바뀐 파일 · 올리지 않은 커밋), 오늘 한 일(작업한 시간 · 커밋 · 압축), 곧 스스로 압축할 세션의 남은 시간. 작업 중인데 기록이 오래 안 늘면 멈춘 세션으로 표시하고 알립니다.
- **자원**: 작업 관리자처럼 이 PC의 CPU · 메모리 · GPU · 디스크 · 네트워크와 최근 1시간을 보고, 세션마다 · 프로세스마다 얼마나 쓰는지 봅니다. 보는 동안 1초마다 새로 읽고(설정에서 1 · 2 · 5초로 바꿉니다), 메모리가 오래 높거나 디스크가 거의 차면 이상에 올립니다. 보기만 합니다(프로세스를 끄지 않습니다).
- **세션 다루기**: 켜고 끄기, 재시작, 지금 압축, 작업 재개 · 마무리 · 멈춤, 열기(이 PC에서는 그 세션의 터미널 탭, 폰에서는 Remote Control). 하나씩 하거나 전체를 한꺼번에 합니다.
- **세션 설정**: 세션마다 모델(자동 · Fable · Opus · Sonnet), effort, 자동 압축, Ultracode(Claude Code가 일마다 에이전트 여럿을 병렬로 돌리는 모드 · 사용량이 빨리 찹니다)를 정합니다. 세션이 쉴 때 적용하거나 지금 적용합니다.
- **폴더**: 세션 화면의 `추가`에서, 워크스페이스 아래 폴더를 눌러 들어가며 골라 세션으로 넣습니다(6단계까지). 새 폴더도 만들고, 순서(= 탭 순서)도 바꿉니다. 빼기는 세션 메뉴에서 합니다.
- **탭 순서 유지**: 끌 때 claude만 끄고 탭은 남겨 두어, 다시 켜도 순서가 그대로입니다. 재부팅 뒤에는 슬롯 순서대로 탭을 엽니다. 대시보드에서 순서를 바꾸거나 새 탭이 뜨면, 떠 있는 탭도 그 순서로 옮깁니다(손이 멎었을 때 · 세션은 그대로).
- **사용량**: statusline 처럼 세션 한도(5시간) · 주간 한도를 막대로 보고(막대의 눈금은 그 주기가 지난 만큼입니다), 많이 쓰면 폰으로 알립니다.
- **폰 알림**: 답 대기 · 모델 전환 · 사용량 · 경고를 폰 알림으로 받습니다. 앱 없이 Web Push(PWA)로, 암호화와 서명을 npm 없이 `node:crypto`로 직접 구현했습니다. 조용한 시간을 정할 수 있고, 여러 세션이 한꺼번에 막히면(API 장애) 알림 하나로 묶습니다.
- **안드로이드 앱**: 알림을 누르면 Claude 앱의 그 세션이 한 번에 열립니다(브라우저 알림으로는 크롬이 다른 앱에 넘겨 주지 않습니다). 화면은 대시보드 그대로이고, 알림은 바깥 푸시 서버 없이 tailnet 상시 연결로 받습니다. 앱이 끊겨 있으면 Web Push가 대신 보냅니다.
- **PC 트레이**: 알림 영역 아이콘으로 데몬 상태를 보고 시작 · 재시작 · 종료합니다. 데몬이 멈추면 트레이가 대신 폰 알림을 보냅니다.
- **Claude Code 업데이트**: 새 버전을 확인해 설치하고, 옛 버전으로 도는 세션을 다시 띄웁니다. 로그인이 끝나기 7일 전부터 알려 줍니다.
- **폰 우선**: 폰 화면을 먼저 맞췄습니다. 밖에서는 Tailscale로 tailnet 안에서만 엽니다. 라이트 · 다크.

| 세션 | 세션 상세 | 자원 | 다크 |
|---|---|---|---|
| ![세션](docs/screenshots/phone-sessions.png) | ![세션 상세](docs/screenshots/phone-detail.png) | ![자원](docs/screenshots/phone-res.png) | ![다크](docs/screenshots/phone-dark.png) |

사진은 꾸민 데이터로 찍었습니다 (`node tools/ui-compare/server.js demo <포트>`).

## 기술 스택

| 영역 | 사용한 것 |
|---|---|
| 런타임 | Node.js 26(26.1 이상). 기본 모듈만 쓰고 npm 패키지는 하나도 없습니다 |
| 폰 앱 | 안드로이드(Java · WebView · 상시 연결 서비스). 라이브러리 없이 기본 기능만 — 받는 것은 빌드 도구(Gradle · AGP)뿐입니다 |
| 화면 | 빌드 없는 ES 모듈, HTML, CSS. 글꼴은 Pretendard. PWA(서비스 워커 · 매니페스트) |
| 알림 | Web Push — 내용 암호화(RFC 8291)와 VAPID 서명(RFC 8292)을 `node:crypto`로 직접 |
| Windows | Windows Terminal(`wt.exe`), PowerShell 7(탭의 셸), CIM(프로세스 조회), `NtQuerySystemInformation`(자원 화면의 프로세스 표), `WriteConsoleInputW`(탭에 키 넣기) |
| 외부 노출 | Tailscale serve. 서버는 127.0.0.1에만 엽니다 |
| 시험 | `node:test` 639개(화면 모듈도 브라우저 없이 node에서 그리고 눌러 봅니다). 화면 비교 · 찍기 도구는 Edge headless(DevTools 프로토콜)로 손으로 돌립니다 |

JavaScript 약 15,500줄(데몬 9,800, 화면 4,100, 탭 · 도구 1,700), 시험 15,000줄. 그 밖에 화면 CSS · HTML 3,300줄, PowerShell(탭 · 트레이 · 자원 읽기) 1,400줄, C#(트레이) 800줄, 안드로이드 앱(Java) 1,200줄 (2026-12-02 기준).

## 구조

```mermaid
flowchart LR
    P["폰 브라우저"] -- "tailnet" --> S["tailscale serve"]
    S --> H["데몬 HTTP<br/>127.0.0.1"]
    H --> M["감시 · 판단<br/>5초마다 · 세션 상태가 바뀌면 바로"]
    M -- "읽기만" --> C["~/.claude<br/>세션 목록 · 대화 기록"]
    M -- "wt.exe · 키 입력" --> T["Windows Terminal 탭<br/>PowerShell 7 → claude"]
```

### 감시는 읽기만

- 데몬은 5초마다, 세션 상태가 바뀌면 바로, 그리고 화면이 읽을 때(읽는 주기 1 ~ 5초 · 기본 2초) Claude Code의 세션 목록(`~/.claude/sessions/<pid>.json`)과 대화 기록(jsonl)을 읽어 세션 상태를 만듭니다. 기록에서는 줄의 종류, 모델, 시각, 오류 종류만 보고 대화 내용은 읽지 않습니다.
- 기록은 처음에 끝에서부터 거꾸로 읽고, 그다음부터는 새로 붙은 줄만 따라 읽습니다.
- Fable 한도는 기록의 오류 줄로 알아봅니다(문구, rate limit 종류, API 오류, 압축 실패). Claude Code가 자동 업데이트로 형식을 바꾸면 그 기능만 멈추고 알립니다.
- 한도가 풀렸는지는 따로 마련한 폴더에서 `claude -p --no-session-persistence`로 확인합니다. 세션 폴더에서 돌리면 나중에 엉뚱한 대화가 이어질 수 있어서입니다.
- 읽기만으로 알 수 없는 것이 하나 있습니다. 탭에서 친 `/compact`나 자동 압축은 끝날 때까지 기록에 남지 않습니다. 그래서 관리 폴더의 `.claude/settings.local.json`에 Claude Code 훅(PreCompact) 하나를 넣어 두고, 압축이 시작될 때 알림을 받아 `압축 중`으로 보여 줍니다. 끄려면 설정 `compactHook: false`.

### 탭은 보통 터미널 그대로

- 탭의 첫 프로세스는 PowerShell 7이고, claude는 그 안에서 도는 명령입니다. 탭에 더하는 것은 `claude` 함수와, 데몬이 보내는 키(F24)를 받아 claude를 띄우는 처리뿐입니다. claude를 끝내면 평소 프롬프트로 돌아옵니다.
- 다시 띄울 때는 claude만 끄고 같은 탭에서 같은 대화를 `--resume`으로 엽니다. 탭을 닫지 않으므로 탭 순서가 바뀌지 않습니다.
- 세션이 쉴 때(45초 동안 일이 없을 때)만 다시 띄웁니다. 세션마다 10분 간격, 한 시간에 세 번까지입니다(직접 누른 것은 빼고).

### 위험한 일은 한 곳에서

- 프로세스 끄기와 탭에 키 넣기는 각각 파일 하나에서만 합니다. 끄기 직전에 PID, 시작 시각, 폴더, 이름, 부모 프로세스를 다시 확인하고, 관리 목록에 없는 프로세스는 끄지 않습니다. `test/safety.test.js`가 이 규칙을 지킵니다.
- 셸을 거치는 실행(`exec`, `shell: true`)은 쓰지 않습니다. claude도 실행 파일(`claude.exe`)로 부르고, npm으로 깐 `claude.cmd` 같은 스크립트는 받지 않습니다.
- 요청마다 Tailscale 로그인, Host, Origin을 확인하고, 상태를 바꾸는 요청은 JSON과 전용 머리글이 있을 때만 받습니다. 다른 사이트의 페이지가 부른 읽기(`/api` GET)도 거절합니다.
- 폴더는 경로를 입력받지 않고, 서버가 준 목록에서만 고릅니다. 서버는 실제 경로를 다시 확인해서 링크나 정션이 끼었거나 워크스페이스 밖이면 거절합니다.
- 코드는 층을 나누고 위 층만 아래 층을 씁니다. `test/structure.test.js`가 고리, 파일 크기(500줄 · 32,000자까지 — `bin`의 PowerShell · C#과 화면 모듈도), 코드 지도(`src/README.md`)를 확인합니다.

### 화면

- 빌드 없이 ES 모듈로 그립니다. 폰(아래 탭, 시트)과 PC(옆 메뉴, 표)를 같은 데이터로 그립니다.
- 응답은 br · gzip으로 줄여 보내고, 안 바뀐 화면 파일은 다시 보내지 않습니다(ETag · 304). 화면 모듈은 처음에 한꺼번에 받습니다(`modulepreload`).
- 되돌리기 어려운 동작(재시작, 압축, 모델 전환, 끄기, 전체 동작)은 확인 창을 거치고, API도 확인 표시가 없으면 받지 않습니다. 세션이 쉴 때 연 확인 창은 누를 때 다시 보고, 그새 일을 시작했으면 경고를 붙여 한 번 더 묻습니다.
- 끊기면 본문을 마지막 값 그대로 흐리게 두고, 언제 값인지 위에 적습니다.
- 디자인은 다른 개인 프로젝트(hyper_hq)의 디자인 시스템을 가져와 씁니다. 토큰 색, 글꼴 하나, 강조색 하나를 씁니다.

## 설치

필요한 것: Windows 10/11, Windows Terminal, Node.js 26.1 이상, Claude Code(`claude`), PowerShell 7(권장), 폰에서 보려면 Tailscale.

```powershell
git clone https://github.com/Gazuua/claude-session-manager.git $HOME\.workspace\claude-session-manager
cd $HOME\.workspace\claude-session-manager
Copy-Item config.example.json config.json   # allowedLogins · allowedHosts · fableReset 을 고친다
npm test
npm run check                               # 설정 검사
node src/daemon.js                          # 예시 설정은 dry-run: 할 일만 로그에 남긴다
```

- 처음 확인할 때 `config.json`에 `"allowLocalUi": true`를 넣으면 PC 브라우저(`http://127.0.0.1:8765`)로 볼 수 있습니다. dry-run일 때만 켜집니다.
- 확인했으면 `"dryRun": false`로 바꾸고 다시 띄웁니다.
- 폰에서 보기: `tailscale serve --bg --https=443 http://127.0.0.1:8765`. `tailscale funnel`은 쓰지 않습니다.
- 로그인할 때 저절로 띄우기: 관리자 PowerShell에서 `powershell -ExecutionPolicy Bypass -File bin\install-task.ps1` (작업 스케줄러 등록 · `-DryRun`은 보여 주기만).

## 설정

`config.json` 하나입니다. 경로 값에는 `~`(홈 폴더)와 `%환경변수%`를 쓸 수 있어서, 여러 PC에서 같은 파일을 쓸 수 있습니다.

| 항목 | 뜻 |
|---|---|
| `workspace` | 세션 폴더들이 있는 곳. 슬롯 폴더는 이 아래의 상대 경로입니다 |
| `defaultSlots` | 처음 띄울 때 `data/slots.json`을 만드는 데만 씁니다. 그 뒤로는 대시보드에서 넣고 뺍니다 |
| `allowedLogins` · `allowedHosts` | 들어올 수 있는 Tailscale 로그인(`tailscale status --json`)과 이 PC의 주소. `allowedHosts`에는 `127.0.0.1:<port>`도 넣습니다(탭 · 트레이가 이 주소로 옵니다) |
| `claudePath` | claude 실행 파일의 절대경로. `claude.exe`(또는 확장자 없이). `.cmd` · `.bat` · `.ps1`은 셸 없이 못 띄워서 설정 검사가 막습니다 |
| `fableReset` | Fable 주간 한도가 풀리는 요일과 시각 (계정마다 다릅니다) |
| `access` | `tailscale`(기본) · `local`(이 PC 브라우저만 · 폰 알림 없음 · 아래 「회사 PC」) |
| `gitStatus` | 세션 폴더의 git 상태 (브랜치 · 변경 · 올리지 않은 커밋 · 1분마다 · 읽기만) — `false`면 안 봄 |
| `compactHook` | 압축 중 알기 (SPEC 8.4): 관리 폴더의 `.claude/settings.local.json`에 PreCompact 훅 하나를 넣어 탭에서 친 `/compact` · 자동 압축도 `압축 중`으로 보인다 (압축 뒤 탭에 훅 한 줄이 붙는다) — `false`면 넣어 둔 훅을 지움 |
| `stall` | 멈춘 세션 기준(분): `replyMinutes` 응답 없음 15 · `toolMinutes` 도구 실행 60 · 0 = 끔 |
| `usageFile` | 사용량 파일. 비우면 `~/.claude/csm-rate-limits.json` (아래 「사용량」) |
| `push` | 폰 알림. `askDelaySec`는 답 대기가 이만큼 이어지면 알림, `subject`는 푸시 서버에 보이는 연락처(VAPID) |
| `dryRun` | `true`면 끄기, 띄우기, 확인을 실제로 하지 않고 로그만 남깁니다 |

전체 항목은 [`docs/SPEC.md`](docs/SPEC.md) 16절에 있습니다. 바꾼 뒤에는 데몬을 다시 띄웁니다.

### 회사 PC (Tailscale · 폰 없이)

Tailscale을 쓰면 안 되고 폰과도 이어지면 안 되는 PC는 `config.json`에 로컬 모드를 켭니다. 그 PC 브라우저(`http://127.0.0.1:8765`)에서만 열리고, 폰 알림은 꺼지고, 알림은 PC 트레이가 화면 오른쪽 아래에 알림 창으로 띄웁니다 (답 대기 · 경고는 닫을 때까지).

```json
{
  "access": "local",
  "allowedHosts": ["127.0.0.1:8765"],
  "updateCheck": false
}
```

`updateCheck: false`는 Claude Code 최신 버전 확인(바깥 주소)까지 끕니다. Claude Code의 Remote Control은 그 PC에서 켜지 않습니다.

### 사용량

Claude Code는 5시간 · 주간 한도 사용률을 statusline 스크립트에만 넘깁니다. statusline 스크립트가 받은 `rate_limits`를 파일로 남기면 대시보드가 읽습니다. Python statusline이라면:

```python
LIMITS_FILE = os.path.join(os.path.expanduser("~"), ".claude", "csm-rate-limits.json")

def save_limits(limits, transcript, session=None):
    if not limits:
        return
    body = {"rate_limits": limits, "at": time.time()}
    try:
        body["transcript_at"] = os.path.getmtime(transcript)
    except (OSError, TypeError, ValueError):
        pass
    if session:
        body["session_id"] = session
    tmp = f"{LIMITS_FILE}.{os.getpid()}.tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(body, f)
        os.replace(tmp, LIMITS_FILE)
    except (OSError, TypeError, ValueError):
        try:
            os.remove(tmp)  # 바꿔치기가 실패하면 임시 파일을 남기지 않는다
        except OSError:
            pass

# main() 안에서: save_limits(data.get("rate_limits") or {}, data.get("transcript_path"), data.get("session_id"))
```

`session_id`(그 값을 가진 세션 — 데몬이 그 세션의 마지막 응답 시각으로 봅니다)와 `transcript_at`(그 세션의 기록이 마지막으로 바뀐 때)이 있어야 쉬던 세션이 덮어쓴 옛 값과 초기화권으로 내려간 값을 가릅니다. 없으면 같은 주기 안에서는 큰 값을 믿어서, 초기화권을 쓴 뒤에도 그 전 값이 남습니다. 100%였던 값만 다른 세션이 응답을 받으면 다시 읽습니다.

### 안드로이드 앱

```
node tools/apk.js           # 고침: v1.M.(m+1) → data/app/csm-v1.M.m.apk (서명 열쇠는 처음에 data/app/ 에 만듭니다 · 잃으면 덮어 깔리지 않습니다)
node tools/apk.js --minor   # 기능 묶음: v1.(M+1).0
```

- 필요한 것: JDK 17 이상(`JAVA_HOME`), 안드로이드 SDK 36(`ANDROID_HOME`). 앱이 여는 대시보드 주소는 `config.json`의 `allowedHosts`에서 가져와 앱에 넣습니다.
- 폰에서: 브라우저로 대시보드 → 설정 → 앱 → `받기`로 내려받아 설치합니다. 앱을 열어 설정 → 알림 → `이 기기`를 켜고, 알림 권한을 허용하고 배터리 제한을 풉니다.
- 폰의 Tailscale은 늘 켜 둡니다. 꺼져 있거나 안드로이드가 앱을 재운 동안의 알림은 브라우저(Web Push)로 오니, 브라우저의 `이 기기` 알림도 켠 채로 둡니다.
- 화면은 데몬이 내보내므로, 화면을 고쳐도 앱을 다시 만들 필요가 없습니다.
- 앱 자체의 새 버전은 앱 안의 설정 → 앱 → `받기`로 바로 깔립니다(브라우저를 거치지 않습니다).

## 개발

```
npm test                 # 시험 (node:test · 시험 하나에 2분까지)
npm run coverage         # 시험 + 파일마다 줄 · 분기 커버리지 (Node 내장)
npm run check            # 운영 설정 검사 (config.json)
npm run check:dev        # 개발 설정 검사 (config.dev.json)
node src/daemon.js --config config.dev.json      # 개발 데몬: 샌드박스 슬롯 · 포트 8766 · 창 csm-dev
node src/daemon.js --config config.monitor.json  # 읽기 전용 확인: 실제 슬롯을 읽기만 · 포트 8767 · dry-run
node tools/shot.js <폴더> <주소> phone=#sessions@390x844@2 pc=#sessions@1440x900@1
node tools/ui-compare/run.js <옛 web 폴더>        # 화면 코드를 크게 고친 뒤: 동작이 그대로인지 (꾸민 데이터 · 실제 세션 무관)
```

- 개발 · 시험은 샌드박스 슬롯(`~/.workspace/.csm-sandbox`)과 dry-run으로만 합니다. 운영 설정(`config.json`)으로 개발 데몬을 띄우지 않습니다.
- 구조와 안전 규칙은 시험이 지킵니다: `test/structure.test.js`(층 · 고리 · 500줄 · 32,000자 · 코드 지도), `test/safety.test.js`(끄기 · 키 입력은 한 곳에만 · 화면 문구 · 외부 노출).
- 시험에서 감시(Monitor)는 `test/kit.js`의 `makeMonitor`로만 만듭니다. 끄기, 종료 코드 0, 키 입력, 탭 띄우기, 프로세스 조회가 모두 가짜입니다.
- 화면 모듈도 브라우저 없이 시험합니다: `test/web-render.test.js`(화면마다 그려 보기) · `test/web-flow.test.js`(읽기 · 다시 그리기 · 끊김) · `test/web-actions.test.js`(누름 · 확인 창). 실제 모듈을 가짜 문서 · fetch 위에서 돌리고, 데이터는 꾸민 상태(`tools/ui-compare/fixture.js`)와 시험용 감시가 만든 상태입니다.
- 화면 코드를 크게 고칠 때: 고치기 전 화면을 `git archive HEAD web | tar -x -C <임시 폴더>`로 받아 두고 `node tools/ui-compare/run.js <임시 폴더>/web`. 다르면 처음 다른 자리를 보여 줍니다.

## 운영

- 작업 스케줄러 `claude-session-manager`: 로그인 30초 뒤, 창 없이(`conhost --headless`), `--boot`. 등록 · 해제는 `bin/install-task.ps1`.
- PC 트레이 `claude-session-manager-tray` (`bin/tray.ps1`): 알림 영역 아이콘으로 데몬 상태 · 모드 · 세션 수를 보고 데몬을 시작 · 재시작 · 종료합니다. 데몬이 멈추면 트레이가 대신 폰 알림을 보냅니다. 등록은 `bin/install-task.ps1 -Tray`, 확인은 `-Dump` · `-Render <png>`.
- 코드를 바꾼 뒤 반영: `powershell -ExecutionPolicy Bypass -File bin\restart-daemon.ps1` (관리자 · `-CheckOnly`는 확인만 하고 바꾸지 않습니다)
  1. 상태를 읽어 진행 중인 일이 없는지 봅니다: 켜는 중 · 재시작 · 압축 대기 · 적용 대기 · 압축 중 · 기존 탭 교체 · 탭 다시 만들기 · 업데이트, 그리고 상태 파일에 남은 5분 안의 재시작 · 종료 의도. 있거나 상태 · 상태 파일을 못 읽으면 멈춥니다. 꺼 둔 세션 · 프롬프트에 있는 셸 탭 · 「세션 종료됨」의 래퍼 탭(평소 상태)으로는 막지 않습니다.
  2. 작업을 멈추고, 옛 데몬이 끝난 것을 확인한 뒤에만 다시 시작합니다. 손으로 할 때도 이 순서를 지킵니다. 옛 데몬이 살아 있을 때 시작하면 새 데몬이 잠금에 막혀 끝나고 데몬이 빕니다 (FINDINGS 10.30).
  3. 데몬만 다시 뜹니다. 세션 탭은 그대로입니다. 새 데몬이 같은 수의 세션을 보는지까지 확인합니다.
- 트레이는 데몬과 따로 떠 있어서 데몬을 다시 띄워도 옛 코드 그대로입니다. `bin/tray.ps1`이나 `bin/tray/`(나눠 둔 PowerShell · C#)를 고쳤으면 트레이도 다시 띄웁니다: `powershell -ExecutionPolicy Bypass -File bin\install-task.ps1 -Tray` (떠 있는 트레이를 끄고 새로 띄웁니다 · 관리자 아니어도 됨).
- 다른 PC(회사 PC 등)에서 받을 때: `git pull` 뒤 먼저 `npm run check`. 설정 검사가 엄격해져서(2026-12-02 · `allowedHosts`의 `127.0.0.1:<port>` · `defaultSlots`의 칸 · `claudePath` · `allowLocalUi`의 plan 모드) 전에 되던 `config.json`으로 데몬이 안 뜰 수 있습니다. 통과하면 데몬(필요하면 트레이도)을 다시 띄웁니다.
- 탭은 뜰 때의 방식(셸 탭 · 래퍼 탭 · SPEC 10)과 그때의 `bin/tab.ps1`을 그대로 쥐고 있습니다. 방식을 바꾸거나 `bin/tab.ps1`을 고쳤으면 탭을 다시 만듭니다 (대시보드 세션 → 전체 → `탭 다시 만들기` · 또는 재부팅). `bin/tab.js`만 고친 것은 셸 탭이면 다음에 claude를 띄울 때부터 쓰입니다.
- 손으로 탭 띄우기: `node bin/open-tabs.js`. 안 떠 있는 슬롯만 슬롯 순서대로 띄웁니다(데몬이 떠 있으면 데몬이, 꺼져 있으면 직접). 떠 있는 세션은 그대로 두고 아무것도 끄지 않습니다. `--dry-run`은 보여 주기만 합니다 (SPEC 17).
- 워크스페이스 옮기기: `node bin/move-workspace.js --to <새 폴더>`로 무엇이 바뀌는지 먼저 보고, 같은 명령에 `--run`을 붙이면 옮깁니다. 폴더, 대화 기록, `~/.claude.json`, 설정, git 워크트리, 탐색기 즐겨찾기, 작업 스케줄러를 함께 맞춥니다 (SPEC 17.1).
  1. 대시보드에서 세션을 모두 끄고 작업 창을 닫습니다. 다른 곳에 띄운 claude도 끝냅니다.
  2. 워크스페이스 밖에서 연 관리자 PowerShell에서 돌립니다. 이미 손으로 옮긴 뒤라면 `--from <옛 폴더>`를 함께 주면 남은 것만 합니다.
  3. 끝에 나오는 `직접 고칠 것`(다른 프로그램의 작업 · 설정에 적힌 옛 경로)은 손으로 고칩니다. 고치기 전 파일은 `~/.claude/csm-move-<시각>/`에 있습니다.
- 화면 파일(`web/`)만 바꿨으면 다시 띄우지 않아도 됩니다. 떠 있는 화면(앱 · 브라우저 탭)은 다시 보일 때 화면 파일이 바뀐 것을 알고 새로 받습니다(열린 창 · 메뉴가 없을 때). 단 내보내는 파일 목록(`src/server/http.js` `STATIC`)을 바꿨으면 다시 띄웁니다 (새 화면 모듈은 `web/index.html`의 `modulepreload`에도 한 줄).
- 데몬을 더 쓰지 않을 때는 설정 `compactHook: false`로 한 번 띄워 관리 폴더에 넣어 둔 훅을 지웁니다. 남아 있으면 압축할 때마다 탭에 훅 실패 한 줄이 보입니다(압축은 됩니다).
- 로그: `<dataDir>/daemon.log` (기본 `data/` · 작업 등록도 설정의 `dataDir`를 따릅니다) · 이벤트: `<dataDir>/events.jsonl` (화면의 「로그」).

## 문서

| 무엇 | 어디 |
|---|---|
| 기획 (무엇을 · 왜) | [`docs/SPEC.md`](docs/SPEC.md) |
| 기획 변경 이력 (버전마다) | [`docs/SPEC-HISTORY.md`](docs/SPEC-HISTORY.md) |
| 작업 순서 · 진행 기록 | [`docs/WORKPLAN.md`](docs/WORKPLAN.md) |
| 실제 데이터 형식 · 시험 기록 (근거) | [`docs/FINDINGS.md`](docs/FINDINGS.md) |
| 디자인 | [`docs/DESIGN.md`](docs/DESIGN.md) |
| 코드 리뷰 기록 (찾은 것 · 고친 것 · 남은 것) | [`docs/REVIEW.md`](docs/REVIEW.md) |
| 코드 지도: 데몬 | [`src/README.md`](src/README.md) (층 · 의존 방향 · 파일마다 하는 일 · 어디를 고치나) |
| 코드 지도: 화면 | [`web/js/main.js`](web/js/main.js) 머리 |
| 개발 규칙 (Claude Code) | [`CLAUDE.md`](CLAUDE.md) |

문서는 만들면서 적은 한국어 메모 그대로입니다. Claude Code와 함께 만들었고, 기획 · 사전 점검 · 단계별 승인 순서로 진행했습니다.

## 라이선스

[MIT](LICENSE). 글꼴 Pretendard는 SIL Open Font License 1.1을 따릅니다 ([`web/fonts/LICENSE-Pretendard.txt`](web/fonts/LICENSE-Pretendard.txt)).
