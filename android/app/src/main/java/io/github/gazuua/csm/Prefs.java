package io.github.gazuua.csm;

import android.content.Context;
import android.content.SharedPreferences;

import java.security.SecureRandom;

/** 앱이 기억하는 것: 기기 번호 · 알림을 켰는지 · 어디까지 받았는지 (SPEC 14.14) */
final class Prefs {
    private Prefs() {}

    private static SharedPreferences sp(Context c) {
        return c.getApplicationContext().getSharedPreferences("csm", Context.MODE_PRIVATE);
    }

    /** 기기 번호: 12자리 16진수 (처음 물을 때 만든다 · 데몬의 알림 기기 목록에 이 번호로 들어간다) */
    static synchronized String id(Context c) {
        SharedPreferences p = sp(c);
        String id = p.getString("id", null);
        if (id == null || !id.matches("[0-9a-f]{12}")) {
            byte[] b = new byte[6];
            new SecureRandom().nextBytes(b);
            StringBuilder sb = new StringBuilder();
            for (byte x : b) {
                sb.append(Character.forDigit((x >> 4) & 0xf, 16)).append(Character.forDigit(x & 0xf, 16));
            }
            id = sb.toString();
            p.edit().putString("id", id).apply();
        }
        return id;
    }

    /** 이 기기 알림 (설정 화면의 스위치) — 켜져 있으면 상시 연결을 건다 */
    static boolean enabled(Context c) {
        return sp(c).getBoolean("enabled", false);
    }

    static void setEnabled(Context c, boolean on) {
        sp(c).edit().putBoolean("enabled", on).apply();
    }

    /** 거기까지 받았다 (데몬이 준 번호 · 다음 요청에 돌려준다) */
    static long ack(Context c) {
        return sp(c).getLong("ack", 0L);
    }

    static void setAck(Context c, long v) {
        sp(c).edit().putLong("ack", v).apply();
    }

    /** 알림 권한을 한 번이라도 물었나 (다시 못 묻게 된 뒤에는 설정 화면을 연다) */
    static boolean asked(Context c) {
        return sp(c).getBoolean("asked", false);
    }

    static void setAsked(Context c) {
        sp(c).edit().putBoolean("asked", true).apply();
    }
}
