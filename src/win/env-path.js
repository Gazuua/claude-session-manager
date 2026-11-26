'use strict';
/* 최신 PATH (SPEC 10 · FINDINGS 10.28): claude 를 띄울 때마다 레지스트리의 시스템 · 사용자 PATH 를 다시 읽어 넘긴다
 * 탭의 래퍼는 뜰 때 받은 환경 변수를 계속 쥐고 있다 → 그 뒤에 설치한 도구(PowerShell 7 등)가 다시 띄운 claude 에 보이지 않았다
 * - 읽기만 한다: [Environment]::GetEnvironmentVariable('Path', Machine | User) — %이름% 은 펼쳐진 값으로 온다 · 한글 경로도 깨지지 않게 base64 로 받는다
 * - 순서: 시스템 → 사용자 → 지금 PATH 에만 있던 것(잃지 않게 뒤에) · 같은 폴더는 한 번만
 * - 못 읽으면 지금 PATH 그대로 둔다 (띄우기를 막지 않는다) */
const { runPowerShell } = require('./proc.js');

const SCRIPT = "$m = [Environment]::GetEnvironmentVariable('Path','Machine'); $u = [Environment]::GetEnvironmentVariable('Path','User'); [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(\"$m`n$u\"))";

/** env 안의 PATH 키 이름 (Windows 는 대소문자를 가리지 않는다 — 있던 이름을 그대로 쓴다) */
const pathKey = (env) => Object.keys(env).find((k) => k.toLowerCase() === 'path') || 'Path';
const norm = (p) => p.trim().replace(/[\\/]+$/, '').toLowerCase();

/** 여러 PATH 를 차례로 합친다 — 앞의 것이 먼저 · 같은 폴더는 한 번만 · 빈 것은 뺀다 */
function mergePaths(...lists) {
  const seen = new Set();
  const out = [];
  for (const list of lists) {
    for (const p of String(list || '').split(';')) {
      const k = norm(p);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push(p.trim());
    }
  }
  return out.join(';');
}

/** 레지스트리의 시스템 · 사용자 PATH → { machine, user } · 못 읽으면 null */
async function readRegistryPath({ run = runPowerShell, timeoutMs = 8000 } = {}) {
  try {
    const out = String(await run(SCRIPT, timeoutMs)).trim();
    if (!/^[A-Za-z0-9+/=]+$/.test(out)) return null;
    const [machine = '', user = ''] = Buffer.from(out, 'base64').toString('utf8').split('\n');
    return machine.trim() || user.trim() ? { machine, user } : null;
  } catch {
    return null;
  }
}

/** env 사본에 최신 PATH 를 넣어 돌려준다 (env 는 건드리지 않는다) · 못 읽으면 사본 그대로 */
async function withFreshPath(env = process.env, opts = {}) {
  if (process.platform !== 'win32' && !opts.run) return { ...env };
  const reg = await readRegistryPath(opts);
  if (!reg) return { ...env };
  const key = pathKey(env);
  return { ...env, [key]: mergePaths(reg.machine, reg.user, env[key]) };
}

module.exports = { withFreshPath, mergePaths, readRegistryPath };
