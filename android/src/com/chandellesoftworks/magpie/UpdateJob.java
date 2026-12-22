package com.chandellesoftworks.magpie;

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.os.Build;
import android.util.Log;

/**
 * Background check every six hours. Installs by itself where Android allows an app to update
 * itself without a prompt (Android 12 and later, once the owner has allowed Magpie to install
 * apps). Otherwise the app offers the update the next time it is opened. Waits while Magpie is
 * on screen, because installing closes the app.
 */
public final class UpdateJob extends JobService {
    @Override
    public boolean onStartJob(JobParameters params) {
        if (Build.VERSION.SDK_INT < 31 || MainActivity.front != null
                || !getPackageManager().canRequestPackageInstalls()) {
            return false;
        }
        new Thread(() -> {
            try {
                Release r = Updates.check(this);
                if (r != null && MainActivity.front == null
                        && !r.name.equals(Updates.state(this).getString("needsPrompt", ""))) {
                    Updates.install(this, r);
                }
            } catch (Exception e) {
                Log.w("Magpie", "Background update failed", e);
            }
            jobFinished(params, false);
        }, "update").start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return false;
    }
}
