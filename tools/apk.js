'use strict';
/* 안드로이드 앱 만들기 (개발용 · SPEC 14.14)
 *   node tools/apk.js            → 고침 (m+1) · <dataDir>/app/csm-v1.M.m.apk · csm.apk(최신) · csm.json · releases.json
 *   node tools/apk.js --minor    → 기능 묶음 (M+1 · m=0)
 *   node tools/apk.js --notes f  → 바뀐 것을 직접 (한 줄에 하나 · 없으면 지난 버전 뒤 android/ 를 고친 커밋 제목)
 *   node tools/apk.js --debug    → 서명 열쇠 없이 (android/app/build/outputs/apk/debug · 확인용 · 번호 안 올림 · 기록 안 남김)
 *   대시보드 설정의 「받기」가 csm.apk 를 준다 (데몬은 다시 띄우지 않아도 된다)
 * 서버 주소: config.json 의 allowedHosts 에서 127.0.0.1 이 아닌 첫 주소 (https) — 앱에 박힌다 (--server https://… 로 바꿀 수 있다)
 * 버전 (tools/apkver.js): v1.M.m · versionCode = 1,000,000 + M×1000 + m
 *   다음 번호 = 버전 기록(<dataDir>/app/releases.json)의 마지막 + 1 · 폴더에는 최근 10개만
 * 서명 열쇠: <dataDir>/app/release.jks · 비밀번호 <dataDir>/app/keystore.json — 처음에 만든다 (저장소 밖)
 *   이 열쇠를 잃으면 새 버전이 덮어 깔리지 않는다 (지우고 다시 깔아야 한다 · 알림을 다시 켠다)
 * 필요한 것: JDK 17+ (JAVA_HOME) · 안드로이드 SDK 36 (ANDROID_HOME) — 없으면 %LOCALAPPDATA%\Android\jdk · sdk 를 본다
 * Gradle 데몬은 남기지 않는다 (android/gradle.properties) · gradlew --stop 은 쓰지 않는다 (이 PC 의 다른 빌드를 끊는다) */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { ROOT, loadConfig } = require('../src/config.js');
const { codeOf, nextVersion, summarize, prune } = require('./apkver.js');

const args = process.argv.slice(2);
const debug = args.includes('--debug');
const argOf = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : null);
const die = (m) => {
  console.error(m);
  process.exit(1);
};

const cfg = loadConfig();
const host = (cfg.allowedHosts || []).find((h) => !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(h));
const server = (argOf('--server') || (host ? `https://${host}` : '')).replace(/\/+$/, '');
if (!/^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(server)) die('서버 주소 없음: config.json 의 allowedHosts 에 tailnet 주소를 넣거나 --server https://… 로 준다');

const local = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Android') : '';
const pick = (name, sub) => process.env[name] || (local && fs.existsSync(path.join(local, sub)) ? path.join(local, sub) : '');
const env = { ...process.env, JAVA_HOME: pick('JAVA_HOME', 'jdk'), ANDROID_HOME: pick('ANDROID_HOME', 'sdk') };
if (!env.JAVA_HOME || !env.ANDROID_HOME) die('JAVA_HOME · ANDROID_HOME 없음 (JDK 17+ · 안드로이드 SDK 36)');
env.ANDROID_SDK_ROOT = env.ANDROID_HOME;

const out = path.join(cfg.dataDir, 'app');
fs.mkdirSync(out, { recursive: true });

if (!debug) {
  const ks = path.join(out, 'release.jks');
  const meta = path.join(out, 'keystore.json');
  if (!fs.existsSync(ks) || !fs.existsSync(meta)) {
    if (fs.existsSync(ks) || fs.existsSync(meta)) die(`서명 열쇠가 반만 있음 (${ks} · ${meta}) — 둘 다 있어야 한다`);
    const pass = crypto.randomBytes(18).toString('hex');
    const r = spawnSync(path.join(env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'keytool.exe' : 'keytool'), ['-genkeypair', '-keystore', ks, '-storetype', 'PKCS12', '-storepass:env', 'CSM_KS_PASS', '-alias', 'csm', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '36500', '-dname', 'CN=csm'], {
      env: { ...env, CSM_KS_PASS: pass },
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    if (r.status !== 0) die('서명 열쇠를 못 만듦 (keytool)');
    fs.writeFileSync(meta, JSON.stringify({ alias: 'csm', pass }, null, 2));
    console.log(`서명 열쇠 만듦: ${ks} (잃으면 덮어 깔리지 않는다 — 따로 보관)`);
  }
  const m = JSON.parse(fs.readFileSync(meta, 'utf8'));
  Object.assign(env, { CSM_KS_PATH: ks, CSM_KS_PASS: m.pass, CSM_KS_ALIAS: m.alias || 'csm' });
}

/* 버전 기록: 최근 것부터 [{ version, code, at, notes, head }] */
const recFile = path.join(out, 'releases.json');
let releases = [];
try {
  const j = JSON.parse(fs.readFileSync(recFile, 'utf8'));
  if (Array.isArray(j)) releases = j.filter((r) => r && codeOf(r.version) !== null);
} catch {
  releases = [];
}
const prev = releases[0] || null;
const version = debug ? 'dev' : nextVersion(prev ? prev.version : null, args.includes('--minor') ? 'minor' : 'patch');
const code = debug ? 1 : codeOf(version);
if (!debug && code === null) die(`버전 번호를 못 만듦: ${version}`);

const dir = path.join(ROOT, 'android');
const task = debug ? 'assembleDebug' : 'assembleRelease';
const gargs = [task, `-PcsmServer=${server}`, `-PcsmVersion=${version}`, `-PcsmCode=${code}`, '--console=plain', '-q'];
console.log(`— ${task} · ${debug ? version : `v${version} (code ${code} · 앞 버전 ${prev ? prev.version : '없음'})`}`);
const g = process.platform === 'win32' ? spawnSync('cmd.exe', ['/d', '/c', path.join(dir, 'gradlew.bat'), ...gargs], { cwd: dir, env, stdio: 'inherit' }) : spawnSync('./gradlew', gargs, { cwd: dir, env, stdio: 'inherit' });
if (g.status !== 0) die('빌드 실패');

const apk = path.join(dir, 'app', 'build', 'outputs', 'apk', debug ? 'debug' : 'release', debug ? 'app-debug.apk' : 'app-release.apk');
if (!fs.existsSync(apk)) die(`APK 없음: ${apk}`);
if (debug) {
  console.log(apk);
  process.exit(0);
}

/* 바뀐 것: --notes 파일 · 없으면 지난 버전을 만든 커밋 뒤에 앱(android/ · 이 스크립트)을 고친 커밋 제목 */
const git = (...a) => {
  const r = spawnSync('git', a, { cwd: ROOT, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : '';
};
const head = git('rev-parse', 'HEAD');
const notesFile = argOf('--notes');
const lines = (s) =>
  s
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*[-*·]\s*/, '').trim())
    .filter(Boolean);
const notes = notesFile ? lines(fs.readFileSync(notesFile, 'utf8')) : summarize(lines(git('log', '--first-parent', '--reverse', '--format=%s', ...(prev && prev.head ? [`${prev.head}..HEAD`] : ['-30']), '--', 'android', 'tools/apk.js', 'tools/apkver.js')));

const buf = fs.readFileSync(apk);
const name = `csm-v${version}.apk`;
const now = Date.now();
fs.writeFileSync(path.join(out, name), buf);
fs.writeFileSync(path.join(out, 'csm.apk'), buf); // 최신 (GET /apk)
fs.writeFileSync(path.join(out, 'csm.json'), JSON.stringify({ version, code, size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), at: now }, null, 2));
fs.writeFileSync(recFile, JSON.stringify([{ version, code, at: now, notes, head }, ...releases.filter((r) => r.version !== version)], null, 2));
for (const old of prune(fs.readdirSync(out))) fs.unlinkSync(path.join(out, old));
console.log(`${path.join(out, name)} · v${version} · ${(buf.length / 1024 / 1024).toFixed(1)}MB`);
for (const n of notes) console.log(`  - ${n}`);
