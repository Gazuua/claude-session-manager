package io.github.gazuua.csm;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;

import java.net.Inet4Address;
import java.net.InetAddress;

/** 서버 주소 · Tailscale 이 켜져 있나 · 폰이 인터넷에 닿아 있나 (SPEC 14.14) */
final class Net {
    private Net() {}

    /** 대시보드 주소 (빌드할 때 넣는다 · 끝에 / 없음 · 예: https://my-pc.example.ts.net) */
    static final String SERVER = BuildConfig.SERVER;

    /** 이 주소가 대시보드인가 (그 밖의 주소는 WebView 안에서 열지 않는다) */
    static boolean isServer(Uri u) {
        if (u == null || SERVER.isEmpty()) return false;
        Uri s = Uri.parse(SERVER);
        return eq(u.getScheme(), s.getScheme()) && eq(u.getHost(), s.getHost()) && u.getPort() == s.getPort();
    }

    private static boolean eq(String a, String b) {
        return a != null && a.equalsIgnoreCase(b);
    }

    /** 폰에 tailnet 주소(100.64.0.0/10)가 있으면 Tailscale 이 켜진 것 */
    @SuppressWarnings("deprecation")
    static boolean tailscaleOn(Context c) {
        try {
            ConnectivityManager cm = c.getSystemService(ConnectivityManager.class);
            for (Network n : cm.getAllNetworks()) {
                LinkProperties lp = cm.getLinkProperties(n);
                if (lp == null) continue;
                for (LinkAddress la : lp.getLinkAddresses()) {
                    InetAddress a = la.getAddress();
                    if (a instanceof Inet4Address) {
                        byte[] b = a.getAddress();
                        if ((b[0] & 0xff) == 100 && (b[1] & 0xc0) == 64) return true;
                    }
                }
            }
        } catch (Exception e) {
            // 못 읽으면 꺼진 것으로 본다
        }
        return false;
    }

    /** 폰이 인터넷에 닿아 있나 (VPN 이 아닌 네트워크 하나가 인터넷을 확인받았다) — 아니면 못 닿는 까닭은 PC 가 아니라 폰이다 */
    @SuppressWarnings("deprecation")
    static boolean online(Context c) {
        try {
            ConnectivityManager cm = c.getSystemService(ConnectivityManager.class);
            for (Network n : cm.getAllNetworks()) {
                NetworkCapabilities nc = cm.getNetworkCapabilities(n);
                if (nc != null && nc.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN) && nc.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) && nc.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) return true;
            }
            return false;
        } catch (Exception e) {
            return true; // 못 읽으면 닿아 있는 것으로 (PC 쪽을 본다 · 전과 같다)
        }
    }
}
