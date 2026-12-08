package kr.myplanner.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** 다른 JM 플래너 앱이 "차 연결됨 · 내 일정 출발 시각"을 알려 옴 → CarNav가 누가 안내할지 정할 때 씀 */
public class CarClaimReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (intent == null || !CarNav.ACTION_CLAIM.equals(intent.getAction())) return;
        CarNav.onClaim(ctx, intent.getStringExtra("pkg"), intent.getLongExtra("dep", 0), intent.getLongExtra("at", 0));
    }
}
