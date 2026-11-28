/* 서비스 워커 (SPEC 14.8 · 사용자 승인 2026-11-28): 폰 알림을 받아 띄우고 · 누르면 그 화면을 연다
 * 내용은 데몬이 이 기기 열쇠로 암호화해 보낸 것 (브라우저가 풀어서 준다) — 제목 · 한 줄 · 꼬리표 · 열 주소
 * 열 주소는 이 화면(./#…) 또는 그 세션의 Remote Control(claude.ai/code/session_…)만 연다
 * 화면 파일은 가로채지 않는다 (fetch 처리 없음 · 늘 서버의 최신 파일) */
var RC_RE = /^https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]+$/;

self.addEventListener('install', function () {
  self.skipWaiting();
});
self.addEventListener('activate', function (e) {
  e.waitUntil(self.clients.claim());
});

self.addEventListener('push', function (e) {
  var d = {};
  try {
    d = e.data ? e.data.json() : {};
  } catch (err) {
    d = {};
  }
  var title = typeof d.title === 'string' && d.title ? d.title.slice(0, 80) : '세션 매니저';
  var tag = typeof d.tag === 'string' && d.tag ? d.tag.slice(0, 80) : undefined;
  e.waitUntil(
    self.registration.showNotification(title, {
      body: typeof d.body === 'string' ? d.body.slice(0, 200) : '',
      tag: tag,
      renotify: !!tag, // 같은 꼬리표가 바뀌어도 다시 울린다
      icon: 'icon-192.png',
      badge: 'badge-96.png',
      lang: 'ko',
      timestamp: Number(d.t) || Date.now(),
      data: { url: typeof d.url === 'string' ? d.url : './' },
    }),
  );
});

/* 안드로이드는 Remote Control 을 Claude 앱으로 (사용자 요청 2026-11-28 · SPEC 14.8)
 * 크롬은 알림에서 연 https 주소를 앱에 넘기지 않고 제 탭에서 연다 → 앱을 콕 집은 intent 주소로 연다
 * 앱(com.anthropic.claude)은 claude.ai 링크를 받는다 (claude.ai/.well-known/assetlinks.json) · 앱이 없거나 못 받으면 크롬이 그 주소를 연다 */
var ANDROID = /Android/i.test((self.navigator && self.navigator.userAgent) || '');
function appIntent(rc) {
  return 'intent://' + rc.slice(8) + '#Intent;scheme=https;package=com.anthropic.claude;S.browser_fallback_url=' + encodeURIComponent(rc) + ';end';
}

/** 열 주소: Remote Control 이면 그대로 · 아니면 이 화면 안의 #탭만 */
function target(raw) {
  if (RC_RE.test(raw)) return raw;
  var hash = /^\.\/#[a-z]+$/.test(raw) ? raw.slice(2) : ''; // './#settings' → '#settings' (slice(1) 이면 '//#settings' 로 깨졌다)
  return new URL(`./${hash}`, self.registration.scope).href;
}

self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var url = target((e.notification.data && e.notification.data.url) || './');
  e.waitUntil(
    (async function () {
      if (url.indexOf(self.registration.scope) === 0) {
        // 이미 열린 화면이 있으면 그것을 앞으로 (새 창을 늘리지 않게)
        var list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (var i = 0; i < list.length; i++) {
          if (list[i].url.indexOf(self.registration.scope) === 0) {
            await list[i].focus();
            if (list[i].navigate) await list[i].navigate(url).catch(function () {});
            return;
          }
        }
      } else if (ANDROID) {
        try {
          await self.clients.openWindow(appIntent(url));
          return;
        } catch (err) {
          // 크롬이 intent 주소를 거절하면 전처럼 그 주소로
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});

/* 구독이 바뀌면 (브라우저가 열쇠를 바꿈 · Firefox) 새 구독을 서버에 알린다 — 이름은 그대로 두려고 보내지 않는다 */
self.addEventListener('pushsubscriptionchange', function (e) {
  var opts = e.oldSubscription ? e.oldSubscription.options : null;
  if (!opts) return;
  e.waitUntil(
    self.registration.pushManager.subscribe(opts).then(function (sub) {
      var j = sub.toJSON();
      return fetch('api/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSM-Request': '1' },
        body: JSON.stringify({ action: 'subscribe', subscription: { endpoint: j.endpoint, keys: j.keys } }),
        credentials: 'same-origin',
      });
    }),
  );
});
