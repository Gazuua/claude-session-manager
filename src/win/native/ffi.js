'use strict';
/* Windows 함수 바로 부르기 (node:ffi · Node 26.1 이상 · SPEC 14.17) — **도우미 프로세스(bin/win-helper.js) 안에서만** 부른다
 * 틀린 서명 · 끝난 포인터는 프로세스를 통째로 죽인다 → 데몬은 이 폴더(win/native)를 부르지 않는다 (test/structure.test.js 가 지킨다)
 * - 메모리: mem(n) 은 늘 자리가 안 바뀌는 것 (작은 Buffer.alloc 은 V8 이 옮길 수 있어 주소를 넘기면 안 된다)
 * - 64비트 Windows 만 (구조체 자리 · 24바이트 VARIANT 를 주소로 넘기는 것이 그 규칙이다) */
const ffi = require('node:ffi');

if (process.platform !== 'win32' || !['x64', 'arm64'].includes(process.arch)) throw new Error(`지원 안 함: ${process.platform} ${process.arch}`);

/** DLL 의 함수들: { 이름: [반환, ...인자] } → { 이름: 함수 } */
const dll = (name, defs) => ffi.dlopen(name, Object.fromEntries(Object.entries(defs).map(([k, [ret, ...args]]) => [k, { return: ret, arguments: args }]))).functions;

const mem = (n) => Buffer.from(new ArrayBuffer(n));
const ptr = (b) => ffi.getRawPointer(b);
/** 글자 → 끝에 0 이 붙은 UTF-16 */
const wide = (s) => {
  const src = Buffer.from(`${s}\0`, 'utf16le');
  const b = mem(src.length);
  src.copy(b);
  return b;
};
/** 주소에서 n 바이트를 베껴 읽는다 */
const peek = (p, n) => (n > 0 ? ffi.toBuffer(p, n, true) : Buffer.alloc(0));

module.exports = { dll, mem, ptr, wide, peek };
