'use strict';
/* 언제 해도 되나 (SPEC 8 · 8.3): 재시작기의 일 하나를 지금 할 수 있는지 — 값만 받아 값만 돌려준다 (restarter.js 에서 나눔)
 * 다시 띄우는 일은 하던 일을 끊는다 → 충분히 쉴 때 (지금 = 끊고)
 * 명령을 넣는 일은 끊지 않는다 (2026-12-31 · FINDINGS 10.89) → 작업 중에도 바로. 기다리는 것은 셋뿐이다
 *   - 답 대기 · 압축 중: 치면 그 창으로 들어가거나 줄을 선다 (설정 파일만 고치는 것은 그때도 된다)
 *   - 모델이 바뀌는데 「쉴 때」: 하던 일은 지금 모델로 마친다 (지금 = 하던 일의 다음 응답부터 새 모델)
 *   - 압축: /compact 는 차례가 끝나야 돈다 */
const LIVE_IDLE_MS = 3000; // 사용자가 누른 일을 명령으로 넣을 때 「쉴 때」로 보는 시간 — 끊을 일이 없어 idleDebounceSec(45초)를 기다리지 않는다 (응답이 막 끝난 순간만 피한다)

/** 데몬이 친 압축이 끝난 세션을 이제 끊어도 되나 (재시작 · 끄기 전 압축 뒤): 그새 새 일을 시작했으면 기다린다 · 쉬면 잠깐만 (45초를 또 기다리지 않는다) */
const settled = (v, t) => !v.running || !!v.stopped || (!v.busy && v.status !== 'ask' && (!v.since || t - v.since >= LIVE_IDLE_MS));

/** 쉰 지 need 가 됐나 · shell = 백그라운드 셸만 도는 세션도 쉬는 것으로 (명령을 넣는 일 — 다시 띄우면 셸이 꺼지니 그때는 아니다) */
function idleEnough(v, t, need, shell = false) {
  if (v.stopped) return true; // 한도로 멈춘 세션은 기다리지 않는다
  if (shell && v.shell != null) return !!v.since && t - v.since >= need;
  if (v.status !== 'idle' && v.status !== 'pending') return false;
  if (v.busy) return false;
  return !!v.since && t - v.since >= need;
}
/** 쉰 지 얼마면 되나: 사용자가 누른 일을 명령으로 넣을 때(v.live · SPEC 8.3)는 잠깐 · 다시 띄우는 일 · 자동 전환은 idleDebounceSec */
const idleNeed = (j, v, cfg) => (j.user && !j.restart && v.live ? LIVE_IDLE_MS : cfg.idleDebounceSec * 1000);

/** 적용 대기에서 나온, 명령만 넣는 일인가 (다시 띄우지 않는다 · 압축은 아니다) */
const typesOnly = (j, v) => !!v.live && !j.restart && !j.retry && j.firstInput !== 'compact';

/** 지금 할 수 있나 — plan: 넣을 것 (restarter.js liveOf · 다시 띄우는 일이면 null) */
function mayRun(j, v, t, cfg, plan) {
  if (!v.running) return true;
  const idle = () => idleEnough(v, t, idleNeed(j, v, cfg), typesOnly(j, v));
  if (j.pre && v.live) return idle(); // 전환 전 압축: 「지금」이어도 하던 일은 끊지 않는다 (차례가 끝나면 압축하고 바꾼다)
  if (plan && !plan.compact) {
    if (!plan.cmds.length) return true;
    if (v.status === 'ask' || v.compacting) return false;
    return !plan.typed.model || j.when === 'now' || idle();
  }
  return j.when === 'now' || idle();
}

/** 쉴 때를 기다리는 일이 언제 할 만해지나 (그때에 깨운다) · 지금은 알 수 없으면 null (작업 중 — 쉬면 세션 목록이 알린다) */
function dueAt(j, v, cfg) {
  if (!v || !v.running || !v.since || (j.when === 'now' && !j.afterCompact && !(j.pre && v.live))) return null;
  if (!(typesOnly(j, v) && v.shell != null) && (v.busy || (v.status !== 'idle' && v.status !== 'pending'))) return null;
  return v.since + (j.afterCompact ? LIVE_IDLE_MS : idleNeed(j, v, cfg));
}

module.exports = { LIVE_IDLE_MS, settled, mayRun, dueAt };
