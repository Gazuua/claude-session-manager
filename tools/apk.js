'use strict';
/* 안드로이드 앱 만들기 (개발용 · SPEC 14.14)
 *   node tools/apk.js            → <dataDir>/app/csm.apk · csm.json (대시보드 설정의 「받기」가 이것을 준다 · 데몬은 다시 띄우지 않아도 된다)
 *   node tools/apk.js --debug    → 서명 열쇠 없이 (android/app/build/outputs/apk/debug · 확인용 · 데이터 폴더에 두지 않는다)
 * 서버 주소: config.json 의 allowedHosts 에서 127.0.0.1 이 아닌 첫 주소 (https) — 앱에 박힌다 (--server https://… 로 바꿀 수 있다)
 * 버전: 만든 때 (2026.1128.1710) · 번호(versionCode) = 1970 뒤의 분 (늘 커진다 → 덮어 깔린다)
 * 서명 열쇠: <dataDir>/app/release.jks · 비밀번호 <dataDir>/app/keystore.json — 처음에 만든다 (저장소 밖)
 *   이 열쇠를 잃으면 새 버전이 덮어 깔리지 않는다 (지우고 다시 깔아야 한다 · 알림을 다시 켠다)
 * 필요한 것: JDK 17+ (JAVA_HOME) · 안드로이드 SDK 36 (ANDROID_HOME) — 없으면 %LOCALAPPDATA%\Android\jdk · sdk 를 본다
 * Gradle 데몬은 남기지 않는다 (android/gradle.properties) · gradlew --stop 은 쓰지 않는다 (이 PC 의 다른 빌드를 끊는다) */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { ROOT, loadConfig } = require('../src/config.js');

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

const now = new Date();
const p2 = (n) => String(n).padStart(2, '0');
const version = debug ? 'dev' : `${now.getFullYear()}.${p2(now.getMonth() + 1)}${p2(now.getDate())}.${p2(now.getHours())}${p2(now.getMinutes())}`;
const code = Math.floor(now.getTime() / 60_000);

const dir = path.join(ROOT, 'android');
const task = debug ? 'assembleDebug' : 'assembleRelease';
const gargs = [task, `-PcsmServer=${server}`, `-PcsmVersion=${version}`, `-PcsmCode=${code}`, '--console=plain', '-q'];
console.log(`— ${task} · ${version}`);
const g = process.platform === 'win32' ? spawnSync('cmd.exe', ['/d', '/c', path.join(dir, 'gradlew.bat'), ...gargs], { cwd: dir, env, stdio: 'inherit' }) : spawnSync('./gradlew', gargs, { cwd: dir, env, stdio: 'inherit' });
if (g.status !== 0) die('빌드 실패');

const apk = path.join(dir, 'app', 'build', 'outputs', 'apk', debug ? 'debug' : 'release', debug ? 'app-debug.apk' : 'app-release.apk');
if (!fs.existsSync(apk)) die(`APK 없음: ${apk}`);
if (debug) {
  console.log(apk);
} else {
  const buf = fs.readFileSync(apk);
  fs.writeFileSync(path.join(out, 'csm.apk'), buf);
  fs.writeFileSync(path.join(out, 'csm.json'), JSON.stringify({ version, code, size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), at: now.getTime() }, null, 2));
  console.log(`${path.join(out, 'csm.apk')} · ${version} · ${(buf.length / 1024 / 1024).toFixed(1)}MB`);
}
