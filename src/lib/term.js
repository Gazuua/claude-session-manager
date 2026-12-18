'use strict';
/* 터미널 모드 되돌리기 글 (SPEC 10.4): 전체화면 TUI(claude)가 강제로 끝나면 대체 화면 · 마우스 추적 · 포커스 알림 · 키보드 확장이 켜진 채 남는다
 *   bin/tab.js 가 claude 가 끝날 때 · 다시 띄우기 전에 쓴다 · 데몬은 손으로 띄운 claude 를 끈 뒤 그 탭에 쓴다 (정리해 줄 래퍼가 없다 · win/console-input.js resetScript)
 * 대체 화면 해제 · 커서 보임 · 글자 속성 · 마우스 추적 끔 · 붙여넣기 · 포커스 알림 · 키보드 확장 해제 · 스크롤 영역
 * 화면은 지우지 않는다: claude 가 바로 끝나면 그 오류 문구가 보여야 한다 (전엔 지워져서 원인을 볼 수 없었다 · FINDINGS 10.11) */
const ESC = '\x1b';
const RESET = [
  `${ESC}[?1049l`,
  `${ESC}[?25h`,
  `${ESC}[0m`,
  `${ESC}[?1000l${ESC}[?1002l${ESC}[?1003l${ESC}[?1005l${ESC}[?1006l${ESC}[?1015l`,
  `${ESC}[?2004l`,
  `${ESC}[?1004l`,
  `${ESC}[<u`,
  `${ESC}[>4;0m`,
  `${ESC}[r`,
].join('');

module.exports = { ESC, RESET };
