package com.chandellesoftworks.magpie;

/** A published build, and the version ordering used to decide whether it is newer. Plain Java, so CI can test it. */
final class Release {
    final String name, url, digest;
    final long length;

    Release(String name, String url, long length, String digest) {
        this.name = name;
        this.url = url;
        this.length = length;
        this.digest = digest;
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
