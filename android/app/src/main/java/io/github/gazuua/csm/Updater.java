package io.github.gazuua.csm;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * 앱 안 업데이트 (SPEC 14.14): 대시보드의 앱 파일(GET /apk)을 앱이 직접 받아 안드로이드의 설치기에 넘긴다
 * - 브라우저를 거치지 않는다 (내려받은 파일을 찾아 누르는 일이 없다) · 받은 것은 설치기의 임시 자리에만 둔다
 * - 같은 서명 열쇠로 만든 것만 깔린다 (안드로이드가 확인한다) · 받는 길은 대시보드와 같은 tailnet · 같은 신원
 * - 처음 한 번은 안드로이드가 확인 창을 띄운다 (출처 허용 · 설치). 이 앱이 깐 버전부터는 확인 없이 덮어 깔릴 수 있다
 * - 설치가 되면 안드로이드가 앱을 끄고 새 버전으로 바꾼다 (상시 연결은 BootReceiver 가 다시 건다)
 * - 설치기에 넘긴 뒤 2분 안에 결과가 없으면 실패로 푼다 (앱이 뒤에 있으면 안드로이드가 확인 창을 조용히 막는다 — 그러면 다시 받을 수 없었다 · 리뷰 2026-12-02)
 * - 결과는 지금 설치 세션의 것만 받는다 (세션 id) — 2분 감시가 푼 뒤 다시 받으면 세션이 둘일 수 있다 · 옛 세션의 늦은 결과는 버린다
 */
final class Updater {
    private Updater() {}

    interface Listener {
        /** state: down(받는 중 · pct) · install(설치기에 넘김) · fail(why) */
        void on(String state, int pct, String why);
    }

    private static final long MAX_BYTES = 64L * 1024 * 1024;
    private static final long RESULT_WAIT_MS = 2 * 60_000; // 설치기에 넘긴 뒤 결과를 기다리는 시간
    private static volatile boolean busy;
    private static volatile int waiting = -1; // 지금 설치 세션 (만든 때부터 결과까지 · 만들기 전이면 -1)
    private static volatile Listener listener;

    static boolean busy() {
        return busy;
    }

    /**
     * 결과를 화면으로 (UpdateReceiver · 받기 실패 · 2분 감시) — sid 가 지금 설치 세션일 때만 (만들기 전의 실패는 -1)
     * 옛 세션의 늦은 결과(확인 창에서 취소 등)가 다시 받는 중인 것을 풀고 「취소」를 띄우지 않게 (리뷰 2026-12-02 2차)
     */
    static void report(int sid, String state, String why) {
        synchronized (Updater.class) {
            if (sid != waiting) return;
            if ("fail".equals(state)) {
                busy = false;
                waiting = -1;
            }
        }
        Listener l = listener;
        if (l != null) l.on(state, 0, why);
    }

    static void start(Context ctx, Listener l) {
        synchronized (Updater.class) {
            if (busy) return;
            busy = true;
            waiting = -1;
        }
        listener = l;
        final Context app = ctx.getApplicationContext();
        new Thread(() -> run(app), "csm-update").start();
    }

    private static void run(Context app) {
        PackageInstaller pi = app.getPackageManager().getPackageInstaller();
        int id = -1;
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(Net.SERVER + "/apk").openConnection();
            c.setConnectTimeout(15_000);
            c.setReadTimeout(30_000);
            c.setUseCaches(false);
            int code = c.getResponseCode();
            if (code != 200) throw new IllegalStateException("http " + code);
            long len = c.getContentLengthLong();
            if (len > MAX_BYTES) throw new IllegalStateException("size");
            PackageInstaller.SessionParams p = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            p.setAppPackageName(app.getPackageName());
            if (len > 0) p.setSize(len);
            // 이 앱이 깐 버전 위에 덮을 때는 확인 창 없이 (안 되는 조건이면 안드로이드가 확인 창을 띄운다)
            if (Build.VERSION.SDK_INT >= 31) p.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
            id = pi.createSession(p);
            waiting = id;
            try (PackageInstaller.Session s = pi.openSession(id)) {
                try (InputStream in = c.getInputStream(); OutputStream out = s.openWrite("csm.apk", 0, len > 0 ? len : -1)) {
                    byte[] buf = new byte[64 * 1024];
                    long got = 0;
                    int last = -1;
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        got += n;
                        if (got > MAX_BYTES) throw new IllegalStateException("size");
                        int pct = len > 0 ? (int) (got * 100 / len) : 0;
                        if (pct != last) {
                            last = pct;
                            Listener l = listener;
                            if (l != null) l.on("down", pct, null);
                        }
                    }
                    s.fsync(out);
                }
                // 어느 세션의 결과인지 싣는다 (설치기도 채우지만 이것이 남는다 — 받는 쪽이 지금 세션과 견준다)
                Intent done = new Intent(app, UpdateReceiver.class).setPackage(app.getPackageName()).putExtra(PackageInstaller.EXTRA_SESSION_ID, id);
                // 설치기가 결과를 채워 보낸다 → 바꿀 수 있는 것이어야 한다 (받는 쪽은 이 앱 안의 UpdateReceiver 하나)
                PendingIntent cb = PendingIntent.getBroadcast(app, id, done, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
                // 「설치 중」은 넘기기 전에 (결과가 먼저 와도 실패 뒤에 「설치 중」이 남지 않게)
                Listener l = listener;
                if (l != null) l.on("install", 100, null);
                s.commit(cb.getIntentSender());
            }
            final int sid = id;
            new Handler(Looper.getMainLooper()).postDelayed(() -> report(sid, "fail", "확인 창"), RESULT_WAIT_MS); // 그 세션을 아직 기다리면
        } catch (Exception e) {
            if (id >= 0) {
                try {
                    pi.abandonSession(id);
                } catch (Exception e2) {
                    // 이미 닫힘
                }
            }
            String m = e.getMessage();
            report(id, "fail", m != null && m.startsWith("http ") ? m : "size".equals(m) ? "크기" : "받기");
        } finally {
            if (c != null) c.disconnect();
        }
    }
}
