package com.chandellesoftworks.magpie;

public class ReleaseTest {
    public static void main(String[] args) {
        check(Release.newer("0.7.0", "0.6.0"), "next minor");
        check(Release.newer("0.10.0", "0.9.9"), "numbers, not text");
        check(Release.newer("1.0.0", "0.99.99"), "next major");
        check(!Release.newer("0.7.0", "0.7.0"), "same");
        check(!Release.newer("0.6.0", "0.7.0"), "older");
        check(!Release.newer("0.8.0-beta", "0.7.0"), "not x.y.z");
        check(!Release.newer("0.8", "0.7.0"), "too short");
        System.out.println("Release checks passed");
    }

    private static void check(boolean ok, String what) {
        if (!ok) throw new AssertionError(what);
    }
}
