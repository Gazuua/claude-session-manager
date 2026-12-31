'use strict';
/* 화면에서 Claude Code 의 입력칸 읽기 (SPEC 8.3 · FINDINGS 10.89) — 값만 받아 값만 돌려준다 (읽는 것은 win/native/console.js)
 * 입력칸 = 테두리(─ 줄) 둘 사이의 「❯ …」 · 커서가 보이고 그 안에 있다
 *   - 비어 있으면 커서가 「❯ 」 바로 뒤다 (안내 글이 흐리게 떠 있어도) · 쓰던 글이 있으면 그 끝이다
 *   - 질문 · 모델 확인 · 설정 같은 창이 떠 있으면 입력칸이 없거나, 커서가 숨거나 창 안에 있다 → 그때 글을 치면 창으로 들어간다
 *     (질문 창에 친 「/model …」이 그 질문의 답이 됐다)
 * view: { lines: 보이는 줄 · cx · cy: 커서 자리 · cursor: 커서가 보이나 } */
const RULE = /^─{10}/;
const CONFIRMS = ['Switch model?', 'Change effort level?']; // 바꾸기 전에 묻는 창 (캐시가 따뜻할 때 · Enter = 바꾸기)

/** 입력칸 { text, empty } · 지금 글을 받을 수 있는 입력칸이 없으면 null */
function boxOf({ lines, cx, cy, cursor }) {
  const rules = [];
  lines.forEach((l, i) => RULE.test(l) && rules.push(i));
  if (rules.length < 2) return null;
  const [top, bottom] = rules.slice(-2);
  const box = lines.slice(top + 1, bottom);
  if (!cursor || cy <= top || cy >= bottom || !box.length || !box[0].startsWith('❯')) return null;
  return { text: box.map((l, i) => (i ? l : l.slice(1)).trim()).join('\n'), empty: box.length === 1 && cx === 2 };
}

/** 명령의 결과 글(「Set effort level to max …」)이 몇 줄 보이나 — 작업 중이면 입력칸 아래에 · 쉬는 중이면 대화에 「⎿ …」 로 뜬다 (대화 안의 같은 글은 세지 않는다) */
function said({ lines }, text) {
  const last = lines.findLastIndex((l) => RULE.test(l));
  return lines.filter((l, i) => l.includes(text) && ((last >= 0 && i > last) || l.trimStart().startsWith('⎿'))).length;
}

/** 바꿀지 묻는 창이 떠 있나 (그 창이 앞이면 커서가 숨는다) */
const asksConfirm = ({ lines, cursor }) => !cursor && lines.some((l) => CONFIRMS.includes(l.trim()));

module.exports = { boxOf, said, asksConfirm };
