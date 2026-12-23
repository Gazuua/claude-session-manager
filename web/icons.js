/* 선 아이콘 — 원본: hyper_hq apps/web/app/src/shared/icons.js · main 0478f5cf (2026-11-12) 에서 쓰는 것만 옮김 (DESIGN.md 1절)
 * 16×16 · 선 1.4px · 둥근 끝 · 채움 없음 · 색은 currentColor. 사용: hqIcon('list') → <svg class="hqi">…</svg>
 * folder · compact 는 원본 세트에 없어 같은 규칙으로 새로 그림 (DESIGN.md 5절) */
window.HQI = {
  // 원본 그대로
  list: '<path d="M5.5 4.5h8M5.5 8h8M5.5 11.5h8M2.6 4.5h.4M2.6 8h.4M2.6 11.5h.4"/>',
  clock: '<circle cx="8" cy="8" r="5.6"/><path d="M8 4.8V8l2.2 1.4"/>',
  settings:
    '<circle cx="8" cy="8" r="2"/><circle cx="8" cy="8" r="4.6"/><path d="M8 1.6v1.8M8 12.6v1.8M1.6 8h1.8M12.6 8h1.8M3.5 3.5l1.2 1.2M11.3 11.3l1.2 1.2M3.5 12.5l1.2-1.2M11.3 4.7l1.2-1.2"/>',
  sync: '<path d="M2.8 6.2A5.3 5.3 0 0 1 12.6 5M13.2 9.8A5.3 5.3 0 0 1 3.4 11"/><path d="M12.8 2.6v2.6h-2.6M3.2 13.4v-2.6h2.6"/>',
  refresh: '<path d="M13 8a5 5 0 1 1-1.5-3.6"/><path d="M13 2.8v2.6h-2.6"/>',
  redo: '<path d="M3 8a5 5 0 1 0 1.5-3.6"/><path d="M3 2.8v2.6h2.6"/>',
  check: '<path d="m3.5 8.5 3 3 6-7"/>',
  x: '<path d="m4 4 8 8M12 4l-8 8"/>',
  plus: '<path d="M8 3.2v9.6M3.2 8h9.6"/>',
  more: '<circle cx="3.4" cy="8" r=".9"/><circle cx="8" cy="8" r=".9"/><circle cx="12.6" cy="8" r=".9"/>',
  sun: '<circle cx="8" cy="8" r="2.8"/><path d="M8 1.5V3M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1"/>',
  brief: '<rect x="2.5" y="5" width="11" height="8" rx="1"/><path d="M6 5V3.5h4V5M2.5 8.5h11"/>',
  info: '<circle cx="8" cy="8" r="6.2"/><path d="M8 7.2v4"/><circle cx="8" cy="5" r=".6" fill="currentColor"/>',
  swap: '<path d="M3 5.5h9.5M10 3l2.5 2.5L10 8"/><path d="M13 10.5H3.5M6 8l-2.5 2.5L6 13"/>',
  down: '<path d="M3.5 6 8 10.5 12.5 6"/>',
  right: '<path d="M6 3.5 10.5 8 6 12.5"/>',
  // 원본 그대로 · main 5de5fcc9 (2026-11-12 · PC 트레이 「서버 종료」와 같은 것): 셸 종료
  power: '<path d="M8 2.3v5.5"/><path d="M4.6 4.9a5 5 0 1 0 6.8 0"/>',
  // 원본 그대로 · main 5de5fcc9 (내려받기): Claude Code 업데이트
  download: '<path d="M8 2.5v7.5M4.8 7l3.2 3.2L11.2 7"/><path d="M2.8 10.5v2a1 1 0 0 0 1 1h8.4a1 1 0 0 0 1-1v-2"/>',
  // 원본 그대로 · main 5de5fcc9 (알림): 답 대기
  bell: '<path d="M4 11.2V7.3a4 4 0 0 1 8 0v3.9l1.2 1.3H2.8z"/><path d="M6.6 14h2.8"/>',
  // 원본 그대로 · main 5de5fcc9 (시작 · 오른쪽 세모): 작업 재개
  play: '<path d="M5.3 3.4v9.2l7.3-4.6z"/>',
  // 원본 그대로 · shared/icons.js bc8cc0c6 (집): PC 트레이 「열기」 (SPEC 14.7 · tools/make-icons.js 가 bin/tray 로 그린다)
  home: '<path d="M2.5 7.2 8 2.8l5.5 4.4V13a.5.5 0 0 1-.5.5H3a.5.5 0 0 1-.5-.5z"/><path d="M6.3 13.5V9.6h3.4v3.9"/>',
  // 원본 그대로 · shared/icons.js bc8cc0c6 (끌기 손잡이 ⠿): 순서 편집 (SPEC 12.6)
  grip: '<path d="M6 4h.01M10 4h.01M6 8h.01M10 8h.01M6 12h.01M10 12h.01" stroke-width="2.2"/>',
  // 이 프로젝트에서 새로 그림 (같은 규칙)
  term: '<rect x="2.2" y="3" width="11.6" height="10" rx="1.6"/><path d="M4.9 6.2 6.8 8l-1.9 1.8M8.4 10h2.8"/>', // 세션 (레일 · 폰 아래 탭 · 화면 머리) · 터미널 창 (디자인 v4 — 전의 list 는 앱 마크와 같은 그림이라 나란히 둘이었다)
  pause: '<path d="M5.8 3.5v9M10.2 3.5v9"/>', // 마치고 중단 · 꺼 두기 · 세로 막대 둘
  stop: '<rect x="4" y="4" width="8" height="8" rx="1.2"/>', // 즉시 중단 · 셸 종료 · 네모
  folder: '<path d="M2.5 4.5a1 1 0 0 1 1-1h2.8l1.4 1.5h4.8a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z"/><path d="M2.5 7h11"/>',
  compact: '<path d="M5.5 2.5v3h-3M10.5 2.5v3h3M5.5 13.5v-3h-3M10.5 13.5v-3h3"/>', // 지금 압축 · 안쪽을 향한 네 모서리
  gauge: '<path d="M2.6 11.8a5.6 5.6 0 1 1 10.8 0"/><path d="M8 10.6l2.5-4"/><circle cx="8" cy="10.8" r=".7" fill="currentColor"/>', // 자원 · 계기 (반원 + 바늘)
};
window.hqIcon = (name, cls = '') => `<svg class="hqi ${cls}" viewBox="0 0 16 16" aria-hidden="true">${window.HQI[name] || ''}</svg>`;
