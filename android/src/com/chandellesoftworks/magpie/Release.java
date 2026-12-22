package com.chandellesoftworks.magpie;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** A published build, and the version ordering used to decide whether it is newer. No Android classes, so CI can test it. */
final class Release {
    private static final Pattern APK = Pattern.compile("Magpie-v(\\d+\\.\\d+\\.\\d+)\\.apk");

    final String name, url, digest;
    final long length;

    Release(String name, String url, long length, String digest) {
        this.name = name;
        this.url = url;
        this.length = length;
        this.digest = digest;
    }

    /**
     * The newest Android build listed in chandelle-releases/magpie/latest.json, or null when none is
     * newer than installed. Volet Ballet writes that file when a release is published. The version
     * comes from the file name, because the version field there is free text.
     */
    static Release fromFeed(String json, String installed) throws JSONException {
        JSONObject platforms = new JSONObject(json).getJSONObject("platforms");
        if (!platforms.has("android")) return null;
        JSONArray files = platforms.getJSONObject("android").getJSONArray("files");
        Release best = null;
        for (int i = 0; i < files.length(); i++) {
            JSONObject file = files.getJSONObject(i);
            Matcher m = APK.matcher(file.getString("name"));
            if (!m.matches() || !newer(m.group(1), best == null ? installed : best.name)) continue;
            String digest = file.isNull("digest") ? "" : file.optString("digest");
            best = new Release(m.group(1), file.getString("url"), file.getLong("size"), digest);
        }
        return best;
    }

    /** True when both are x.y.z and candidate is higher than installed. Anything else is never newer. */
    static boolean newer(String candidate, String installed) {
        long[] a = parts(candidate), b = parts(installed);
        if (a == null || b == null) return false;
        for (int i = 0; i < 3; i++) {
            if (a[i] != b[i]) return a[i] > b[i];
        }
        return false;
    }

    private static long[] parts(String version) {
        if (version == null || !version.matches("\\d{1,9}\\.\\d{1,9}\\.\\d{1,9}")) return null;
        String[] s = version.split("\\.");
        return new long[]{Long.parseLong(s[0]), Long.parseLong(s[1]), Long.parseLong(s[2])};
    }
}
