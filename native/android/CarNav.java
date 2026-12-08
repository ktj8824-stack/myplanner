package kr.myplanner.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;

import androidx.core.app.NotificationCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * 차에 타면 자동 길안내 — 어느 일정으로 안내할지 고르고 알림(화면 꺼져 있으면 전체 화면)을 띄움.
 * 앱이 계획을 넘길 때 함께 준 plan.car = { on, pref: tmap|kakaomap|choice, drives: [
 *   { id, dep, until, due, title, place, home, ask, tmap, kakao, web } ] } (자가용 이동만, 앞으로 7일)
 * 고르는 규칙은 js/autonav.js nextLeg()와 같음: 출발 30분 전이 된 마지막 구간, 없으면 2시간 안에 출발하는 첫 구간.
 * 갈 일정이 없으면 아무것도 띄우지 않음. 같은 연결 반복(10분 안)과 이미 출발한 구간은 다시 묻지 않음.
 */
public final class CarNav {

    static final String CHANNEL_ID = "mp_carnav";
    static final int NOTI_ID = 1_999_999_100;
    static final String ACTION_GO = "kr.myplanner.CARNAV_GO";
    static final String ACTION_SKIP = "kr.myplanner.CARNAV_SKIP";
    static final String EXTRA_URL = "url";
    static final String EXTRA_LEG = "leg";
    static final long EARLY_MS = 30 * 60_000L, AHEAD_MS = 120 * 60_000L, REPEAT_MS = 10 * 60_000L;

    /* ── 플래너 앱끼리 순서 정하기 (12-08) ──
       JM 플래너 5개가 한 폰에 같이 있으면 차 연결 때 일정이 있는 앱마다 알림을 띄우려 함.
       → 일정이 있는 앱은 "내 출발 시각"을 다른 플래너에 알리고 잠깐 기다린 뒤,
         나보다 출발이 빠른 앱이 있으면 조용히 빠짐. 출발이 가장 빠른 일정 하나만 알림. (같으면 패키지 이름 순)
       버디·로드·CEO·세일즈플래너도 같은 이름(ACTION_CLAIM)·같은 규칙으로 맞춰 둠. */
    static final String ACTION_CLAIM = "kr.jmplanner.CARNAV_CLAIM";
    static final String[] PEERS = { "kr.myplanner.app", "com.myB", "com.roadplanner.manager", "kr.ceoplanner.app", "kr.salesplanner.app" };
    static final long CLAIM_WAIT_MS = 3000, CLAIM_FRESH_MS = 20_000L;

    private CarNav() {}

    static SharedPreferences prefs(Context ctx) { return Storage.of(ctx).getSharedPreferences("mp_carnav", Context.MODE_PRIVATE); }

    /** 차에 연결됨 */
    static void onCar(Context ctx) {
        JSONObject car = PlanStore.load(ctx).optJSONObject("car");
        if (car == null || !car.optBoolean("on", false)) return;
        long now = System.currentTimeMillis();
        SharedPreferences p = prefs(ctx);
        if (now - p.getLong("lastAt", 0) < REPEAT_MS) return;   // 시동 껐다 켜기·연결 끊김 반복
        JSONObject leg = pick(car.optJSONArray("drives"), now, p.getString("done", ""));
        if (leg == null) return;                                 // 갈 일정이 없으면 조용히
        p.edit().putLong("lastAt", now).apply();
        long dep = leg.optLong("dep");
        claim(ctx, dep);                                         // 다른 플래너에 내 출발 시각 알림
        try { Thread.sleep(CLAIM_WAIT_MS); } catch (InterruptedException ignored) { }
        if (outranked(ctx, dep, System.currentTimeMillis())) return;   // 더 급한 일정이 다른 플래너에 있음
        show(ctx, car.optString("pref", "tmap"), leg, System.currentTimeMillis());
    }

    static void claim(Context ctx, long dep) {
        String me = ctx.getPackageName();
        for (String pkg : PEERS) {
            if (pkg.equals(me)) continue;
            Intent i = new Intent(ACTION_CLAIM).setPackage(pkg).putExtra("dep", dep).putExtra("pkg", me).putExtra("at", System.currentTimeMillis());
            try { ctx.sendBroadcast(i); } catch (Exception ignored) { }
        }
    }

    /** 다른 플래너가 알린 출발 시각 저장 (CarClaimReceiver) */
    static void onClaim(Context ctx, String pkg, long dep, long at) {
        if (pkg == null || dep <= 0) return;
        boolean known = false;
        for (String x : PEERS) if (x.equals(pkg)) known = true;
        if (!known) return;
        SharedPreferences p = prefs(ctx);
        long now = System.currentTimeMillis();
        JSONArray keep = new JSONArray();
        try {
            JSONArray old = new JSONArray(p.getString("claims", "[]"));
            for (int i = 0; i < old.length(); i++) { JSONObject c = old.optJSONObject(i); if (c != null && now - c.optLong("got") < 60_000L) keep.put(c); }
            keep.put(new JSONObject().put("pkg", pkg).put("dep", dep).put("got", now));
        } catch (Exception ignored) { }
        p.edit().putString("claims", keep.toString()).apply();
    }

    /** 최근(20초 안)에 나보다 출발이 빠른 일정을 알린 플래너가 있으면 true */
    static boolean outranked(Context ctx, long myDep, long now) {
        String me = ctx.getPackageName();
        try {
            JSONArray a = new JSONArray(prefs(ctx).getString("claims", "[]"));
            for (int i = 0; i < a.length(); i++) {
                JSONObject c = a.optJSONObject(i);
                if (c == null || now - c.optLong("got") > CLAIM_FRESH_MS) continue;
                if (beats(c.optLong("dep"), c.optString("pkg"), myDep, me)) return true;
            }
        } catch (Exception ignored) { }
        return false;
    }

    /** 출발이 더 빠른 쪽이 이김, 같으면 패키지 이름이 앞인 쪽 (모든 플래너가 같은 규칙) */
    static boolean beats(long dep, String pkg, long myDep, String me) {
        return dep < myDep || (dep == myDep && pkg.compareTo(me) < 0);
    }

    static JSONObject pick(JSONArray drives, long now, String done) {
        if (drives == null) return null;
        JSONObject best = null;
        for (int i = 0; i < drives.length(); i++) {
            JSONObject l = drives.optJSONObject(i);
            if (l == null) continue;
            long dep = l.optLong("dep"), until = l.optLong("until");
            if (now >= until || dep - now > AHEAD_MS) continue;
            if (done.contains("|" + l.optString("id") + "|")) continue;
            if (dep <= now + EARLY_MS) {   // 출발할 때가 된 구간 중 가장 늦은 것 = 지금 타야 하는 구간
                if (best == null || dep >= best.optLong("dep")) best = l;
            } else if (best == null) best = l;   // 아직이지만 2시간 안
        }
        return best;
    }

    static void markDone(Context ctx, String legId) {
        if (legId == null || legId.isEmpty()) return;
        SharedPreferences p = prefs(ctx);
        String d = p.getString("done", "");
        if (d.length() > 3000) d = d.substring(d.length() - 1500);
        p.edit().putString("done", d + "|" + legId + "|").apply();
    }

    static String hm(long ms) { return new SimpleDateFormat("HH:mm", Locale.KOREA).format(new Date(ms)); }

    static String title(JSONObject leg) {
        String q = leg.optString("ask", "");
        return "🚗 " + (q.isEmpty() ? "길안내를 시작할까요?" : q);
    }

    static String body(JSONObject leg, long now) {
        long dep = leg.optLong("dep"), due = leg.optLong("due");
        String what = leg.optBoolean("home") ? "집으로" : leg.optString("title", "일정");
        String t = due > 0 ? what + " " + hm(due) : what;
        long left = (dep - now) / 60_000L;
        if (left > 1) return t + " · " + hm(dep) + " 출발 (" + left + "분 남음)";
        if (left >= -1) return t + " · 지금 출발할 시간이에요";
        return t + " · 출발 시각 " + hm(dep) + "이 " + (-left) + "분 지났어요";
    }

    /** 고른 내비 순서: 정해 둔 내비 → 다른 내비 → 웹 길찾기 (설치 안 된 앱은 건너뜀) */
    static String urlFor(Context ctx, JSONObject leg, String app) {
        String first = "kakaomap".equals(app) ? leg.optString("kakao") : leg.optString("tmap");
        String second = "kakaomap".equals(app) ? leg.optString("tmap") : leg.optString("kakao");
        if (canOpen(ctx, first)) return first;
        if (canOpen(ctx, second)) return second;
        return leg.optString("web");
    }

    static boolean canOpen(Context ctx, String url) {
        if (url == null || url.isEmpty()) return false;
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        try { return i.resolveActivity(ctx.getPackageManager()) != null; } catch (Exception e) { return false; }
    }

    static String navName(String app) { return "kakaomap".equals(app) ? "카카오맵" : "티맵"; }

    static PendingIntent goIntent(Context ctx, JSONObject leg, String app, int req) {
        Intent i = new Intent(ctx, CarNavActivity.class).setAction(ACTION_GO)
                .putExtra(EXTRA_URL, urlFor(ctx, leg, app)).putExtra(EXTRA_LEG, leg.optString("id"))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(ctx, req, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void ensureChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "차에 타면 자동 길안내", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("차에 연결되면 오늘 일정으로 길안내할지 물어봐요 (짧은 소리 한 번)");
        ch.enableVibration(true);
        ch.setVibrationPattern(new long[]{0, 250, 150, 250});
        ch.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
                new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        ch.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(ch);
    }

    static void show(Context ctx, String pref, JSONObject leg, long now) {
        ensureChannel(ctx);
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        // 화면이 꺼져 있으면 전체 화면 (화면이 켜져 있으면 시스템이 위에서 내려오는 알림으로 보여 줌)
        Intent full = new Intent(ctx, CarNavActivity.class).putExtra("leg", leg.toString()).putExtra("pref", pref)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NO_USER_ACTION);
        PendingIntent fullPi = PendingIntent.getActivity(ctx, NOTI_ID, full, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL_ID)
                .setSmallIcon(ctx.getApplicationInfo().icon)
                .setContentTitle(title(leg))
                .setContentText(body(leg, now))
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body(leg, now)))
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setDefaults(NotificationCompat.DEFAULT_ALL)
                .setOnlyAlertOnce(true)
                .setAutoCancel(true)
                .setTimeoutAfter(30 * 60_000L)
                .setContentIntent(fullPi)
                .setFullScreenIntent(fullPi, true);
        if ("choice".equals(pref)) {
            b.addAction(0, "티맵", goIntent(ctx, leg, "tmap", NOTI_ID + 1));
            b.addAction(0, "카카오맵", goIntent(ctx, leg, "kakaomap", NOTI_ID + 2));
        } else {
            b.addAction(0, navName(pref) + "으로 출발", goIntent(ctx, leg, pref, NOTI_ID + 1));
            Intent skip = new Intent(ctx, CarNavActivity.class).setAction(ACTION_SKIP).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            b.addAction(0, "나중에", PendingIntent.getActivity(ctx, NOTI_ID + 3, skip, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        }
        try { nm.notify(NOTI_ID, b.build()); } catch (SecurityException e) { /* 알림 권한 없음 */ }
    }

    static void cancel(Context ctx) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(NOTI_ID);
    }

    static boolean btGranted(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
        return ctx.checkSelfPermission(android.Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
    }
}
