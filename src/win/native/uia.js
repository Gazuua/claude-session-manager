'use strict';
/* UI Automation (도우미 안에서 · SPEC 14.17) — COM 을 메서드 표의 자리 번호로 부른다 (oleaut32 DispCallFunc)
 * 자리 번호 = 형식 라이브러리(UIAutomationCore.dll)의 순서 + 3 (IUnknown) · 바뀌지 않는 약속이다 (COM 인터페이스는 고치지 않고 새로 만든다)
 * 받은 물건은 묶음(Scope)이 끝날 때 한꺼번에 놓는다 (늘 떠 있는 프로세스라 새면 쌓인다) */
const { dll, mem, ptr, peek } = require('./ffi.js');

const ole = dll('ole32.dll', { CoInitializeEx: ['i32', 'pointer', 'u32'], CoCreateInstance: ['i32', 'pointer', 'pointer', 'u32', 'pointer', 'pointer'] });
const aut = dll('oleaut32.dll', {
  DispCallFunc: ['i32', 'pointer', 'u64', 'u32', 'u16', 'u32', 'pointer', 'pointer', 'pointer'],
  SysAllocStringLen: ['pointer', 'pointer', 'u32'],
  SysFreeString: ['void', 'pointer'],
  SafeArrayDestroy: ['i32', 'pointer'],
});

const VT_I4 = 3;
const VT_BSTR = 8;
const VT_I8 = 20;
const STDCALL = 4;

const guid = (s) => {
  const h = Buffer.from(s.replace(/-/g, ''), 'hex');
  const b = mem(16);
  b.writeUInt32LE(h.readUInt32BE(0), 0);
  b.writeUInt16LE(h.readUInt16BE(4), 4);
  b.writeUInt16LE(h.readUInt16BE(6), 6);
  h.copy(b, 8, 8);
  return b;
};

/** obj 의 slot 번째 메서드 → HRESULT · 인자 = 정수(I4) · BigInt(주소 · I8) · Buffer(그 주소) */
function raw(obj, slot, args) {
  const n = Math.max(1, args.length);
  const types = mem(2 * n);
  const vals = mem(24 * n);
  const refs = mem(8 * n);
  args.forEach((a, i) => {
    const int = typeof a === 'number';
    types.writeUInt16LE(int ? VT_I4 : VT_I8, i * 2);
    vals.writeUInt16LE(int ? VT_I4 : VT_I8, i * 24);
    if (int) vals.writeInt32LE(a, i * 24 + 8);
    else vals.writeBigUInt64LE(Buffer.isBuffer(a) ? ptr(a) : a, i * 24 + 8);
    refs.writeBigUInt64LE(ptr(vals) + BigInt(i * 24), i * 8);
  });
  const res = mem(24);
  const st = aut.DispCallFunc(obj, BigInt(slot * 8), STDCALL, VT_I4, args.length, ptr(types), ptr(refs), ptr(res));
  return st < 0 ? st : res.readInt32LE(8);
}

function call(what, obj, slot, ...args) {
  const hr = raw(obj, slot, args);
  if (hr < 0) throw new Error(`${what} ${(hr >>> 0).toString(16)}`);
}

let uia = 0n;
let trees = null; // 종류로 찾는 조건 { TabItem }
function root() {
  if (uia) return uia;
  ole.CoInitializeEx(null, 0); // MTA — 창 메시지를 돌리지 않는다
  const out = mem(8);
  const clsid = guid('e22ad333-b25f-460c-83d0-0581107395c9'); // CUIAutomation8
  const iid = guid('34723aff-0c9d-49d0-9896-7ab52df8cd8a'); // IUIAutomation2 (기다리는 시간을 정할 수 있다)
  const hr = ole.CoCreateInstance(ptr(clsid), null, 1, ptr(iid), ptr(out));
  if (hr < 0) throw new Error(`UI Automation ${(hr >>> 0).toString(16)}`);
  uia = out.readBigUInt64LE(0);
  call('기다리는 시간', uia, 61, 2000); // 멎은 창에 걸려 있지 않게 (기본 20초)
  call('기다리는 시간', uia, 63, 2000);
  return uia;
}

/** 값 하나짜리 조건 (종류 · 이름) — 숫자 · 글자 */
function condition(scope, prop, value) {
  const v = mem(24); // VARIANT — 24바이트라 주소로 넘어간다 (x64 · arm64)
  let bstr = 0n;
  if (typeof value === 'number') {
    v.writeUInt16LE(VT_I4, 0);
    v.writeInt32LE(value, 8);
  } else {
    const s = Buffer.from(value, 'utf16le');
    const b = mem(Math.max(2, s.length));
    s.copy(b);
    bstr = aut.SysAllocStringLen(ptr(b), value.length);
    v.writeUInt16LE(VT_BSTR, 0);
    v.writeBigUInt64LE(bstr, 8);
  }
  const out = mem(8);
  try {
    call('조건', root(), 23, prop, v, out);
  } finally {
    if (bstr) aut.SysFreeString(bstr);
  }
  return scope.own(out.readBigUInt64LE(0));
}

const PROP = { type: 30003, name: 30005 };
const TYPE = { menuItem: 50011, tabItem: 50019 };
const PATTERN = { invoke: 10000, expand: 10005, select: 10010 };
const SCOPE_DESCENDANTS = 4;

/** 받은 COM 물건들의 묶음 */
class Scope {
  constructor() {
    this.list = [];
  }
  own(p) {
    if (p) this.list.push(p);
    return p;
  }
  close() {
    for (const p of this.list.splice(0).reverse()) raw(p, 2, []); // Release
  }
  get(what, obj, slot, ...args) {
    const out = mem(8);
    call(what, obj, slot, ...args, out);
    return this.own(out.readBigUInt64LE(0));
  }
  window(hwnd) {
    return this.get('창', root(), 6, hwnd);
  }
  /** 그 아래의 탭들 (보이는 차례대로) */
  tabs(win) {
    if (!trees) {
      const forever = new Scope(); // 놓지 않는다
      trees = { tab: condition(forever, PROP.type, TYPE.tabItem) };
    }
    const arr = this.get('탭 찾기', win, 6, SCOPE_DESCENDANTS, trees.tab);
    if (!arr) return [];
    const n = mem(4);
    call('탭 수', arr, 3, n);
    return Array.from({ length: n.readInt32LE(0) }, (_, i) => this.get('탭', arr, 4, i));
  }
  /** 그 아래에서 이름이 꼭 같은 메뉴 항목 하나 · 없으면 null */
  menuItem(win, name) {
    const both = this.get('조건', root(), 25, condition(this, PROP.type, TYPE.menuItem), condition(this, PROP.name, name));
    return this.get('메뉴 찾기', win, 5, SCOPE_DESCENDANTS, both) || null;
  }
  pattern(el, k) {
    const p = this.get(k, el, 16, PATTERN[k]);
    if (!p) throw new Error(`${k} 없음`);
    return p;
  }
}

/** 요소의 이름 */
function nameOf(el) {
  const out = mem(8);
  call('이름', el, 23, out);
  const p = out.readBigUInt64LE(0);
  if (!p) return '';
  const s = peek(p, peek(p - 4n, 4).readUInt32LE(0)).toString('utf16le');
  aut.SysFreeString(p);
  return s;
}

/** 요소의 번호 (RuntimeId · 자리를 옮겨도 그대로다) */
function idOf(el) {
  const out = mem(8);
  call('번호', el, 4, out);
  const p = out.readBigUInt64LE(0);
  if (!p) return '';
  const head = peek(p, 32); // SAFEARRAY: 값 주소 16 · 개수 24
  const n = head.readUInt32LE(24);
  const v = peek(head.readBigUInt64LE(16), n * 4);
  aut.SafeArrayDestroy(p);
  return Array.from({ length: n }, (_, i) => v.readInt32LE(i * 4)).join('.');
}

const isSelected = (scope, el) => {
  const out = mem(4);
  call('고름', scope.pattern(el, 'select'), 6, out);
  return out.readInt32LE(0) !== 0;
};
const select = (scope, el) => call('고르기', scope.pattern(el, 'select'), 3);
const expand = (scope, el) => call('펴기', scope.pattern(el, 'expand'), 3);
const invoke = (scope, el) => call('누르기', scope.pattern(el, 'invoke'), 3);
/** 탭의 메뉴 열기 (IUIAutomationElement3 — 앞의 자리는 IUIAutomationElement 와 같다 · 물건을 그 인터페이스로 다시 받아서 부른다) */
function showMenu(scope, el) {
  const out = mem(8);
  call('메뉴', el, 0, guid('8471df34-aee0-4a01-a7de-7db9af12c296'), out); // QueryInterface
  call('메뉴 열기', scope.own(out.readBigUInt64LE(0)), 91);
}

module.exports = { Scope, nameOf, idOf, isSelected, select, expand, invoke, showMenu };
