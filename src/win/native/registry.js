'use strict';
/* 레지스트리의 PATH 읽기 (한 번 하고 끝나는 프로세스 안에서만 — bin/win-once.js · win/env-path.js) — 읽기만 · %이름% 은 펼쳐진 값 */
const { dll, mem, ptr, wide } = require('./ffi.js');

const adv = dll('advapi32.dll', { RegGetValueW: ['i32', 'u64', 'pointer', 'pointer', 'u32', 'pointer', 'pointer', 'pointer'] });
const HKLM = 0xffffffff80000002n;
const HKCU = 0xffffffff80000001n;
const TEXT = 0x2; // RRF_RT_REG_SZ — 펼쳐야 하는 값(REG_EXPAND_SZ)은 펼쳐서 준다

function text(root, key, name) {
  const k = wide(key);
  const n = wide(name);
  const size = mem(4);
  for (let i = 0; i < 3; i++) {
    if (adv.RegGetValueW(root, ptr(k), ptr(n), TEXT, null, null, ptr(size)) !== 0) return '';
    const b = mem(size.readUInt32LE(0) + 2048); // 펼치면 길어질 수 있다
    size.writeUInt32LE(b.length, 0);
    if (adv.RegGetValueW(root, ptr(k), ptr(n), TEXT, null, ptr(b), ptr(size)) === 0) return b.toString('utf16le', 0, size.readUInt32LE(0)).split('\0')[0]; // 알려 준 길이가 글보다 길 때가 있다 (펼친 값 뒤에 앞의 찌꺼기가 남는다 · 2026-12-30)
  }
  return '';
}

const path = () => ({ machine: text(HKLM, 'SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment', 'Path'), user: text(HKCU, 'Environment', 'Path') });

module.exports = { path };
