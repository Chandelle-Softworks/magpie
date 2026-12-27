package com.chandellesoftworks.magpie;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

public class MainActivity extends Activity {
    private static final int REQ_FILE_CHOOSER = 1001;
    private static final int REQ_CAMERA_PERM = 1002;
    private static final int REQ_CLOUD_CREATE = 1003;
    private static final int REQ_CLOUD_OPEN = 1004;

    private static final String PREFS_CLOUD = "magpie_cloud_backup";
    private static final String KEY_CLOUD_URI = "uri";
    private static final String KEY_CLOUD_NAME = "name";
    private static final String KEY_CLOUD_PROVIDER = "provider";
    private static final String KEY_CLOUD_SYNCED = "lastSyncedAt";
    /** Stored in place of a file URI when the backup lives in OneDrive through its own service. */
    private static final String ONEDRIVE_LINK = "onedrive:";

    /** The activity while it is on screen. Background updates wait while there is one. */
    static volatile MainActivity front;
    /** The latest live activity, so an install started here still hears back under Android's prompt. */
    static volatile MainActivity current;
    static final String EXTRA_EDIT = "edit";

    /** Set while a picker or permission screen opened from here covers the activity. */
    private volatile boolean awaitingResult;
    private volatile Release update;
    private volatile String updateStatus = "";

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private PermissionRequest pendingWebPermission;
    private String pendingSharedImageDataUrl;
    private String pendingEdit;
    private String pendingCloudInitialJson;
    private String pendingCloudProviderHint;
    private OneDrive oneDrive;
    private JSONObject pendingSignInResult;
    private boolean pageLoaded = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        current = this;
        oneDrive = new OneDrive(new File(getNoBackupFilesDir(), "onedrive.json"));
        Updates.schedule(this);
        webView = new WebView(this);
        boolean night = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        webView.setBackgroundColor(night ? 0xFF0D1526 : 0xFFF0E9D8);
        setContentView(webView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowFileAccessFromFileURLs(true);
        settings.setAllowUniversalAccessFromFileURLs(true);
        settings.setMediaPlaybackRequiresUserGesture(false);

        webView.addJavascriptInterface(new MagpieBridge(), "MagpieAndroid");

        webView.setWebViewClient(new WebViewClient() {
            /** The perched magpie shares this process, and may have had to end it. */
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                pageLoaded = false;
                if (front == MainActivity.this) recreate();
                else finish();
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                pageLoaded = true;
                deliverPendingSharedImage();
                deliverEdit();
                deliverSignInResult();
                showUpdate();
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                filePathCallback = callback;
                try {
                    startActivityForResult(params.createIntent(), REQ_FILE_CHOOSER);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
            }

            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    boolean wantsCamera = false;
                    for (String res : request.getResources()) {
                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) { wantsCamera = true; break; }
                    }
                    if (wantsCamera && checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                        pendingWebPermission = request;
                        awaitingResult = true;
                        requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA_PERM);
                    } else {
                        request.grant(request.getResources());
                    }
                });
            }
        });

        handleIncomingIntent(getIntent());
        webView.loadUrl("file:///android_asset/www/index.html");
    }

    /** On screen, waiting on a picker it opened, or out over other apps: installing now would interrupt the user. */
    static boolean inUse() {
        MainActivity activity = current;
        return front != null || (activity != null && activity.awaitingResult) || PerchService.awake();
    }

    @Override
    public void startActivityForResult(Intent intent, int requestCode, Bundle options) {
        awaitingResult = requestCode >= 0;
        super.startActivityForResult(intent, requestCode, options);
    }

    @Override
    protected void onResume() {
        super.onResume();
        awaitingResult = false;
        front = this;
        PerchService.nestOpened(true);
        checkForUpdate();
    }

    @Override
    protected void onPause() {
        if (front == this) front = null;
        PerchService.nestOpened(false);
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (current == this) current = null;
        super.onDestroy();
    }

    private void checkForUpdate() {
        new Thread(() -> {
            try {
                update = Updates.check(this);
                showUpdate();
            } catch (Exception e) {
                Log.w("Magpie", "Update check failed", e);
            }
        }, "update-check").start();
    }

    /** Tells the page which update to offer, if any. */
    private void showUpdate() {
        runOnUiThread(() -> {
            Release r = update;
            if (webView == null || !pageLoaded) return;
            String version = r == null ? "null" : JSONObject.quote(r.name);
            webView.evaluateJavascript("window.MagpieUpdate && window.MagpieUpdate("
                    + version + ", " + JSONObject.quote(updateStatus) + ");", null);
        });
    }

    private void installUpdate() {
        Release r = update;
        if (r == null || "downloading".equals(updateStatus)) return;
        updateStatus = "downloading";
        showUpdate();
        new Thread(() -> {
            try {
                Updates.install(this, r, false);
                // Handed to Android. The button is usable again if its prompt is dismissed.
                updateStatus = "";
                showUpdate();
            } catch (Exception e) {
                Log.w("Magpie", "Update failed", e);
                updateFailed(false);
            }
        }, "update-install").start();
    }

    void updateFailed(boolean cancelled) {
        updateStatus = cancelled ? "" : "failed";
        showUpdate();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent);
    }

    private void handleIncomingIntent(Intent intent) {
        if (intent == null) return;
        Uri link = intent.getData();
        if (Intent.ACTION_VIEW.equals(intent.getAction()) && link != null && link.toString().startsWith(OneDrive.REDIRECT)) {
            intent.setData(null); // a sign-in answer works once
            finishOneDriveSignIn(link.toString());
            return;
        }
        String edit = intent.getStringExtra(EXTRA_EDIT);
        if (edit != null) {
            intent.removeExtra(EXTRA_EDIT);
            pendingEdit = edit;
            deliverEdit();
            return;
        }
        if (Intent.ACTION_SEND.equals(intent.getAction()) && intent.getType() != null && intent.getType().startsWith("image/")) {
            Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (uri != null) {
                String dataUrl = readImageUriAsDataUrl(uri);
                if (dataUrl != null) {
                    pendingSharedImageDataUrl = dataUrl;
                    deliverPendingSharedImage();
                }
            }
        }
    }

    /** Something the perched magpie brought home, to be cut out again. */
    private void deliverEdit() {
        if (!pageLoaded || pendingEdit == null) return;
        String id = pendingEdit;
        pendingEdit = null;
        webView.evaluateJavascript("window.MagpieRecut && window.MagpieRecut(" + JSONObject.quote(id) + ");", null);
    }

    private void deliverPendingSharedImage() {
        if (!pageLoaded || pendingSharedImageDataUrl == null) return;
        final String payload = pendingSharedImageDataUrl;
        pendingSharedImageDataUrl = null;
        runOnUiThread(() -> {
            String escaped = payload.replace("\\", "\\\\").replace("'", "\\'");
            webView.evaluateJavascript("window.MagpieReceiveSharedImage && window.MagpieReceiveSharedImage('" + escaped + "');", null);
        });
    }

    /** She has gone out or come home. note is something to tell the user, or null. */
    void perchChanged(String note) {
        runOnUiThread(() -> {
            if (webView == null || !pageLoaded) return;
            webView.evaluateJavascript("window.MagpiePerchChanged && window.MagpiePerchChanged("
                    + (note == null ? "null" : JSONObject.quote(note)) + ");", null);
        });
    }

    private void sendCloudCallback(JSONObject obj) {
        final String quoted = JSONObject.quote(obj.toString());
        runOnUiThread(() -> {
            if (webView != null) {
                webView.evaluateJavascript("window.MagpieCloudCallback && window.MagpieCloudCallback(" + quoted + ");", null);
            }
        });
    }

    private void finishOneDriveSignIn(String redirect) {
        new Thread(() -> {
            JSONObject res = new JSONObject();
            try {
                if (oneDrive.finishSignIn(redirect)) {
                    getSharedPreferences(PREFS_CLOUD, MODE_PRIVATE).edit()
                        .putString(KEY_CLOUD_URI, ONEDRIVE_LINK)
                        .putString(KEY_CLOUD_NAME, OneDrive.FILE_NAME)
                        .putString(KEY_CLOUD_PROVIDER, "OneDrive")
                        .putLong(KEY_CLOUD_SYNCED, 0L)
                        .apply();
                    res.put("ok", true);
                    res.put("signedIn", true);
                } else {
                    res.put("ok", false);
                    res.put("cancelled", true);
                }
            } catch (Exception e) {
                Log.w("Magpie", "OneDrive sign-in failed", e);
                try {
                    res.put("ok", false);
                    res.put("error", e.getMessage() != null ? e.getMessage() : "OneDrive sign-in failed.");
                } catch (Exception ignored) {}
            }
            runOnUiThread(() -> {
                pendingSignInResult = res;
                deliverSignInResult();
            });
        }, "onedrive-sign-in").start();
    }

    /** Android may have closed Magpie behind the browser, so the page might still be loading. */
    private void deliverSignInResult() {
        if (!pageLoaded || pendingSignInResult == null) return;
        JSONObject res = pendingSignInResult;
        pendingSignInResult = null;
        sendCloudCallback(res);
    }

    /** True for the phone's own storage: Downloads, Documents, SD card and the media folders. */
    private static boolean isOnPhone(Uri uri) {
        String auth = uri.getAuthority() == null ? "" : uri.getAuthority();
        return auth.equals("com.android.externalstorage.documents") || auth.startsWith("com.android.providers.");
    }

    private String queryDisplayName(Uri uri) {
        try (Cursor c = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) return c.getString(idx);
            }
        } catch (Exception ignored) {}
        return "magpie-nest-backup.magpie.json";
    }

    private String detectProviderLabel(Uri uri, String fallbackHint) {
        String auth = uri != null && uri.getAuthority() != null ? uri.getAuthority().toLowerCase() : "";
        if (auth.contains("google") || auth.contains("docs.storage")) return "Google Drive";
        if (auth.contains("microsoft") || auth.contains("skydrive") || auth.contains("onedrive")) return "OneDrive";
        if (auth.contains("dropbox")) return "Dropbox";
        if (auth.contains("nextcloud") || auth.contains("owncloud")) return "Nextcloud";
        if (uri != null && isOnPhone(uri)) return "This phone";
        if (fallbackHint != null && !fallbackHint.isEmpty()) return fallbackHint;
        return "Cloud Drive";
    }

    private void writeTextToUri(Uri uri, String content) throws Exception {
        OutputStream os = null;
        try {
            os = getContentResolver().openOutputStream(uri, "wt");
        } catch (Exception ignored) {}
        if (os == null) {
            os = getContentResolver().openOutputStream(uri, "w");
        }
        if (os == null) throw new Exception("Could not open cloud file for writing.");
        try (OutputStream out = os) {
            out.write(content.getBytes(StandardCharsets.UTF_8));
            out.flush();
        }
    }

    private String readTextFromUri(Uri uri) throws Exception {
        try (InputStream is = getContentResolver().openInputStream(uri)) {
            if (is == null) throw new Exception("Could not open cloud file for reading.");
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
            return baos.toString("UTF-8");
        }
    }

    private String readImageUriAsDataUrl(Uri uri) {
        try (InputStream is = getContentResolver().openInputStream(uri)) {
            if (is == null) return null;
            Bitmap bmp = BitmapFactory.decodeStream(is);
            if (bmp == null) return null;
            int maxDim = 960;
            float scale = Math.min(1f, (float) maxDim / Math.max(bmp.getWidth(), bmp.getHeight()));
            Bitmap scaled = scale < 1f
                    ? Bitmap.createScaledBitmap(bmp, Math.max(1, Math.round(bmp.getWidth() * scale)), Math.max(1, Math.round(bmp.getHeight() * scale)), true)
                    : bmp;
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            scaled.compress(Bitmap.CompressFormat.JPEG, 88, baos);
            return "data:image/jpeg;base64," + Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
        } catch (Exception e) {
            return null;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE_CHOOSER && filePathCallback != null) {
            filePathCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
            filePathCallback = null;
            return;
        }

        if (requestCode == REQ_CLOUD_CREATE || requestCode == REQ_CLOUD_OPEN) {
            if (resultCode != RESULT_OK || data == null || data.getData() == null) {
                JSONObject res = new JSONObject();
                try { res.put("ok", false); res.put("cancelled", true); } catch (Exception ignored) {}
                sendCloudCallback(res);
                return;
            }
            final Uri uri = data.getData();
            final int flags = data.getFlags() & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            try {
                getContentResolver().takePersistableUriPermission(uri, flags != 0 ? flags : (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION));
            } catch (Exception ignored) {}

            final String displayName = queryDisplayName(uri);
            final String providerLabel = detectProviderLabel(uri, pendingCloudProviderHint);
            final String initialJson = pendingCloudInitialJson;
            pendingCloudInitialJson = null;

            new Thread(() -> {
                JSONObject res = new JSONObject();
                try {
                    long now = System.currentTimeMillis();
                    SharedPreferences prefs = getSharedPreferences(PREFS_CLOUD, MODE_PRIVATE);
                    prefs.edit()
                        .putString(KEY_CLOUD_URI, uri.toString())
                        .putString(KEY_CLOUD_NAME, displayName)
                        .putString(KEY_CLOUD_PROVIDER, providerLabel)
                        .putLong(KEY_CLOUD_SYNCED, now)
                        .apply();

                    if (requestCode == REQ_CLOUD_CREATE && initialJson != null) {
                        writeTextToUri(uri, initialJson);
                    } else if (requestCode == REQ_CLOUD_OPEN) {
                        res.put("content", readTextFromUri(uri));
                    }
                    res.put("ok", true);
                    res.put("fileName", displayName);
                    res.put("providerLabel", providerLabel);
                    res.put("onPhone", isOnPhone(uri));
                    res.put("lastSyncedAt", now);
                } catch (Exception e) {
                    try {
                        res.put("ok", false);
                        res.put("error", e.getMessage() != null ? e.getMessage() : "Cloud sync error.");
                    } catch (Exception ignored) {}
                }
                sendCloudCallback(res);
            }).start();
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_CAMERA_PERM && pendingWebPermission != null) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                pendingWebPermission.grant(pendingWebPermission.getResources());
            } else {
                pendingWebPermission.deny();
            }
            pendingWebPermission = null;
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }

    private class MagpieBridge {
        @JavascriptInterface
        public String getCloudBackupStatus() {
            JSONObject obj = new JSONObject();
            SharedPreferences prefs = getSharedPreferences(PREFS_CLOUD, MODE_PRIVATE);
            String uriStr = prefs.getString(KEY_CLOUD_URI, null);
            try {
                obj.put("supported", true);
                obj.put("linked", uriStr != null && !uriStr.isEmpty());
                obj.put("fileName", prefs.getString(KEY_CLOUD_NAME, "magpie-nest-backup.magpie.json"));
                obj.put("providerLabel", prefs.getString(KEY_CLOUD_PROVIDER, "Cloud Drive"));
                obj.put("lastSyncedAt", prefs.getLong(KEY_CLOUD_SYNCED, 0L));
            } catch (Exception ignored) {}
            return obj.toString();
        }

        @JavascriptInterface
        public void signInToOneDrive() {
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(oneDrive.signInUrl())));
                } catch (Exception e) {
                    Log.w("Magpie", "Could not open OneDrive sign-in", e);
                    JSONObject res = new JSONObject();
                    try { res.put("ok", false); res.put("error", "Couldn’t open a browser to sign in to OneDrive."); } catch (Exception ignored) {}
                    sendCloudCallback(res);
                }
            });
        }

        @JavascriptInterface
        public void pickNewCloudBackupFile(String suggestedName, String providerHint, String initialJson) {
            pendingCloudInitialJson = initialJson;
            pendingCloudProviderHint = providerHint;
            runOnUiThread(() -> {
                Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("application/json");
                intent.putExtra(Intent.EXTRA_TITLE, suggestedName != null ? suggestedName : "magpie-nest-backup.magpie.json");
                if ("Google Drive".equals(providerHint)) {
                    // Opens the picker in Drive (its first account) instead of the last folder used.
                    // If Drive isn't there under this name, Android falls back to its usual start.
                    intent.putExtra(DocumentsContract.EXTRA_INITIAL_URI,
                        DocumentsContract.buildRootUri("com.google.android.apps.docs.storage", "1"));
                }
                startActivityForResult(intent, REQ_CLOUD_CREATE);
            });
        }

        @JavascriptInterface
        public void linkExistingCloudBackupFile(String providerHint) {
            pendingCloudProviderHint = providerHint;
            runOnUiThread(() -> {
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/json", "text/plain", "application/octet-stream"});
                startActivityForResult(intent, REQ_CLOUD_OPEN);
            });
        }

        @JavascriptInterface
        public void writeCloudBackup(final String json) {
            SharedPreferences prefs = getSharedPreferences(PREFS_CLOUD, MODE_PRIVATE);
            final String uriStr = prefs.getString(KEY_CLOUD_URI, null);
            if (uriStr == null || uriStr.isEmpty()) {
                JSONObject res = new JSONObject();
                try { res.put("ok", false); res.put("unlinked", true); } catch (Exception ignored) {}
                sendCloudCallback(res);
                return;
            }
            new Thread(() -> {
                JSONObject res = new JSONObject();
                try {
                    if (ONEDRIVE_LINK.equals(uriStr)) oneDrive.write(json);
                    else writeTextToUri(Uri.parse(uriStr), json);
                    long now = System.currentTimeMillis();
                    prefs.edit().putLong(KEY_CLOUD_SYNCED, now).apply();
                    res.put("ok", true);
                    res.put("lastSyncedAt", now);
                } catch (Exception e) {
                    try { res.put("ok", false); res.put("error", e.getMessage() != null ? e.getMessage() : "Could not write cloud backup."); } catch (Exception ignored) {}
                }
                sendCloudCallback(res);
            }).start();
        }

        @JavascriptInterface
        public void readCloudBackup() {
            SharedPreferences prefs = getSharedPreferences(PREFS_CLOUD, MODE_PRIVATE);
            final String uriStr = prefs.getString(KEY_CLOUD_URI, null);
            if (uriStr == null || uriStr.isEmpty()) {
                JSONObject res = new JSONObject();
                try { res.put("ok", false); res.put("unlinked", true); } catch (Exception ignored) {}
                sendCloudCallback(res);
                return;
            }
            new Thread(() -> {
                JSONObject res = new JSONObject();
                try {
                    String content = ONEDRIVE_LINK.equals(uriStr) ? oneDrive.read() : readTextFromUri(Uri.parse(uriStr));
                    res.put("ok", true);
                    if (content != null) res.put("content", content);
                    else res.put("empty", true);
                } catch (Exception e) {
                    try { res.put("ok", false); res.put("error", e.getMessage() != null ? e.getMessage() : "Could not read cloud backup."); } catch (Exception ignored) {}
                }
                sendCloudCallback(res);
            }).start();
        }

        @JavascriptInterface
        public void unlinkCloudBackup() {
            SharedPreferences prefs = getSharedPreferences(PREFS_CLOUD, MODE_PRIVATE);
            String uriStr = prefs.getString(KEY_CLOUD_URI, null);
            if (ONEDRIVE_LINK.equals(uriStr)) {
                oneDrive.signOut();
            } else if (uriStr != null) {
                try {
                    getContentResolver().releasePersistableUriPermission(
                        Uri.parse(uriStr),
                        Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                    );
                } catch (Exception ignored) {}
            }
            prefs.edit().clear().apply();
        }

        @JavascriptInterface
        public void shareImage(String dataUrl, String filename, String caption) {
            try {
                int comma = dataUrl.indexOf(',');
                if (comma < 0) return;
                byte[] bytes = Base64.decode(dataUrl.substring(comma + 1), Base64.DEFAULT);
                File dir = new File(getCacheDir(), "shared");
                if (!dir.exists()) dir.mkdirs();
                String safeName = filename.replaceAll("[^a-zA-Z0-9._-]", "_");
                try (FileOutputStream fos = new FileOutputStream(new File(dir, safeName))) { fos.write(bytes); }
                Uri uri = Uri.parse("content://" + MagpieShareProvider.AUTHORITY + "/" + safeName);
                Intent share = new Intent(Intent.ACTION_SEND);
                share.setType("image/png");
                share.putExtra(Intent.EXTRA_STREAM, uri);
                if (caption != null) share.putExtra(Intent.EXTRA_TEXT, caption);
                share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivity(Intent.createChooser(share, "Fine."));
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void exportNestFile(String json, String filename) {
            try {
                File dir = new File(getCacheDir(), "shared");
                if (!dir.exists()) dir.mkdirs();
                String safeName = filename.replaceAll("[^a-zA-Z0-9._-]", "_");
                try (FileOutputStream fos = new FileOutputStream(new File(dir, safeName))) { fos.write(json.getBytes(StandardCharsets.UTF_8)); }
                Uri uri = Uri.parse("content://" + MagpieShareProvider.AUTHORITY + "/" + safeName);
                Intent share = new Intent(Intent.ACTION_SEND);
                share.setType("application/json");
                share.putExtra(Intent.EXTRA_STREAM, uri);
                share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivity(Intent.createChooser(share, "Export Magpie Nest"));
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void installUpdate() {
            runOnUiThread(MainActivity.this::installUpdate);
        }

        @JavascriptInterface
        public String perchStatus() {
            return "{\"out\":" + PerchService.out() + ",\"auto\":" + PerchService.auto(MainActivity.this) + "}";
        }

        @JavascriptInterface
        public void startPerch() {
            runOnUiThread(() -> startActivity(new Intent(MainActivity.this, PerchActivity.class)));
        }

        @JavascriptInterface
        public void stopPerch() {
            PerchService.callHome();
        }

        @JavascriptInterface
        public void setPerchAuto(boolean on) {
            PerchService.setAuto(MainActivity.this, on);
        }

        @JavascriptInterface
        public void setSounds(boolean on) { Voice.setOn(MainActivity.this, on); }

        @JavascriptInterface
        public boolean phoneIsQuiet() { return Voice.phoneIsQuiet(MainActivity.this); }

        @JavascriptInterface
        public void haptic(String kind) {
            try {
                Vibrator v = (Vibrator) getSystemService(VIBRATOR_SERVICE);
                if (v == null || !v.hasVibrator()) return;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    v.vibrate(VibrationEffect.createOneShot("mine".equals(kind) ? 35 : 16, VibrationEffect.DEFAULT_AMPLITUDE));
                }
            } catch (Exception ignored) {}
        }
    }
}
