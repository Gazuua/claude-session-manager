'use strict';
/* 로그 · 화면의 짧은 글자 (lib/format.js) — 걸린 시간 · 토큰 수 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { dur, kTok } = require('../src/lib/format.js');

const S = 1000;
const M = 60 * S;
const H = 60 * M;

test('걸린 시간: 초 · 분 · 시간 분 — 반올림한 뒤 단위를 고른다 (경계에서 「60초」 · 「60분」 · 「2시간 60분」 없음 · 2026-12-02 리뷰)', () => {
  assert.deepEqual([0, 400, 45 * S, 59 * S + 400].map(dur), ['1초', '1초', '45초', '59초']);
  assert.equal(dur(59_700), '1분');
  assert.equal(dur(89 * S), '1분');
  assert.equal(dur(12 * M + 20 * S), '12분');
  assert.equal(dur(3_599_000), '1시간 0분');
  assert.equal(dur(H), '1시간 0분');
  assert.equal(dur(2 * H + 5 * M), '2시간 5분');
  assert.equal(dur(2 * H + 59 * M + 45 * S), '3시간 0분');
});

test('토큰 수: k · M — 999.5k 부터 M (「1000k」 없음) · 모르면 ?', () => {
  assert.deepEqual([400, 233_400, 999_499].map(kTok), ['0k', '233k', '999k']);
  assert.equal(kTok(999_600), '1M');
  assert.equal(kTok(1_000_000), '1M');
  assert.equal(kTok(1_234_567), '1.2M');
  assert.deepEqual([0, -5, NaN, undefined].map(kTok), ['?', '?', '?', '?']);
});
