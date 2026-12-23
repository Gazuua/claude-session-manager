package io.github.gazuua.csm;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.HapticFeedbackConstants;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONObject;

/**
 * 화면 (SPEC 14.14): 대시보드를 그대로 보여 준다 (WebView · 화면은 PC 의 데몬이 내보내는 것 — 화면을 고쳐도 앱은 그대로)
 * - 대시보드 주소만 안에서 연다 · 그 밖의 주소(claude.ai · 앱 주소 intent: · claude:)는 그 앱 · 브라우저로 넘긴다
 * - 화면에 window.csmApp 을 준다 (Bridge): 이 기기 알림 켜기 · 끄기 · 권한 · 테마 · 못 닿을 때 다시 · 앱 안 업데이트
 * - 못 닿으면 assets/offline.html (Tailscale 꺼짐 · PC에 못 닿음 · 다시)
 * - 뒤로: 화면의 열린 창을 먼저 닫고(window.csmBack) → 앞 화면 → 앱을 뒤로 보낸다
 * - 안 보이는 동안은 화면을 멈춘다 (onStop · 다시 보이면 onStart) · 다크 모드가 바뀌어도 다시 만들지 않는다 (onConfigurationChanged)
 */
public class MainActivity extends Activity {
    static final String EXTRA_HASH = "hash";
    private static final String OFFLINE = "file:///android_asset/offline.html";
    private static final int BG_LIGHT = 0xFFFFFFFF, BG_DARK = 0xFF1B1B1E; // 화면의 종이 (web/tone.css --paper · res/values/colors.xml 의 bg 와 같다 · 디자인 v4: 위 띠 · 아래 탭도 같은 면)
    private static final int REQ_NOTIFY = 1;
    private static final String RESUME_JS = "(function(){try{return !!(window.csmResume&&window.csmResume())}catch(e){return false}})()";

    private FrameLayout root;
    private WebView web;
    private boolean night; // 시스템 다크 모드 (마지막으로 본 값)
    private boolean visible; // 보이는 중 (onStart ~ onStop)
    private boolean reopen; // 화면을 그리는 프로세스가 죽어 새 WebView 로 바꿨다 — 보일 때 다시 연다

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().setDecorFitsSystemWindows(false);
        root = new FrameLayout(this);
        makeWeb();
        setContentView(root);
        // 상태 표시줄 · 아래 줄 · 자판만큼 안으로 (그 뒤는 바탕색)
        root.setOnApplyWindowInsetsListener((v, in) -> {
            Insets b = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            v.setPadding(b.left, b.top, b.right, b.bottom);
            return WindowInsets.CONSUMED;
        });
        night = nightOf(getResources().getConfiguration());
        applyTheme(night);

        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        if (Prefs.enabled(this)) LinkService.start(this);
        if (saved == null || web.restoreState(saved) == null) open(getIntent());
    }

    /** 화면(WebView)을 만들어 붙인다 — 처음 · 그리는 프로세스가 죽은 뒤 */
    @SuppressLint("SetJavaScriptEnabled")
    private void makeWeb() {
        web = new WebView(this);
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100); // 폰의 글자 크기 설정으로 화면이 틀어지지 않게 (크롬에서 보던 것과 같게)
        s.setUserAgentString(s.getUserAgentString() + " CSMApp/" + BuildConfig.VERSION_NAME);
        web.addJavascriptInterface(new Bridge(), "csmApp");
        web.setWebViewClient(new Client());
        // 내려받기(앱 새 버전 · /apk)는 브라우저에 맡긴다
        web.setDownloadListener((url, ua, cd, mime, len) -> external(Uri.parse(url)));
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        wake(); // 뒤에 있다 온 것이면 멈춘 화면을 먼저 깨운다 (onStart 보다 먼저 올 수 있다 — 아래 csmResume 이 멈춘 채로 돌지 않게)
        open(intent);
    }

    /**
     * 안 보이는 동안은 화면을 멈춘다 (리뷰 2026-12-02): 상시 연결 서비스가 프로세스를 붙잡아서 뒤로 가도 대시보드가 5초마다 상태를 읽었다
     * (폰 배터리 · 데이터 · 데몬은 누가 보는 줄 알고 PC 의 프로세스 표를 계속 읽었다). 다시 보이면 화면이 바로 한 번 읽는다 (visibilitychange)
     * pauseTimers 는 이 프로세스의 모든 WebView 에 걸린다 — 화면은 이것 하나
     */
    @Override
    protected void onStart() {
        super.onStart();
        wake();
        visible = true;
        if (reopen) {
            reopen = false;
            open(getIntent());
        }
    }

    @Override
    protected void onStop() {
        visible = false;
        web.onPause();
        web.pauseTimers();
        super.onStop();
    }

    private void wake() {
        web.resumeTimers();
        web.onResume();
    }

    /**
     * 다크 모드가 바뀜 (configChanges uiMode — 다시 만들면 대시보드를 새로 받느라 화면이 비고 열린 창 · 스크롤이 사라졌다 · 리뷰 2026-12-02)
     * 대시보드는 스스로 따라간다: WebView 가 이 테마의 isLightTheme 로 prefers-color-scheme 을 다시 정하고 →
     * web/theme.js 가 시스템 테마를 쓰는 중이면 칠하고 csmApp.theme 으로 막대 색까지 (저장한 테마면 그대로)
     * 그 밖의 화면(못 닿을 때 화면 · 주소 없음)은 여기서 바탕 · 막대를 맞춘다
     */
    @Override
    public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        boolean n = nightOf(c);
        if (n == night) return;
        night = n;
        getTheme().rebase(); // 다시 만들지 않으면 테마(isLightTheme)는 옛 값 그대로일 수 있다
        web.dispatchConfigurationChanged(c); // WebView 가 지금 테마로 다시 읽게 (시스템이 보내는 것과 순서가 어떻든)
        String at = web.getUrl();
        if (at == null || !Net.isServer(Uri.parse(at))) applyTheme(n);
    }

    private static boolean nightOf(Configuration c) {
        return (c.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onResume() {
        super.onResume();
        changed(); // 설정 화면에서 돌아옴 (알림 권한 · 배터리 제한이 바뀌었을 수 있다)
    }

    /**
     * 대시보드의 그 화면을 연다 (알림에서 오면 #log 같은 탭 · #settings/push 같은 설정의 항목)
     * 이미 떠 있는 대시보드는 다시 받지 않는다 (FINDINGS 10.61 — 전에는 열 때마다 화면 파일 전체를 받느라 그동안 빈 화면이었다):
     * 화면이 「그대로 써도 된다」고 답할 때만 (window.csmResume · 그린 적이 있고 화면 파일이 그대로) — 그때는 탭만 옮긴다 (같은 문서 → 화면만 바뀐다)
     * 답이 없거나 아니라고 하면 (못 그린 화면 · 옛 화면 파일 · 옛 대시보드) 새로 받는다
     */
    private void open(Intent intent) {
        if (Net.SERVER.isEmpty()) {
            web.loadUrl(OFFLINE);
            return;
        }
        String h = intent == null ? null : intent.getStringExtra(EXTRA_HASH);
        final String hash = h != null && h.matches("#[a-z]+(/[a-z]+)?") ? h : "";
        final String url = Net.SERVER + "/" + hash;
        String at = web.getUrl();
        if (at == null || !Net.isServer(Uri.parse(at))) {
            web.loadUrl(url); // 처음 · 못 닿을 때 화면
            return;
        }
        web.evaluateJavascript(RESUME_JS, v -> {
            if (!"true".equals(v) || !hash.isEmpty()) web.loadUrl(url);
        });
    }

    private void applyTheme(boolean dark) {
        int bg = dark ? BG_DARK : BG_LIGHT;
        root.setBackgroundColor(bg);
        web.setBackgroundColor(bg);
        WindowInsetsController c = getWindow().getInsetsController();
        if (c != null) {
            int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            c.setSystemBarsAppearance(dark ? 0 : light, light);
        }
    }

    /** 화면에 알린다: 앱 상태가 바뀌었다 (권한 · 연결) */
    private void changed() {
        if (web != null) web.evaluateJavascript("window.csmAppChanged&&window.csmAppChanged()", null);
    }

    private void back() {
        // 못 닿을 때 화면에서는 앞으로 돌아가지 않는다 (앞 화면 = 못 연 대시보드 — 또 못 열고 여기로 온다)
        String at = web.getUrl();
        if (at != null && at.startsWith(OFFLINE)) {
            moveTaskToBack(true);
            return;
        }
        web.evaluateJavascript("(function(){try{return !!(window.csmBack&&window.csmBack())}catch(e){return false}})()", v -> {
            if ("true".equals(v)) return;
            if (web.canGoBack()) web.goBack();
            else moveTaskToBack(true);
        });
    }

    @Override
    @SuppressWarnings("deprecation")
    @SuppressLint("GestureBackNavigation")
    public void onBackPressed() {
        back(); // 안드로이드 12 까지 (13 부터는 위의 OnBackInvokedCallback)
    }

    /** 대시보드 밖의 주소: 앱 주소(intent: · claude:)는 그 앱으로 · 나머지는 브라우저로 */
    private boolean external(Uri u) {
        try {
            if ("intent".equals(u.getScheme())) {
                Intent i = Intent.parseUri(u.toString(), Intent.URI_INTENT_SCHEME);
                i.addCategory(Intent.CATEGORY_BROWSABLE);
                i.setComponent(null);
                i.setSelector(null);
                try {
                    startActivity(i);
                } catch (ActivityNotFoundException e) {
                    String fb = i.getStringExtra("browser_fallback_url");
                    if (fb != null) startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(fb)));
                }
            } else {
                startActivity(new Intent(Intent.ACTION_VIEW, u));
            }
        } catch (Exception e) {
            // 열 앱이 없다
        }
        return true;
    }

    private boolean notifyOk() {
        return getSystemService(NotificationManager.class).areNotificationsEnabled();
    }

    private boolean batteryOk() {
        return getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(getPackageName());
    }

    /** 알림 권한: 물을 수 있으면 묻고 · 다시 못 묻게 됐으면 이 앱의 알림 설정을 연다 */
    private void askNotify() {
        if (notifyOk()) return;
        boolean canAsk = Build.VERSION.SDK_INT >= 33 && (!Prefs.asked(this) || shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS));
        if (canAsk) {
            Prefs.setAsked(this);
            requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFY);
        } else {
            try {
                startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
            } catch (Exception e) {
                // 설정 화면이 없다
            }
        }
    }

    /** 배터리 제한 풀기 (뒤에서도 연결이 끊기지 않게): 안드로이드의 확인 창 */
    @SuppressLint("BatteryLife")
    private void askBattery() {
        if (batteryOk()) return;
        try {
            startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName())));
        } catch (Exception e) {
            try {
                startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
            } catch (Exception e2) {
                // 설정 화면이 없다
            }
        }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        super.onRequestPermissionsResult(code, perms, results);
        if (code == REQ_NOTIFY) {
            askBattery(); // 알림 권한을 답한 다음에 배터리 제한을 묻는다 (창이 겹치지 않게)
            changed();
        }
    }

    private final class Client extends WebViewClient {
        private boolean wasOffline;

        /**
         * 화면을 그리는 프로세스가 죽었다 (메모리 부족 · 오류) — 받지 않으면 안드로이드가 앱째 끝낸다: 상시 연결 서비스도 같은 프로세스라 알림까지 끊긴다 (2026-12-22 리뷰 · v1.2.9)
         * 죽은 WebView 는 다시 못 쓴다 → 버리고 새로 만든다 · 보이는 중이면 바로 · 아니면 다시 보일 때 연다
         */
        @Override
        public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            if (v == web) {
                root.removeView(v);
                makeWeb();
                applyTheme(night);
                if (visible) open(getIntent());
                else reopen = true;
            }
            v.destroy();
            return true;
        }

        @Override
        public void onPageFinished(WebView v, String url) {
            if (url != null && url.startsWith(OFFLINE)) {
                wasOffline = true;
            } else if (wasOffline && url != null && Net.isServer(Uri.parse(url))) {
                wasOffline = false;
                v.clearHistory(); // 못 닿을 때 화면을 뒤로 단추의 길에서 뺀다
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (Net.isServer(u) || OFFLINE.equals(u.toString())) return false;
            return external(u);
        }

        @Override
        public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (r.isForMainFrame() && Net.isServer(r.getUrl())) v.loadUrl(OFFLINE); // Tailscale 꺼짐 · PC 꺼짐
        }

        @Override
        public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse res) {
            // tailscale serve 가 데몬에 못 닿으면 502 를 준다
            if (r.isForMainFrame() && Net.isServer(r.getUrl()) && res.getStatusCode() >= 500) v.loadUrl(OFFLINE);
        }
    }

    /** 화면이 부르는 것 (window.csmApp) — 대시보드 주소와 앱 안의 offline.html 만 이 화면에 뜬다 */
    private final class Bridge {
        @JavascriptInterface
        public String id() {
            return Prefs.id(MainActivity.this);
        }

        @JavascriptInterface
        public String version() {
            return BuildConfig.VERSION_NAME;
        }

        /** 폰 설정의 글자 크기 (1.0 = 기본 · 2026-12-07 · hyper_hq 85574493 과 같은 길): WebView 확대는 위에서 100 으로 끄고,
         *  화면이 이 배율을 글자 토큰에 곱한다 (web/theme.js → --fs-k) — 칸 폭 · 줄바꿈 기준이 커진 글자를 알고 그린다 */
        @JavascriptInterface
        public float fontScale() {
            return getResources().getConfiguration().fontScale;
        }

        /** 버전 번호 (versionCode = 1,000,000 + M×1000 + m) — 새 버전인지는 이것으로 견준다 */
        @JavascriptInterface
        public int code() {
            return BuildConfig.VERSION_CODE;
        }

        /** { enabled: 이 기기 알림을 켰나 · notify: 알림 권한 · battery: 배터리 제한을 풀었나 } */
        @JavascriptInterface
        public String state() {
            try {
                return new JSONObject().put("enabled", Prefs.enabled(MainActivity.this)).put("notify", notifyOk()).put("battery", batteryOk()).toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        /** 이 기기 알림 켜기: 연결을 걸고 · 알림 권한 → 배터리 제한 순서로 묻는다 */
        @JavascriptInterface
        public void enable() {
            Prefs.setEnabled(MainActivity.this, true); // 화면이 바로 다시 물어도 켜진 것으로 보이게 (아래는 화면 스레드에서)
            runOnUiThread(() -> {
                LinkService.start(MainActivity.this);
                if (!notifyOk()) askNotify();
                else askBattery();
                changed();
            });
        }

        @JavascriptInterface
        public void disable() {
            Prefs.setEnabled(MainActivity.this, false);
            runOnUiThread(() -> {
                LinkService.stop(MainActivity.this);
                changed();
            });
        }

        @JavascriptInterface
        public void permit() {
            runOnUiThread(MainActivity.this::askNotify);
        }

        @JavascriptInterface
        public void battery() {
            runOnUiThread(MainActivity.this::askBattery);
        }

        /** 화면 테마 (light · dark) → 상태 표시줄 · 아래 줄의 바탕과 글자 색 */
        @JavascriptInterface
        public void theme(String t) {
            runOnUiThread(() -> applyTheme("dark".equals(t)));
        }

        /** 못 닿을 때 화면이 묻는다: ts = Tailscale 꺼짐 · ok = 상시 연결이 닿아 있다 · pc = 그 밖 */
        @JavascriptInterface
        public String net() {
            if (!Net.tailscaleOn(MainActivity.this)) return "ts";
            return "ok".equals(LinkService.state) ? "ok" : "pc";
        }

        /** 앱 안 업데이트: 새 버전을 직접 받아 설치기에 넘긴다 (Updater) — 진행은 window.csmAppUpdate({ state, pct, why }) 로 알린다 */
        @JavascriptInterface
        public void update() {
            Updater.start(MainActivity.this, (state, pct, why) -> runOnUiThread(() -> {
                try {
                    String j = new JSONObject().put("state", state).put("pct", pct).put("why", why == null ? "" : why).toString();
                    web.evaluateJavascript("window.csmAppUpdate&&window.csmAppUpdate(" + j + ")", null);
                } catch (Exception e) {
                    // 화면이 없다
                }
            }));
        }

        @JavascriptInterface
        public void retry() {
            runOnUiThread(() -> open(getIntent()));
        }

        /** 손끝 알림 (v1.2.5 ~): 화면이 길게 누름을 받았다 (세션 줄을 길게 눌러 고르기 · SPEC 12.8) — 기기의 터치 진동 설정을 따른다 (권한이 필요 없다) */
        @JavascriptInterface
        public void haptic() {
            runOnUiThread(() -> web.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS));
        }
    }
}
