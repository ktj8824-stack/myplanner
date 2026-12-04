package kr.myplanner.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;
import android.util.Log;

import androidx.core.app.NotificationCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 도착하면 알림 끄기 (12/04 — 골프장에 먼저 도착했는데 출발 알림이 울림)
 *
 * 앱이 계획(plan.json)의 "arrive"에 일정별 구역 { sid, pts:[{lat,lng}], r, from, until, place } 을 넘기면,
 * 알림이 울리기 직전 AlarmReceiver가 여기서 현재 위치를 보고 구역 안이면 그 일정의 남은 알림을 울리지 않습니다.
 *
 * 안전 원칙: 위치 권한이 없거나·위치를 못 잡거나·부정확하면 무조건 평소대로 울림.
 * 백그라운드에서 위치를 보려면 위치 권한 '항상 허용'(안드로이드 10+)이 필요합니다.
 */
public final class ArriveCheck {

    private static final String TAG = "MyPlannerArrive";
    private static final String PREFS = "myplanner_arrived";
    /** 위치를 기다리는 최대 시간 (알람 방송은 약 10초 안에 끝나야 함) */
    private static final long WAIT_MS = 7000;
    /** 이보다 오래된 위치는 쓰지 않음 */
    private static final long MAX_AGE_MS = 5 * 60 * 1000L;
    public static final String QUIET_CHANNEL_ID = "mp_arrive_quiet_v1";

    private ArriveCheck() {}

    public interface Done { void run(Location loc); }

    /* ---------- 구역 · 도착 기록 ---------- */

    /** 지금 시각에 해당하는 이 일정의 도착 구역 (없으면 null) */
    public static JSONObject zone(Context ctx, String sid, long now) {
        if (sid == null || sid.isEmpty()) return null;
        JSONArray arr = PlanStore.load(ctx).optJSONArray("arrive");
        if (arr == null) return null;
        for (int i = 0; i < arr.length(); i++) {
            JSONObject z = arr.optJSONObject(i);
            if (z == null || !sid.equals(z.optString("sid"))) continue;
            if (now < z.optLong("from") || now > z.optLong("until")) return null;
            return z;
        }
        return null;
    }

    /** 이 일정은 이미 도착한 것으로 기록됐는지 */
    public static boolean arrived(Context ctx, String sid, long now) {
        return sid != null && !sid.isEmpty() && prefs(ctx).getLong(sid, 0) > now;
    }

    public static void markArrived(Context ctx, String sid, long until) {
        SharedPreferences p = prefs(ctx);
        SharedPreferences.Editor e = p.edit();
        long now = System.currentTimeMillis();
        for (String k : p.getAll().keySet()) if (p.getLong(k, 0) <= now) e.remove(k); // 지난 기록 정리
        e.putLong(sid, until).apply();
    }

    /** 위치 loc가 구역 안인지 (JS Planner.inZone과 같은 규칙: 부정확하면 끄지 않음) */
    public static boolean inside(JSONObject z, Location loc) {
        if (z == null || loc == null) return false;
        double r = z.optDouble("r", 0);
        if (r <= 0) return false;
        long ageMs = (SystemClock.elapsedRealtimeNanos() - loc.getElapsedRealtimeNanos()) / 1_000_000L;
        if (ageMs > MAX_AGE_MS) return false;
        if (!loc.hasAccuracy() || loc.getAccuracy() > r) return false;
        JSONArray pts = z.optJSONArray("pts");
        if (pts == null) return false;
        float[] d = new float[1];
        for (int i = 0; i < pts.length(); i++) {
            JSONObject p = pts.optJSONObject(i);
            if (p == null) continue;
            Location.distanceBetween(loc.getLatitude(), loc.getLongitude(), p.optDouble("lat"), p.optDouble("lng"), d);
            if (d[0] <= r) return true;
        }
        return false;
    }

    /* ---------- 위치 ---------- */

    /** 백그라운드에서 위치를 볼 수 있는지 ('항상 허용') */
    public static boolean canLocate(Context ctx) {
        boolean fg = granted(ctx, Manifest.permission.ACCESS_FINE_LOCATION) || granted(ctx, Manifest.permission.ACCESS_COARSE_LOCATION);
        if (!fg) return false;
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || granted(ctx, Manifest.permission.ACCESS_BACKGROUND_LOCATION);
    }

    public static boolean foregroundGranted(Context ctx) {
        return granted(ctx, Manifest.permission.ACCESS_FINE_LOCATION) || granted(ctx, Manifest.permission.ACCESS_COARSE_LOCATION);
    }

    private static boolean granted(Context ctx, String perm) {
        return ctx.checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED;
    }

    /**
     * 현재 위치를 찾아 done(위치 | null)을 한 번 부름 (다른 스레드에서).
     * 방금 잡힌 정확한 위치가 있으면 바로, 아니면 네트워크·GPS로 최대 WAIT_MS 동안 새로 잡음.
     */
    public static void locate(Context ctx, Done done) {
        final LocationManager lm = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) { done.run(null); return; }
        final Location[] best = {lastKnown(lm)};
        if (best[0] != null && ageMs(best[0]) < 2 * 60 * 1000L && best[0].hasAccuracy() && best[0].getAccuracy() <= 100) {
            done.run(best[0]);
            return;
        }
        final HandlerThread t = new HandlerThread("mp-arrive");
        t.start();
        final Handler h = new Handler(t.getLooper());
        final AtomicBoolean fin = new AtomicBoolean(false);
        final List<CancellationSignal> signals = new ArrayList<>();
        final List<LocationListener> listeners = new ArrayList<>();

        final Runnable finish = () -> {
            if (!fin.compareAndSet(false, true)) return;
            for (CancellationSignal c : signals) { try { c.cancel(); } catch (Exception ignored) {} }
            for (LocationListener l : listeners) { try { lm.removeUpdates(l); } catch (Exception ignored) {} }
            t.quitSafely();
            done.run(best[0]);
        };
        final Done got = loc -> {
            if (loc == null || fin.get()) return;
            if (better(loc, best[0])) best[0] = loc;
            if (best[0].hasAccuracy() && best[0].getAccuracy() <= 100) h.post(finish); // 충분히 정확하면 바로 끝
        };

        List<String> providers = new ArrayList<>();
        for (String p : new String[]{LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER}) {
            try { if (lm.isProviderEnabled(p)) providers.add(p); } catch (Exception ignored) {}
        }
        for (String p : providers) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    CancellationSignal c = new CancellationSignal();
                    signals.add(c);
                    lm.getCurrentLocation(p, c, h::post, got::run);
                } else {
                    LocationListener l = new LocationListener() {
                        @Override public void onLocationChanged(Location location) { got.run(location); }
                        @Override public void onStatusChanged(String provider, int status, Bundle extras) {}
                        @Override public void onProviderEnabled(String provider) {}
                        @Override public void onProviderDisabled(String provider) {}
                    };
                    listeners.add(l);
                    //noinspection deprecation
                    lm.requestSingleUpdate(p, l, t.getLooper());
                }
            } catch (SecurityException e) {
                Log.w(TAG, "위치 권한 없음 " + p);
            } catch (Exception e) {
                Log.w(TAG, "위치 요청 실패 " + p, e);
            }
        }
        if (providers.isEmpty()) { h.post(finish); return; }
        h.postDelayed(finish, WAIT_MS);
    }

    private static Location lastKnown(LocationManager lm) {
        Location best = null;
        try {
            for (String p : lm.getProviders(true)) {
                try {
                    Location l = lm.getLastKnownLocation(p);
                    if (better(l, best)) best = l;
                } catch (SecurityException ignored) {}
            }
        } catch (Exception ignored) {}
        return best;
    }

    /** 더 새롭거나(1분 넘게) 같은 때면 더 정확한 쪽 */
    private static boolean better(Location a, Location b) {
        if (a == null) return false;
        if (b == null) return true;
        long diff = a.getElapsedRealtimeNanos() - b.getElapsedRealtimeNanos();
        if (diff > 60_000_000_000L) return true;
        if (diff < -60_000_000_000L) return false;
        float aa = a.hasAccuracy() ? a.getAccuracy() : Float.MAX_VALUE, ba = b.hasAccuracy() ? b.getAccuracy() : Float.MAX_VALUE;
        return aa < ba;
    }

    private static long ageMs(Location l) {
        return (SystemClock.elapsedRealtimeNanos() - l.getElapsedRealtimeNanos()) / 1_000_000L;
    }

    /* ---------- 안내 ---------- */

    /** 소리 없는 안내 한 번: '골프장에 도착해서 남은 알림을 껐어요' */
    public static void postQuietNotice(Context ctx, int id, JSONObject z, String scheduleId) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(QUIET_CHANNEL_ID) == null) {
            NotificationChannel ch = new NotificationChannel(QUIET_CHANNEL_ID, "도착 안내 (소리 없음)", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("목적지에 이미 도착해서 남은 알림을 끈 경우 조용히 알려 드려요");
            ch.setSound(null, null);
            ch.enableVibration(false);
            nm.createNotificationChannel(ch);
        }
        String place = z.optString("place", "");
        String title = "📍 " + (place.isEmpty() ? "목적지" : place) + "에 도착해서 남은 알림을 껐어요";
        String body = z.optString("title", "") + " — 출발 알림이 더 울리지 않아요.";
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, QUIET_CHANNEL_ID)
                .setSmallIcon(ctx.getApplicationInfo().icon)
                .setContentTitle(title)
                .setContentText(body)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setSilent(true)
                .setAutoCancel(true);
        android.content.Intent open = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
        if (open != null) {
            open.putExtra(MyAlarmPlugin.EXTRA_OPEN, scheduleId);
            open.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK | android.content.Intent.FLAG_ACTIVITY_SINGLE_TOP);
            b.setContentIntent(android.app.PendingIntent.getActivity(ctx, id, open,
                    android.app.PendingIntent.FLAG_UPDATE_CURRENT | android.app.PendingIntent.FLAG_IMMUTABLE));
        }
        try { nm.notify(id, b.build()); } catch (SecurityException e) { Log.w(TAG, "알림 권한 없음"); }
    }

    private static SharedPreferences prefs(Context ctx) {
        return Storage.of(ctx).getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
