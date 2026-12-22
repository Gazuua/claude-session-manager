package io.github.gazuua.csm;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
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
 * - 못 닿으면 2 · 4 · 8 … 300초 뒤에 다시 · 네트워크가 바뀌거나(Tailscale 을 켠 순간) 화면을 켜거나 앱을 열면 바로 · 짧은 간격부터 다시 (poke)
 * - 폰이 자는 동안에도 다시 붙게: 짧은 다시 시도(16초까지)는 깨어 있는 채로 · 긴 것은 알람이 깨운다 (자는 폰에서는 기다리는 시계가 멈춘다)
 *   걸어 둔 요청이 너무 오래 답이 없으면(자는 사이 연결이 죽음) 알람이 끊고 다시 건다
 * - 데몬은 이 요청이 걸려 있는지로 「앱이 붙어 있다」를 안다 — 끊겨 있으면 알림을 예비 길(브라우저 웹 푸시)로 보낸다
 * - Tailscale 은 켜져 있는데 5분 넘게 못 닿으면 「PC에 못 닿음」 알림 (데몬이 멈췄거나 PC 가 꺼짐)
 *   폰이 인터넷에 없는 동안은 세지 않는다 (PC 탓이 아니다 — 「연결 중」) · 닿으면 늘 지운다 (앞선 서비스가 띄운 것까지 · v1.2.2)
 *   「닿았다」는 답을 받아야 안다 — 다시 붙은 요청에는 데몬이 바로 답한다 (engine/applink.js)
 * 신원은 대시보드와 같다: tailscale serve 가 붙이는 Tailscale 로그인 (앱이 따로 갖는 열쇠 없음)
 */
public class LinkService extends Service implements Runnable {
    /** ok 연결됨 · ts Tailscale 꺼짐 · pc PC 에 못 닿음 · wait 연결 중 (처음 · 폰이 인터넷에 없음) · off 꺼짐 */
    static volatile String state = "off";

    private static final int WAIT_SEC = 600; // 깨우는 횟수를 줄인다 (v1.2.8 · 전에는 240 · 데몬 상한 600 · 옛 데몬은 280 에서 답한다)
    private static final long DOWN_MS = 5 * 60_000L;
    private static final long MAX_BACKOFF_MS = 300_000L;
    private static final long FAR_AFTER_MS = 60 * 60_000L, FAR_BACKOFF_MS = 900_000L; // 한 시간 넘게 못 닿으면 (밤에 PC 를 껐다) 더 뜸하게 — 화면을 켜거나 네트워크가 바뀌면 바로 다시 붙는다
    private static final long AWAKE_BACKOFF_MS = 16_000L; // 여기까지는 깨어 있는 채로 기다린다 (데몬을 다시 띄우는 몇 초)
    private static final String ACT_RETRY = "retry", ACT_WATCH = "watch";

    private final Object lock = new Object();
    private volatile boolean run;
    private volatile HttpURLConnection cur;
    private volatile long reqAt; // 걸어 둔 요청을 시작한 때 (elapsedRealtime · 0 = 없음)
    private volatile boolean poked; // 밖에서 깨웠다 (네트워크 · 화면 켜짐 · 앱 열기) → 기다리지 않고 · 짧은 간격부터 다시
    private ConnectivityManager.NetworkCallback netCb;
    private BroadcastReceiver awake;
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
                poke();
            }

            @Override
            public void onLost(Network n) {
                poke();
            }
        };
        try {
            // VPN(Tailscale) 까지 본다 — 켜고 끄는 순간에 바로 다시 붙게
            getSystemService(ConnectivityManager.class).registerNetworkCallback(new NetworkRequest.Builder().removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN).build(), netCb);
        } catch (Exception e) {
            netCb = null;
        }
        // 화면을 켰다 · 폰이 잠(Doze)에서 깼다 → 바로 다시 붙는다 (긴 다시 시도를 기다리는 동안 옛 상태가 남지 않게)
        awake = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent i) {
                poke();
            }
        };
        try {
            IntentFilter f = new IntentFilter(Intent.ACTION_SCREEN_ON);
            f.addAction(PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED);
            if (Build.VERSION.SDK_INT >= 33) registerReceiver(awake, f, Context.RECEIVER_NOT_EXPORTED);
            else registerReceiver(awake, f);
        } catch (Exception e) {
            awake = null;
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
        String a = intent == null ? null : intent.getAction();
        if (ACT_WATCH.equals(a)) {
            // 걸어 둔 요청이 기다릴 시간을 넘겼다 (폰이 자는 사이 연결이 죽음) → 끊으면 다시 건다
            final HttpURLConnection c = cur;
            long at = reqAt;
            if (c != null && at != 0 && SystemClock.elapsedRealtime() - at > (WAIT_SEC + 30) * 1000L) {
                wake.acquire(20_000);
                new Thread(c::disconnect).start();
            }
            return START_STICKY;
        }
        if (ACT_RETRY.equals(a)) {
            wake.acquire(20_000); // 다시 붙는 동안 깨어 있게
            wakeUp();
        } else {
            poke(); // 앱을 열었다
        }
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
        if (awake != null) {
            try {
                unregisterReceiver(awake);
            } catch (Exception e) {
                // 이미 풀림
            }
        }
        cancelAlarm(ACT_RETRY);
        cancelAlarm(ACT_WATCH);
        final HttpURLConnection c = cur;
        if (c != null) new Thread(c::disconnect).start(); // 걸어 둔 요청을 끊는다 (메인 스레드에서 네트워크를 건드리지 않게)
        wakeUp();
        Notices.down(this, false);
        super.onDestroy();
    }

    private PendingIntent alarmIntent(String action) {
        return PendingIntent.getService(this, ACT_RETRY.equals(action) ? 1 : 2, new Intent(this, LinkService.class).setAction(action), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** ms 뒤에 이 서비스를 깨운다 (폰이 자고 있어도 · 같은 action 의 앞 알람은 바뀐다) */
    private void alarm(String action, long ms) {
        try {
            getSystemService(AlarmManager.class).setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + ms, alarmIntent(action));
        } catch (Exception e) {
            // 알람을 못 걸면 폰이 깰 때 다시 붙는다
        }
    }

    private void cancelAlarm(String action) {
        try {
            getSystemService(AlarmManager.class).cancel(alarmIntent(action));
        } catch (Exception e) {
            // 걸린 알람이 없다
        }
    }

    private void wakeUp() {
        synchronized (lock) {
            lock.notifyAll();
        }
    }

    /** 밖에서 깨운다: 기다리던 다시 시도를 지금 · 다음 간격은 2초부터 */
    private void poke() {
        poked = true;
        wakeUp();
    }

    private void setState(String s) {
        if (!run) return;
        if (!s.equals(state)) {
            state = s;
            Notices.updateLink(this, s);
            // 닿았다 → 경고를 지운다 (downShown 은 이 서비스가 띄운 것만 안다 — 앱 업데이트 · 안드로이드가 서비스를 다시 띄운 뒤에는 앞선 것이 남았다)
            if ("ok".equals(s)) Notices.down(this, false);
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
            if ("ok".equals(s)) downShown = false;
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
        reqAt = SystemClock.elapsedRealtime();
        alarm(ACT_WATCH, (WAIT_SEC + 45) * 1000L);
        try {
            c.setConnectTimeout(15_000);
            c.setReadTimeout((WAIT_SEC + 30) * 1000);
            c.setUseCaches(false);
            c.setRequestProperty("Accept", "application/json");
            c.connect();
            // 붙었으면 요청을 보낼 1초만 깨어 있는다 (앞 답 뒤의 5초를 줄인다 · 참조를 세지 않는 잠금이라 시한이 바뀐다 · v1.2.8)
            if (wake.isHeld()) wake.acquire(1_000);
            int code = c.getResponseCode();
            if (code == 200) {
                String body;
                try (InputStream in = c.getInputStream()) {
                    body = read(in);
                }
                wake.acquire(5_000); // 알림을 띄우고 다음 요청이 붙을 때까지 (상한 · 붙으면 위에서 1초로)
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
            reqAt = 0;
            c.disconnect();
        }
    }

    @Override
    public void run() {
        String id = Prefs.id(this);
        long backoff = 0, failAt = 0;
        while (run) {
            boolean ok = false;
            try {
                ok = !Net.SERVER.isEmpty() && once(id);
            } catch (Exception e) {
                ok = false;
            }
            if (!run) break;
            if (ok) {
                if (backoff != 0) cancelAlarm(ACT_RETRY);
                backoff = 0;
                failAt = 0;
                continue;
            }
            boolean ts = Net.tailscaleOn(this);
            // 폰이 인터넷에 없으면 PC 탓이 아니다 → 「연결 중」 (5분 경고로 세지 않는다)
            setState(!ts ? "ts" : Net.online(this) ? "pc" : "wait");
            if (poked) {
                poked = false;
                backoff = 0;
            }
            long now = SystemClock.elapsedRealtime();
            if (failAt == 0) failAt = now;
            backoff = backoff == 0 ? 2_000 : Math.min(backoff * 2, now - failAt > FAR_AFTER_MS ? FAR_BACKOFF_MS : MAX_BACKOFF_MS);
            // 폰이 자면 아래의 기다림이 멈춘다 → 짧은 것은 깨어 있는 채로 · 긴 것은 알람으로
            // Tailscale 이 꺼져 있으면 깨어 있지도 · 깨우지도 않는다 (켜는 순간 네트워크 알림이 깨운다)
            // 길게 기다리기 전에는 잠금을 놓는다 — 알람이 잡은 20초를 다 채우면 못 닿는 밤 내내 5분마다 20초씩 깨어 있었다 (2026-12-22 리뷰 · v1.2.9)
            if (ts && backoff <= AWAKE_BACKOFF_MS) wake.acquire(backoff + 3_000);
            else {
                if (ts) alarm(ACT_RETRY, backoff);
                if (wake.isHeld()) wake.release();
            }
            synchronized (lock) {
                try {
                    if (!poked) lock.wait(backoff); // 그새 깨웠으면 기다리지 않는다 (놓친 notify)
                } catch (InterruptedException e) {
                    break;
                }
            }
        }
    }
}
