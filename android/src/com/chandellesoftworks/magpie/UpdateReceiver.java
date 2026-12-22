package com.chandellesoftworks.magpie;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.util.Log;

/** Result of an install session. A successful self-update replaces the app before this matters. */
public final class UpdateReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        int session = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1);
        // Abandoning an older session reports it as aborted. That says nothing about the newest one.
        if (Updates.latestSession != -1 && session != Updates.latestSession) return;
        MainActivity activity = MainActivity.current;
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
            Activity shown = MainActivity.front;
            if (shown != null && confirm != null) {
                try {
                    shown.startActivity(confirm);
                    return;
                } catch (RuntimeException ignored) {}
            }
            // Android wants approval and nobody is looking. Offer it in the app instead.
            Updates.state(context).edit().putString("needsPrompt", intent.getStringExtra("version")).apply();
            try {
                context.getPackageManager().getPackageInstaller()
                        .abandonSession(session);
            } catch (RuntimeException ignored) {}
            return;
        }
        if (status == PackageInstaller.STATUS_SUCCESS) return;
        Log.w("Magpie", "Update not installed: " + status + " "
                + intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
        if (activity != null) activity.updateFailed(status == PackageInstaller.STATUS_FAILURE_ABORTED);
    }
}
