package com.chandellesoftworks.magpie;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.widget.Toast;

/**
 * Nothing to see: asks Android for what the magpie needs to go out, one thing after the other, then
 * hands over to PerchService. Also what a tap on her opens when the one app she may see is not in front,
 * because Android asks before every time an app may see the screen.
 */
public class PerchActivity extends Activity {
    private static final int REQ_OVERLAY = 1;
    private static final int REQ_NOTIFY = 2;
    private static final int REQ_SCREEN = 3;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null) return; // Recreated behind one of the questions; its answer still comes
        if (Settings.canDrawOverlays(this)) {
            askToNotify();
            return;
        }
        tell("Let Magpie display over other apps, then come back.");
        startActivityForResult(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:" + getPackageName())), REQ_OVERLAY);
    }

    /** The notification is only a way to call her home, so she goes out either way. */
    private void askToNotify() {
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFY);
        } else {
            askToSee();
        }
    }

    private void askToSee() {
        startActivityForResult(getSystemService(MediaProjectionManager.class).createScreenCaptureIntent(), REQ_SCREEN);
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        if (request == REQ_NOTIFY) askToSee();
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (request == REQ_OVERLAY) {
            if (Settings.canDrawOverlays(this)) {
                askToNotify();
                return;
            }
            tell("She can’t perch until Magpie may display over other apps. If the switch is greyed out: "
                    + "App info, ⋮, Allow restricted settings.");
        } else if (request == REQ_SCREEN) {
            if (result == RESULT_OK && data != null) {
                startForegroundService(new Intent(this, PerchService.class)
                        .putExtra(PerchService.EXTRA_RESULT, result)
                        .putExtra(PerchService.EXTRA_DATA, data));
            } else {
                tell("She can’t see the screen, so she stays put.");
            }
        }
        finish();
        overridePendingTransition(0, 0);
    }

    private void tell(String text) {
        Toast.makeText(this, text, Toast.LENGTH_LONG).show();
    }
}
