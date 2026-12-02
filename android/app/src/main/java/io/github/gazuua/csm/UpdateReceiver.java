package io.github.gazuua.csm;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.os.Build;

/**
 * 앱 안 업데이트의 결과 (SPEC 14.14 · Updater 가 설치기에 넘긴 뒤 안드로이드가 알려 온다)
 * 밖에서 부를 수 없다 (exported=false) — 안드로이드가 준 확인 창만 띄운다
 */
public class UpdateReceiver extends BroadcastReceiver {
    @Override
    @SuppressWarnings("deprecation")
    public void onReceive(Context c, Intent i) {
        int sid = i.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1); // 어느 설치 세션의 결과인지 (Updater 가 싣는다 · 지금 세션이 아니면 Updater 가 버린다)
        if (sid < 0) return;
        int st = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (st == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            // 사용자 확인이 필요하다 (출처 허용 · 설치) → 안드로이드가 준 확인 창을 띄운다
            Intent confirm = Build.VERSION.SDK_INT >= 33 ? i.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class) : (Intent) i.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm == null) {
                Updater.report(sid, "fail", "확인 창");
                return;
            }
            try {
                c.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } catch (Exception e) {
                Updater.report(sid, "fail", "확인 창");
            }
            return;
        }
        if (st == PackageInstaller.STATUS_SUCCESS) return; // 안드로이드가 앱을 끄고 새 버전으로 바꾼다
        Updater.report(sid, "fail", st == PackageInstaller.STATUS_FAILURE_ABORTED ? "취소" : st == PackageInstaller.STATUS_FAILURE_STORAGE ? "저장 공간" : st == PackageInstaller.STATUS_FAILURE_INCOMPATIBLE || st == PackageInstaller.STATUS_FAILURE_CONFLICT ? "맞지 않는 버전" : "설치");
    }
}
