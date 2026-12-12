package io.github.gazuua.csm;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.service.notification.StatusBarNotification;

import org.json.JSONObject;

import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 알림 띄우기 (SPEC 14.14) — 묶음은 대시보드 설정과 같은 이름 (답 대기 · 모델 전환 · 사용량 · 경고) + 연결
 * 누르면: Remote Control 주소는 Claude 앱의 그 세션(claude://code/session_…) · 그 밖에는 대시보드의 그 화면 (탭 · 설정의 항목까지 — ./#log · ./#settings/push)
 * 묶음(채널)의 이름은 같은 id 로 다시 만들면 바뀐다 (소리 · 진동 같은 폰 설정은 그대로) — v1.2.1: 모드 전환 → 모델 전환
 */
final class Notices {
    private Notices() {}

    static final int LINK_ID = 1; // 상시 연결 알림 (늘 떠 있는 것)
    private static final int NOTE_ID = 2; // 그 밖의 알림은 꼬리표(tag)로 나눈다
    private static final String DOWN_TAG = "link:down";
    private static final String CH_ASK = "ask", CH_MODE = "mode", CH_USAGE = "usage", CH_WARN = "warn", CH_LINK = "link";
    private static final Pattern RC = Pattern.compile("^https://claude\\.ai/code/(session_[A-Za-z0-9]{8,64})$");
    private static final Pattern TAB = Pattern.compile("^\\./(#[a-z]+(?:/[a-z]+)?)$");
    private static final String CLAUDE = "com.anthropic.claude";

    static void channels(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel(CH_ASK, "답 대기", NotificationManager.IMPORTANCE_HIGH));
        nm.createNotificationChannel(new NotificationChannel(CH_MODE, "모델 전환", NotificationManager.IMPORTANCE_DEFAULT));
        nm.createNotificationChannel(new NotificationChannel(CH_USAGE, "사용량", NotificationManager.IMPORTANCE_DEFAULT));
        nm.createNotificationChannel(new NotificationChannel(CH_WARN, "경고", NotificationManager.IMPORTANCE_DEFAULT));
        NotificationChannel link = new NotificationChannel(CH_LINK, "연결", NotificationManager.IMPORTANCE_LOW);
        link.setShowBadge(false);
        nm.createNotificationChannel(link);
    }

    private static String channelOf(String g) {
        if ("ask".equals(g) || "test".equals(g)) return CH_ASK;
        if ("mode".equals(g)) return CH_MODE;
        if ("usage".equals(g)) return CH_USAGE;
        return CH_WARN;
    }

    /** 대시보드의 그 화면 (#sessions · #log · #settings · #settings/push) */
    private static PendingIntent dash(Context c, String hash, int code) {
        Intent i = new Intent(c, MainActivity.class).putExtra(MainActivity.EXTRA_HASH, hash).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Claude 앱의 그 세션 (앱이 없으면 null) */
    private static PendingIntent claude(Context c, String session, int code) {
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("claude://code/" + session)).setPackage(CLAUDE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        if (i.resolveActivity(c.getPackageManager()) == null) return null;
        return PendingIntent.getActivity(c, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static Notification.Builder base(Context c, String channel) {
        return new Notification.Builder(c, channel).setSmallIcon(R.drawable.ic_stat).setColor(c.getColor(R.color.pen));
    }

    /** 데몬이 준 알림 하나: { g, title, body, tag, url, t } */
    static void show(Context c, JSONObject n) {
        String tag = n.optString("tag", "");
        if (tag.isEmpty()) tag = "note";
        String url = n.optString("url", "./");
        int code = tag.hashCode();
        Matcher tab = TAB.matcher(url);
        PendingIntent open = dash(c, tab.matches() ? tab.group(1) : "#sessions", code);
        Notification.Builder b = base(c, channelOf(n.optString("g", "")))
                .setContentTitle(n.optString("title", "Session Manager"))
                .setContentText(n.optString("body", ""))
                .setAutoCancel(true)
                .setShowWhen(true)
                .setWhen(n.optLong("t", System.currentTimeMillis()));
        Matcher rc = RC.matcher(url);
        PendingIntent app = rc.matches() ? claude(c, rc.group(1), code + 1) : null;
        if (app != null) {
            // 누르면 Claude 앱의 그 세션 · 대시보드는 단추로
            b.setContentIntent(app).addAction(new Notification.Action.Builder((Icon) null, "대시보드", open).build());
        } else {
            b.setContentIntent(open);
        }
        c.getSystemService(NotificationManager.class).notify(tag, NOTE_ID, b.build());
    }

    /** 지금 답 대기인 세션(ask:<슬롯>)만 남긴다 — 그새 PC 에서 답한 답 대기 알림은 지운다 */
    static void syncAsking(Context c, Set<String> asking) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        for (StatusBarNotification s : nm.getActiveNotifications()) {
            String tag = s.getTag();
            if (s.getId() == NOTE_ID && tag != null && tag.startsWith("ask:") && !asking.contains(tag)) nm.cancel(tag, NOTE_ID);
        }
    }

    /** 늘 떠 있는 연결 알림: 연결됨 · Tailscale 꺼짐 · PC에 못 닿음 · 연결 중 */
    static Notification link(Context c, String state) {
        String text = "ok".equals(state) ? "연결됨" : "ts".equals(state) ? "Tailscale 꺼짐" : "pc".equals(state) ? "PC에 못 닿음" : "연결 중";
        return base(c, CH_LINK).setContentTitle("Session Manager").setContentText(text).setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false).setContentIntent(dash(c, "#sessions", 0)).build();
    }

    static void updateLink(Context c, String state) {
        c.getSystemService(NotificationManager.class).notify(LINK_ID, link(c, state));
    }

    /** PC 에 오래 못 닿음 (Tailscale 은 켜져 있는데 · 데몬이 멈췄거나 PC 가 꺼짐) — 다시 닿으면 지운다 · 떠 있는 것을 다시 띄워도 또 울리지 않는다 */
    static void down(Context c, boolean on) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (!on) {
            nm.cancel(DOWN_TAG, NOTE_ID);
            return;
        }
        nm.notify(DOWN_TAG, NOTE_ID, base(c, CH_WARN).setContentTitle("PC에 못 닿음").setContentText("Session Manager").setAutoCancel(true).setOnlyAlertOnce(true).setContentIntent(dash(c, "#sessions", DOWN_TAG.hashCode())).build());
    }
}
