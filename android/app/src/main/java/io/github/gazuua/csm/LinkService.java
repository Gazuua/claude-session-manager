package io.github.gazuua.csm;

import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;

/**
 * 상시 연결 (SPEC 14.14): tailnet 으로 데몬에 요청 하나를 길게 걸어 둔다 (GET /api/app/poll)
 * - 알릴 것이 생기면 데몬이 그 요청에 답한다 → 알림을 띄우고 곧 다음 요청 (ack = 거기까지 받음)
 * - 못 닿으면 2 · 4 · 8 … 60초 뒤에 다시 · 네트워크가 바뀌면 바로 (Tailscale 을 켠 순간)
 * - 데몬은 이 요청이 걸려 있는지로 「앱이 붙어 있다」를 안다 — 끊겨 있으면 알림을 예비 길(브라우저 웹 푸시)로 보낸다
 * - Tailscale 은 켜져 있는데 5분 넘게 못 닿으면 「PC에 못 닿음」 알림 (데몬이 멈췄거나 PC 가 꺼짐)
 * 신원은 대시보드와 같다: tailscale serve 가 붙이는 Tailscale 로그인 (앱이 따로 갖는 열쇠 없음)
 */
public class LinkService extends Service implements Runnable {
    /** ok 연결됨 · ts Tailscale 꺼짐 · pc PC 에 못 닿음 · wait 연결 중 · off 꺼짐 */
    static volatile String state = "off";

    private static final int WAIT_SEC = 240;
    private static final long DOWN_MS = 5 * 60_000L;

    private final Object lock = new Object();
    private volatile boolean run;
    private volatile HttpURLConnection cur;
    private ConnectivityManager.NetworkCallback netCb;
    private PowerManager.WakeLock wake;
    private long badSince;
    private boolean downShown;

    static void start(Context c) {
        try {
            c.startForegroundService(new Intent(c, LinkService.class));
        } catch (Exception e) {
            // 뒤에서 띄울 수 없는 때 (배터리 제한) — 앱을 열면 다시 건다
        }
    }

    static void stop(Context c) {
        c.stopService(new Intent(c, LinkService.class));
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        Notices.channels(this);
        state = "wait";
        try {
            if (Build.VERSION.SDK_INT >= 34) startForeground(Notices.LINK_ID, Notices.link(this, state), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            else startForeground(Notices.LINK_ID, Notices.link(this, state));
        } catch (Exception e) {
            // 앞에 세울 수 없으면 그냥 돈다 (안드로이드가 곧 멈출 수 있다 — 앱을 열면 다시)
        }
        wake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "csm:link");
        wake.setReferenceCounted(false);
        netCb = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(Network n) {
                wakeUp();
            }

            @Override
            public void onLost(Network n) {
                wakeUp();
            }
        };
        try {
            // VPN(Tailscale) 까지 본다 — 켜고 끄는 순간에 바로 다시 붙게
            getSystemService(ConnectivityManager.class).registerNetworkCallback(new NetworkRequest.Builder().removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN).build(), netCb);
        } catch (Exception e) {
            netCb = null;
        }
        run = true;
        new Thread(this, "csm-link").start();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (!Prefs.enabled(this)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        wakeUp();
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        run = false;
        state = "off";
        if (netCb != null) {
            try {
                getSystemService(ConnectivityManager.class).unregisterNetworkCallback(netCb);
            } catch (Exception e) {
                // 이미 풀림
            }
        }
        final HttpURLConnection c = cur;
        if (c != null) new Thread(c::disconnect).start(); // 걸어 둔 요청을 끊는다 (메인 스레드에서 네트워크를 건드리지 않게)
        wakeUp();
        Notices.down(this, false);
        super.onDestroy();
    }

    private void wakeUp() {
        synchronized (lock) {
            lock.notifyAll();
        }
    }

    private void setState(String s) {
        if (!run) return;
        if (!s.equals(state)) {
            state = s;
            Notices.updateLink(this, s);
        }
        long now = SystemClock.elapsedRealtime();
        if ("pc".equals(s)) {
            if (badSince == 0) badSince = now;
            if (!downShown && now - badSince >= DOWN_MS) {
                downShown = true;
                Notices.down(this, true);
            }
        } else {
            badSince = 0;
            if ("ok".equals(s) && downShown) {
                downShown = false;
                Notices.down(this, false);
            }
        }
    }

    private static String read(InputStream in) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int n;
        while ((n = in.read(buf)) > 0) {
            out.write(buf, 0, n);
            if (out.size() > 256 * 1024) break;
        }
        return out.toString(StandardCharsets.UTF_8.name());
    }

    /** 요청 한 번 → 받았으면 true (다음 요청을 바로) · 못 닿았으면 false · 기기가 빠졌으면 스스로 끈다 */
    private boolean once(String id) throws Exception {
        long ack = Prefs.ack(this);
        HttpURLConnection c = (HttpURLConnection) new URL(Net.SERVER + "/api/app/poll?id=" + id + "&ack=" + ack + "&wait=" + WAIT_SEC).openConnection();
        cur = c;
        try {
            c.setConnectTimeout(15_000);
            c.setReadTimeout((WAIT_SEC + 30) * 1000);
            c.setUseCaches(false);
            c.setRequestProperty("Accept", "application/json");
            int code = c.getResponseCode();
            if (code == 200) {
                String body;
                try (InputStream in = c.getInputStream()) {
                    body = read(in);
                }
                wake.acquire(10_000); // 알림을 다 띄울 때까지 깨어 있게
                JSONObject j = new JSONObject(body);
                setState("ok");
                JSONArray ns = j.optJSONArray("notices");
                for (int i = 0; ns != null && i < ns.length(); i++) {
                    JSONObject n = ns.optJSONObject(i);
                    if (n != null) Notices.show(this, n);
                }
                JSONArray as = j.optJSONArray("asking");
                if (as != null) {
                    Set<String> asking = new HashSet<>();
                    for (int i = 0; i < as.length(); i++) asking.add(as.optString(i));
                    Notices.syncAsking(this, asking);
                }
                long seq = j.optLong("seq", ack);
                if (seq > ack) Prefs.setAck(this, seq);
                return true;
            }
            if (code == 404) {
                String err = "";
                try (InputStream in = c.getErrorStream()) {
                    if (in != null) err = new JSONObject(read(in)).optString("error", "");
                } catch (Exception e) {
                    // 본문이 없거나 JSON 이 아니다
                }
                if ("device".equals(err)) {
                    // 대시보드에서 이 기기를 뺐다 → 알림을 끈다
                    Prefs.setEnabled(this, false);
                    run = false;
                    stopSelf();
                }
            }
            return false;
        } finally {
            cur = null;
            c.disconnect();
        }
    }

    @Override
    public void run() {
        String id = Prefs.id(this);
        long backoff = 0;
        while (run) {
            boolean ok = false;
            try {
                ok = !Net.SERVER.isEmpty() && once(id);
            } catch (Exception e) {
                ok = false;
            }
            if (!run) break;
            if (ok) {
                backoff = 0;
                continue;
            }
            setState(Net.tailscaleOn(this) ? "pc" : "ts");
            backoff = backoff == 0 ? 2_000 : Math.min(backoff * 2, 60_000);
            synchronized (lock) {
                try {
                    lock.wait(backoff);
                } catch (InterruptedException e) {
                    break;
                }
            }
        }
    }
}
