/* 세션 하나를 그리는 조각 (SPEC 14.2 · DESIGN 7) — 줄(폰) · 표(PC) · 상세 · 설정 창이 같이 쓴다
 * 등(색 점) · 상태 낱말 + 시간 · 문맥 막대 · 전원 스위치 · 태그 · 모델 · git · 오늘 한 일
 * 정상(일함 · 쉼)은 흐리게 · 볼 일(답 대기 · 적용 대기 · 이상)만 색 — 색이 보이면 볼 일이 있다 */
import { data, ST, CHECK, LIMIT, modelName, can } from '../state.js';
import { esc, ago, span, tokens, sw, lamp, gauge } from '../fmt.js';
import { lampOf, ctxOf, stoppedBy } from '../watch.js';

/** 상태 글자 · 색: 켜는 중 · 꺼 둠(대시보드에서 끈 것 — 켜기 전까지 스스로 뜨지 않는다 · SPEC 12.4)은 여기서 덧씌운다 */
export function stateOf(v) {
  if (v.starting) return ['켜는 중', 'st-pend'];
  if (v.status === 'off' && v.parked) return ['꺼 둠', 'st-idle'];
  return ST[v.status] || ST.off;
}

/** 꺼져 있고 켜는 중이 아니다 → 켤 수 있다 */
export const canOn = (v) => !v.running && !v.starting;
/** 데몬이 다룰 수 있는 탭의 세션 (기존 탭 = 래퍼 없이 뜬 claude 가 아니다) */
export const managedRun = (v) => v.running && v.wrapper;

/** 등 (그 세션의 색 점) */
export const slotLamp = (v) => lamp(lampOf(v));

/** 상태 낱말 + 시간 — 한 줄 (폰 줄 · PC 표): 답 대기 4분 · 응답 없음 18분 · 작업 중 12분 · 대기 41분 · 꺼짐
 *  멈춘 듯 (SPEC 14.10) 은 무엇을 기다리는지와 마지막 움직임부터 · 이유(선택 창 등)는 상세 · 이상 목록에 */
export function stateWord(v) {
  const now = data.status.now;
  const kind = lampOf(v);
  let word = stateOf(v)[0];
  let at = v.running ? v.since : null;
  if (v.stall) {
    word = v.stall.kind === 'tool' ? '도구 실행' : '응답 없음';
    at = v.stall.at;
  } else if (v.offing) {
    word = '끄는 중'; // 시간은 붙이지 않는다 (끄기를 누른 때가 아니라 쉬기 시작한 때다)
    at = null;
  } else if (v.compacting && kind === 'run') word = '압축 중';
  return `<span class="w-${kind}">${word}${at ? ` <span class="num">${ago(now - at)}</span>` : ''}</span>`;
}

/** 문맥 막대 (기준 = 자동 압축 기준 · 꺼져 있으면 문맥 100만 · 곧 압축이면 강조색) — 꺼졌거나 값이 없으면 빈 자리 */
export function ctxGauge(v, w, h = 4) {
  const c = ctxOf(v, data.status.now);
  return c ? gauge(c.pct, { w, h, lv: c.lv }) : `<span class="gg-none"></span>`;
}

/** 문맥 %: 막대와 같은 값 — 탭의 상태 줄 · /context 와 같은 수 (크기는 상세에) */
export function ctxPct(v) {
  const c = ctxOf(v, data.status.now);
  return c ? `<span class="num">${Math.round(c.pct)}%</span>` : '';
}

/** 폰 세션 줄의 둘째 줄: 문맥 막대 + % — 막대만으로는 무엇인지 모른다 · 꺼졌거나 값이 없으면 빈 자리
 *  tail = 줄 끝에 붙일 것 (속성 태그 — sessions.js) */
export function ctxMeter(v, tail = '') {
  const pct = ctxPct(v);
  return `<span class="srow-c">${pct ? `${ctxGauge(v, 112)}${pct}` : ''}${tail}</span>`;
}

/** 전원 스위치: 켜짐 = 떠 있음 · 켜는 중 (누를 수 없음) / 꺼짐 = 안 떠 있음 — 기존 탭은 숨김 (끄고 켤 수 없다) */
export function powerSwitch(v) {
  if (!can() || (v.running && !v.wrapper)) return '';
  const on = (v.running && !v.offing) || v.starting; // 끄는 중(먼저 압축)은 꺼짐 — 켜면 끄기를 거둔다
  return sw(on, `data-act="power" data-id="${esc(v.id)}" aria-label="${esc(v.title)} 세션"${v.starting ? ' disabled' : ''}`);
}

/** 모델을 따로 정해 둔 세션 (「자동」이 아니다 — 계기판의 모델 고르기 · 자동 전환을 따르지 않는다 · SPEC 6.1) */
export const fixedModel = (v) => v.model !== 'auto';
/** 그 표시: 속성 태그 「고정」 — 세션 줄(폰은 이름 옆 · PC 는 모델 칸) · 상세의 모델 줄. 「자동」은 줄에 표시가 없다 (평소 것은 조용히 · DESIGN 7) */
export const fixedTag = (v) => (fixedModel(v) ? '<span class="tag">고정</span>' : '');

/** 백그라운드로 넘어간 대화 (Claude Code 의 /bg · ← · SPEC 10.5): 세션 줄 · 상세의 태그 — 다시 띄우면 탭으로 돌아온다 */
export const bgTag = (v) => (v.bg ? '<span class="tag">백그라운드</span>' : '');

/** 속성 태그 (상세의 머리): 보호 · 기존 탭 · 백그라운드 · 탭에서 바꿈 (띄운 뒤 탭에서 /model · /effort 를 쳤거나 손으로 띄웠다 — 「고정」과 헷갈리지 않게 「수동」에서 바꿈 · 2026-11-30) */
export function tagsOf(v) {
  return [v.protected && '보호', v.legacy && '기존 탭', v.bg && '백그라운드', v.manual && '탭에서 바꿈']
    .filter(Boolean)
    .map((t) => `<span class="tag">${t}</span>`)
    .join('');
}

/** Ultracode 가 지금 도는가 (SPEC 6.7): 떠 있으면 서버가 본 지금 값 (띄울 때 넘긴 것 · 그 뒤 탭에서 켜고 끈 것 — ucNow) · 안 떠 있으면 띄울 것 */
export const ucOn = (v) => (v.running ? (typeof v.ucNow === 'boolean' ? v.ucNow : !!(v.launched && v.launched.ultracode)) : !!v.target.ultracode);

/** 실제 모델 · effort (기록이 없으면 띄울 모델 — 버전까지 · state.js modelName) · Ultracode */
export function modelLine(v) {
  const a = v.actual;
  const eff = (a && a.effort) || v.target.effort;
  return `${esc(a && a.model ? a.model : modelName(v.target.model))}${eff ? ` · ${esc(eff)}` : ''}${ucOn(v) ? ' · Ultracode' : ''}`;
}

/** 바꿔 둔 모델 · effort · Ultracode (다시 뜰 때 적용 — 적용 대기) → 다시 뜬 뒤의 모습 그대로 「Sonnet · high」 · 「Opus 5.5 · max · Ultracode」 · 같으면 '' */
export function pendingModel(v) {
  const l = v.launched;
  const t = v.target;
  if (!l || !v.running || (l.model === t.model && (l.effort || null) === (t.effort || null) && !!l.ultracode === !!t.ultracode)) return '';
  return `${esc(modelName(t.model))}${t.effort ? ` · ${esc(t.effort)}` : ''}${t.ultracode ? ' · Ultracode' : ''}`;
}

/** 실제 모델 · effort · 문맥 · 쉴 때 압축 예정 (설정 창의 지금 상태 줄) */
export function subLine(v) {
  const parts = [modelLine(v)];
  if (v.actual && v.actual.ctx) parts.push(`<span class="num">${tokens(v.actual.ctx)}</span>`);
  const ic = idleCompactText(v);
  if (ic) parts.push(ic);
  return parts.join(' · ');
}

/** 쉴 때 압축 예정 (SPEC 6.6): 대기 중이고 Claude Code 가 곧 스스로 압축할 세션 — 10분 안이면 강조색 */
export function idleCompactText(v) {
  if (!v.idleCompactAt) return '';
  const ms = v.idleCompactAt - data.status.now;
  const t = ms > 0 ? `압축 <span class="num">${span(ms + 59_999)}</span> 뒤` : '압축 곧';
  return ms < 10 * 60_000 ? `<span class="st-pend">${t}</span>` : t;
}

/** 오늘 한 일 (SPEC 14.13 · 상세): 「작업 중」이던 시간 · 오늘 만든 커밋 · 압축 (0 은 뺀다) */
export function todayParts(v) {
  const d = v.today;
  if (!d) return [];
  const parts = [];
  if (d.work >= 60_000) parts.push(`<span class="num">${span(d.work)}</span>`);
  if (d.commits) parts.push(`커밋 <span class="num">${d.commits}</span>`);
  if (d.compacts) parts.push(`압축 <span class="num">${d.compacts}</span>`);
  return parts;
}

/** 오늘 일한 시간만 (PC 표의 「오늘」 칸 — 커밋 · 압축 수는 상세에) */
export const todayWork = (v) => (v.today && v.today.work >= 60_000 ? `<span class="num">${span(v.today.work)}</span>` : '');

/** git 상태 (SPEC 14.11): 브랜치 · 바뀐 파일(새 파일 포함) · ↑올리지 않은 · ↓받지 않은 커밋 · 충돌 */
export function gitLine(v) {
  const g = v.git;
  if (!g) return '';
  const files = g.changed + g.untracked;
  const parts = [esc(g.detached ? '분리된 HEAD' : g.branch || '')];
  if (g.conflicts) parts.push(`<span class="st-bad">충돌 <span class="num">${g.conflicts}</span></span>`);
  if (files) parts.push(`변경 <span class="num">${files}</span>`);
  if (g.ahead) parts.push(`<span class="num">↑${g.ahead}</span>`);
  if (g.behind) parts.push(`<span class="num">↓${g.behind}</span>`);
  return parts.join(' · ');
}

/** 상태가 이어진 시간 (답 대기면 이유 · 시킨 압축이 도는 중이면 그것 · 적용 대기인데 작업 중이면 그것도) — 상세 · 설정 창의 상태 줄
 *  멈춘 듯 (SPEC 14.10): 작업 중인데 기록이 오래 안 늘었다 — 무엇을 기다리는지 · 마지막 움직임부터 */
export function statusTime(v) {
  if (v.status === 'check') return CHECK[v.check] || '';
  if (!v.running || !v.since) return '';
  if (v.stall) return `<span class="st-bad">${v.stall.kind === 'tool' ? '도구 실행' : '응답 없음'} · <span class="num">${ago(data.status.now - v.stall.at)}</span></span>`;
  const t = `<span class="num">${ago(data.status.now - v.since)}</span>`;
  if (v.status === 'ask' && v.ask) return `${esc(v.ask.reason)} · ${t}`;
  if (v.compacting) return `압축 중 · ${t}`;
  if (stoppedBy(v) && v.stopped && LIMIT[v.stopped.kind]) return `${LIMIT[v.stopped.kind]} · ${t}`; // 어느 한도로 멈췄나
  return v.status === 'pending' && v.busy ? `${v.shell != null ? '셸' : '작업 중'} · ${t}` : t;
}

/** 상태 줄 (상세 — 머리의 등 아래): 상태 낱말 · 이유 · 시간 · 멈춘 듯이면 그것만 (등과 같은 색 · 점은 머리에 있다) */
export function stateLine(v) {
  const t = statusTime(v);
  if (v.stall) return t;
  return `<span class="w-${lampOf(v)}">${stateOf(v)[0]}</span>${t ? ` · ${t}` : ''}`;
}
