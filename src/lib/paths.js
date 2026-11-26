'use strict';
/* 경로 비교 (Windows): 절대 경로 · 끝 구분자 없이 · 소문자 — 같은 폴더인지 볼 때만 쓴다 (표시용 아님) */
const path = require('node:path');

const normDir = (p) => path.resolve(p).replace(/[\\/]+$/, '').toLowerCase();

module.exports = { normDir };
