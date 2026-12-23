/* 세션 매니저 화면 (SPEC 14 · DESIGN.md · hyper_hq 디자인 시스템 v4) — 시작점
 * 폰(폭 700px 이하) = 위 띠 + 본문 + 아래 탭 · PC = 레일 + 본문 (디자인 v4 · DESIGN 2.6) · 고른 주기로 상태를 다시 읽는다 (SPEC 14.5 · 기본 2초 · 설정 › 화면 · 자원 화면은 그 주기로 · 기본 1초 · 숨은 화면은 읽지 않는다)
 * 문구는 짧은 명사 · 동사만 (DESIGN 2.1) · 할 수 없는 동작은 단추를 숨긴다 · 되돌리기 어려운 동작은 확인 창 (SPEC 14.4)
 * 세션 화면의 구역은 셋으로 고정 (계기판 · 이상 · 세션 — DESIGN 7) · 새 기능은 카드를 더하지 않는다
 * 부품은 hyper_hq 그대로: 카드 머리 .ch · 두 줄 줄 .row2 · 표 .tbl · 편집 창 .edm · 확인 창 .modal · 아래 시트 .sheet · ⋯ .mmenu · 작은 팝업 .pop · 토스트
 *
 * 모듈 (web/js · 빌드 없이 ES 모듈 · 앞의 것이 뒤의 것을 모른다)
 *   state.js   상태 · 상수        fmt.js      글자 · HTML 조각 (아이콘 · 스위치 · 등 · 게이지)
 *   watch.js   관제: 볼 일 목록 · 종합 등 · 게이지 값 (값만 · 다른 모듈을 모른다)
 *   screens/   세션 · 자원 · 로그 · 설정 · 폴더(세션의 「추가」로 들어간다) (값 → HTML · 그리기만)
 *              세션 화면은 나눠 둔다: sessions(구역 셋을 놓는다) · dash(계기판 · 이상) · slot(세션 하나의 조각) · detail(상세) · menus(⋯ · 전체 · 표에서 고르기)
 *   dialogs.js 창 내용            frame.js    틀 · 그리기 · 창 여닫기 · 토스트
 *   api.js     서버 · 새로 읽기   actions.js  동작 (보내기 · 확인 창)
 *   actions-slots.js  슬롯을 넣고 · 빼고 · 켜고 · 끄는 동작 (actions.js 에서 나눔)
 *   plan.js    미리 보기 셈: 저장하면 어느 세션이 어떻게 되는가 (적용 · 다시 시작 · 먼저 압축 — 값만)
 *   push.js    폰 알림 (서비스 워커 · 이 기기 구독)
 *   reorder.js 순서 끌기 (hyper_hq 편집 모드 · 놓을 자리 계산 · 자동 스크롤)
 *   pull.js    당겨서 새로 읽기 (폰 · 앱)
 *   hold.js    줄을 길게 눌러 고르기 · 끌어 더 고르기 (폰)
 *   sheet.js   아래 시트를 끌어내려 닫기 (폰)
 *   zoom.js    PC 화면 배율 (레일 바닥 · Ctrl + 휠 · 키 — 다른 모듈을 모른다)
 *   nav.js     화면 이동 (탭 · 설정 항목 · 주소 · 자원 화면의 선 올리기)
 *   events.js  누름 · 키           main.js     시작 */
import { POLL_TICK, RES_TICK } from './state.js';
import { poll, pollTick, pollRes } from './api.js';
import { render, updateTop, bindFrame } from './frame.js';
import { bindEvents, dismissTop } from './events.js';
import { bindSheet } from './sheet.js';
import { initPush, noteAppVersion } from './push.js';
import { bindPull } from './pull.js';
import { bindHold } from './hold.js';
import { bindZoom } from './zoom.js';

bindEvents();
bindFrame();
bindPull();
bindHold();
bindZoom();
bindSheet(dismissTop);
render();
poll().then(noteAppVersion);
pollRes(true); // 자원 화면으로 바로 열었을 때
initPush();
// 숨은 화면(뒤에 있는 탭 · 내려 둔 앱)은 읽지도 그리지도 않는다 — 다시 보이면 바로 읽는다 (events.js visibilitychange · 리뷰 2026-12-02)
setInterval(pollTick, POLL_TICK); // 때가 됐을 때만 읽는다 (주기 = 설정 › 화면 › 화면 갱신)
setInterval(pollRes, RES_TICK); // 때가 됐을 때만 읽는다 (주기 = 설정 › 화면 › 자원 갱신)
setInterval(() => {
  if (!document.hidden) updateTop();
}, 1000);
if (window.csmTheme) window.csmTheme.apply();
