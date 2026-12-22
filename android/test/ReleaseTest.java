package com.chandellesoftworks.magpie;

public class ReleaseTest {
    public static void main(String[] args) throws Exception {
        check(Release.newer("0.7.0", "0.6.0"), "next minor");
        check(Release.newer("0.10.0", "0.9.9"), "numbers, not text");
        check(Release.newer("1.0.0", "0.99.99"), "next major");
        check(!Release.newer("0.7.0", "0.7.0"), "same");
        check(!Release.newer("0.6.0", "0.7.0"), "older");
        check(!Release.newer("0.8.0-beta", "0.7.0"), "not x.y.z");
        check(!Release.newer("0.8", "0.7.0"), "too short");
        String feed = "{\"name\":\"Magpie\",\"platforms\":{\"android\":{\"version\":\"Magpie v0.10.1\",\"tag\":\"magpie-v0.10.1\",\"files\":["
                + "{\"name\":\"notes.txt\",\"url\":\"https://example.com/notes\",\"size\":1},"
                + "{\"name\":\"Magpie-v0.10.1.apk\",\"url\":\"https://example.com/apk\",\"size\":42,\"digest\":\"sha256:ab\"}]}}}";
        Release r = Release.fromFeed(feed, "0.10.0");
        check(r != null && r.name.equals("0.10.1") && r.url.equals("https://example.com/apk")
                && r.length == 42 && r.digest.equals("sha256:ab"), "newer build in the feed");
        check(Release.fromFeed(feed, "0.10.1") == null, "feed has the installed build");
        check(Release.fromFeed("{\"platforms\":{}}", "0.10.0") == null, "nothing for Android yet");
        // A local run can pass a real latest.json and an installed version.
        if (args.length == 2) {
            Release live = Release.fromFeed(new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(args[0])), "UTF-8"), args[1]);
            System.out.println("Feed offers: " + (live == null ? "nothing" : live.name + " " + live.url + " " + live.length + " " + live.digest));
        }
        System.out.println("Release checks passed");
    }

    private static void check(boolean ok, String what) {
        if (!ok) throw new AssertionError(what);
    }
}
