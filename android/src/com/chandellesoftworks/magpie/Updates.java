package com.chandellesoftworks.magpie;

import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/**
 * Self-update from the latest GitHub Release. Android only installs an update signed with this
 * app's own certificate; the size and SHA-256 checks catch a broken download.
 */
final class Updates {
    private static final String FEED = "https://api.github.com/repos/Chandelle-Softworks/magpie/releases/latest";
    private static final long PERIOD = 6 * 60 * 60 * 1000L;
    private static final int JOB = 1;
    private static final Object INSTALL_LOCK = new Object();
    /** The session of the newest install in this process, so results of replaced ones are ignored. */
    static volatile int latestSession = -1;

    static SharedPreferences state(Context c) {
        return c.getSharedPreferences("updates", Context.MODE_PRIVATE);
    }

    static String installedVersion(Context c) {
        try {
            return c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "";
        }
    }

    /** Keeps one periodic check alive. Scheduling again would restart its timer. */
    static void schedule(Context c) {
        JobScheduler jobs = c.getSystemService(JobScheduler.class);
        if (jobs == null || jobs.getPendingJob(JOB) != null) return;
        jobs.schedule(new JobInfo.Builder(JOB, new ComponentName(c, UpdateJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(PERIOD)
                .setPersisted(true)
                .build());
    }

    private static HttpURLConnection open(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setUseCaches(false);
        c.setConnectTimeout(12000);
        c.setReadTimeout(30000);
        c.setRequestProperty("User-Agent", "Magpie-Android");
        return c;
    }

    /** The newer release, or null when this build is current or the release has no APK yet. */
    static Release check(Context context) throws Exception {
        HttpURLConnection c = open(FEED);
        try {
            int code = c.getResponseCode();
            if (code != 200) throw new IOException("Update check " + code);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream in = c.getInputStream()) {
                byte[] buffer = new byte[8192];
                for (int n; (n = in.read(buffer)) != -1; ) out.write(buffer, 0, n);
            }
            JSONObject release = new JSONObject(out.toString("UTF-8"));
            String version = release.getString("tag_name").replaceFirst("^v", "");
            if (!Release.newer(version, installedVersion(context))) return null;
            JSONArray assets = release.getJSONArray("assets");
            for (int i = 0; i < assets.length(); i++) {
                JSONObject asset = assets.getJSONObject(i);
                if (!asset.getString("name").equals("Magpie-v" + version + ".apk")) continue;
                String digest = asset.isNull("digest") ? "" : asset.optString("digest");
                return new Release(version, asset.getString("browser_download_url"), asset.getLong("size"), digest);
            }
            return null;
        } finally {
            c.disconnect();
        }
    }

    /** Streams the package into an install session and commits it once it matches the release record. */
    static void install(Context context, Release r, boolean background) throws Exception {
        synchronized (INSTALL_LOCK) {
            PackageInstaller installer = context.getPackageManager().getPackageInstaller();
            // Drop sessions left over from earlier attempts.
            for (PackageInstaller.SessionInfo old : installer.getMySessions()) {
                try { installer.abandonSession(old.getSessionId()); } catch (RuntimeException ignored) {}
            }
            PackageInstaller.SessionParams params =
                    new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            params.setAppPackageName(context.getPackageName());
            params.setSize(r.length);
            if (Build.VERSION.SDK_INT >= 31) {
                params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
            }
            int id = installer.createSession(params);
            latestSession = id;
            PackageInstaller.Session session = installer.openSession(id);
            boolean committed = false;
            HttpURLConnection c = null;
            try {
                c = open(r.url);
                if (c.getResponseCode() != 200) throw new IOException("Update download " + c.getResponseCode());
                MessageDigest sha = MessageDigest.getInstance("SHA-256");
                long total = 0;
                try (InputStream in = c.getInputStream(); OutputStream out = session.openWrite("base.apk", 0, r.length)) {
                    byte[] buffer = new byte[65536];
                    for (int n; (n = in.read(buffer)) != -1; ) {
                        if ((total += n) > r.length) throw new IOException("Update download is too long");
                        sha.update(buffer, 0, n);
                        out.write(buffer, 0, n);
                    }
                    session.fsync(out);
                }
                StringBuilder digest = new StringBuilder("sha256:");
                for (byte b : sha.digest()) digest.append(String.format("%02x", b));
                if (total != r.length || (!r.digest.isEmpty() && !r.digest.equals(digest.toString()))) {
                    throw new IOException("Update download differs from the release");
                }
                // Installing closes the app. It may have been opened while this was downloading.
                if (background && MainActivity.inUse()) return;
                Intent result = new Intent(context, UpdateReceiver.class).putExtra("version", r.name);
                int flags = PendingIntent.FLAG_UPDATE_CURRENT
                        | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
                session.commit(PendingIntent.getBroadcast(context, id, result, flags).getIntentSender());
                committed = true;
            } finally {
                if (c != null) c.disconnect();
                if (!committed) session.abandon();
                session.close();
            }
        }
    }
}
