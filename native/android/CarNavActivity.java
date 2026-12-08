package kr.myplanner.app;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONObject;

/**
 * 차에 타면 자동 길안내 화면.
 *  - ACTION_GO: 알림의 '티맵으로 출발' → 화면 없이 바로 내비를 열고 닫음
 *  - ACTION_SKIP: 알림의 '나중에' → 알림만 지움
 *  - 그 밖: 화면이 꺼져 있을 때 뜨는 전체 화면 (기상 알람처럼, 소리는 알림이 한 번만)
 */
public class CarNavActivity extends Activity {

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Intent in = getIntent();
        String action = in == null ? null : in.getAction();
        if (CarNav.ACTION_GO.equals(action)) { go(in.getStringExtra(CarNav.EXTRA_URL), in.getStringExtra(CarNav.EXTRA_LEG)); return; }
        if (CarNav.ACTION_SKIP.equals(action)) { CarNav.cancel(this); finish(); return; }
        JSONObject leg;
        try { leg = new JSONObject(in.getStringExtra("leg")); } catch (Exception e) { finish(); return; }
        String pref = in.getStringExtra("pref");
        if (pref == null) pref = "tmap";
        wakeUp();
        setContentView(build(leg, pref));
    }

    private void wakeUp() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) { setShowWhenLocked(true); setTurnScreenOn(true); }
        else getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    private void go(String url, String legId) {
        CarNav.cancel(this);
        CarNav.markDone(this, legId);
        final String u = url;
        Runnable open = () -> {
            try {
                Intent v = new Intent(Intent.ACTION_VIEW, Uri.parse(u)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(v);
            } catch (Exception e) { /* 열 수 있는 앱이 없음 */ }
            finish();
        };
        if (u == null || u.isEmpty()) { finish(); return; }
        // 잠금 화면이면 먼저 잠금을 풀고 내비를 엶
        KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
        if (km != null && km.isKeyguardLocked() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            km.requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
                @Override public void onDismissSucceeded() { open.run(); }
                @Override public void onDismissCancelled() { finish(); }
                @Override public void onDismissError() { open.run(); }
            });
        } else open.run();
    }

    private int dp(float v) { return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()); }

    private TextView text(String s, float sp, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }

    private TextView button(String s, boolean primary, View.OnClickListener l) {
        TextView b = text(s, 18, primary ? Color.WHITE : Color.argb(200, 255, 255, 255), primary);
        b.setGravity(Gravity.CENTER);
        b.setMinHeight(dp(primary ? 58 : 48));
        if (primary) {
            GradientDrawable bg = new GradientDrawable();
            bg.setColor(Color.parseColor("#3182F6"));
            bg.setCornerRadius(dp(14));
            b.setBackground(bg);
        }
        b.setOnClickListener(l);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.topMargin = dp(10);
        b.setLayoutParams(lp);
        return b;
    }

    private View build(JSONObject leg, String pref) {
        long now = System.currentTimeMillis();
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#1F2A44"));
        root.setPadding(dp(24), dp(72), dp(24), dp(32));

        root.addView(text("🚗 차에 탔어요", 15, Color.parseColor("#F5C451"), true));
        TextView big = text(leg.optBoolean("home") ? "집으로" : leg.optString("title", "일정"), 28, Color.WHITE, true);
        big.setPadding(0, dp(8), 0, 0);
        root.addView(big);
        String place = leg.optString("place", "");
        if (!place.isEmpty()) { TextView p = text("📍 " + place, 15, Color.argb(210, 255, 255, 255), false); p.setPadding(0, dp(6), 0, 0); root.addView(p); }

        LinearLayout times = new LinearLayout(this);
        times.setPadding(0, dp(28), 0, 0);
        long due = leg.optLong("due"), dep = leg.optLong("dep");
        times.addView(cell("출발 예정", CarNav.hm(dep)));
        if (due > 0) times.addView(cell(leg.optBoolean("trip") ? "탑승" : "약속", CarNav.hm(due)));
        root.addView(times);
        TextView note = text(CarNav.body(leg, now), 14, Color.argb(190, 255, 255, 255), false);
        note.setPadding(0, dp(12), 0, 0);
        root.addView(note);

        View space = new View(this);
        root.addView(space, new LinearLayout.LayoutParams(-1, 0, 1f));
        final String id = leg.optString("id");
        if ("choice".equals(pref)) {
            root.addView(button("티맵으로 출발", true, v -> go(CarNav.urlFor(this, leg, "tmap"), id)));
            root.addView(button("카카오맵으로 출발", true, v -> go(CarNav.urlFor(this, leg, "kakaomap"), id)));
        } else {
            root.addView(button(CarNav.navName(pref) + "으로 출발", true, v -> go(CarNav.urlFor(this, leg, pref), id)));
        }
        root.addView(button("이번엔 안 갈래요", false, v -> { CarNav.markDone(this, id); CarNav.cancel(this); finish(); }));
        return root;
    }

    private View cell(String label, String value) {
        LinearLayout c = new LinearLayout(this);
        c.setOrientation(LinearLayout.VERTICAL);
        c.addView(text(label, 13, Color.argb(170, 255, 255, 255), false));
        c.addView(text(value, 34, Color.WHITE, true));
        c.setLayoutParams(new LinearLayout.LayoutParams(0, -2, 1f));
        return c;
    }
}
