package io.github.gazuua.csm;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** 폰을 켰을 때 · 앱을 새 버전으로 덮어 깔았을 때: 알림이 켜져 있으면 상시 연결을 다시 건다 (SPEC 14.14) */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        String a = i == null ? null : i.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(a) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) return;
        if (Prefs.enabled(c)) LinkService.start(c);
    }
}
