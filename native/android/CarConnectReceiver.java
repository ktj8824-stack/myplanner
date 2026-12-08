package kr.myplanner.app;

import android.bluetooth.BluetoothClass;
import android.bluetooth.BluetoothDevice;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/**
 * 차에 타면 자동 길안내 (안드로이드 · 12-08)
 * 폰이 블루투스 기기에 연결될 때마다 시스템이 알려 줌(ACL_CONNECTED — 앱이 꺼져 있어도 받는 예외 방송).
 * 연결된 기기가 '차량 오디오·핸즈프리'일 때만 CarNav.onCar()로 넘김 → 차를 따로 등록하지 않아도 어느 차든 동작.
 * Android Auto 차도 통화용 블루투스가 함께 붙으므로 여기서 같이 잡힘.
 */
public class CarConnectReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (intent == null || !BluetoothDevice.ACTION_ACL_CONNECTED.equals(intent.getAction())) return;
        BluetoothDevice dev = intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
        if (dev == null || !isCar(dev)) return;
        final PendingResult pr = goAsync();
        new Thread(() -> {
            try { CarNav.onCar(ctx); }
            catch (Exception e) { Log.e("MyPlannerCar", "차 연결 처리 실패", e); }
            finally { pr.finish(); }
        }).start();
    }

    /** 차량 오디오·핸즈프리만 (이어폰·워치·스피커는 무시). 권한이 없어 모르면 차로 보지 않음 */
    static boolean isCar(BluetoothDevice dev) {
        try {
            BluetoothClass c = dev.getBluetoothClass();
            if (c == null) return false;
            int d = c.getDeviceClass();
            return d == BluetoothClass.Device.AUDIO_VIDEO_CAR_AUDIO || d == BluetoothClass.Device.AUDIO_VIDEO_HANDSFREE;
        } catch (SecurityException e) {
            return false;
        }
    }
}
