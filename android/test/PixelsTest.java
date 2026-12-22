package com.chandellesoftworks.magpie;

public class PixelsTest {
    public static void main(String[] args) {
        // 4 x 2, red going up by ten a pixel: 0 10 20 30 / 40 50 60 70
        byte[] src = new byte[4 * 2 * 4];
        for (int i = 0; i < 8; i++) { src[i * 4] = (byte) (i * 10); src[i * 4 + 1] = (byte) 200; }

        byte[] same = Pixels.piece(src, 4, 2, 0, 0, 4, 2, 4, 2);
        for (int i = 0; i < 8; i++) check(red(same, i) == i * 10, "same size keeps pixel " + i);
        check((same[1] & 255) == 200 && (same[3] & 255) == 255, "bright values and a solid picture");

        byte[] half = Pixels.piece(src, 4, 2, 0, 0, 4, 2, 2, 1);
        check(red(half, 0) == 25 && red(half, 1) == 45, "shrinking averages");

        byte[] corner = Pixels.piece(src, 4, 2, 2, 1, 2, 1, 2, 1);
        check(red(corner, 0) == 60 && red(corner, 1) == 70, "a box in the corner");

        byte[] outside = Pixels.piece(src, 4, 2, -3, -3, 20, 20, 5, 5);
        check(red(outside, 0) == 0 && red(outside, 24) == 70, "a box running off the screen");

        byte[] bigger = Pixels.piece(src, 4, 2, 0, 0, 2, 1, 8, 4);
        check(red(bigger, 0) == 0 && red(bigger, 7) == 10, "enlarging");

        check(Pixels.difference(null, new float[1]) == 255, "nothing to compare with");
        check(Pixels.difference(new float[] {1, -1, 5}, new float[] {3, 9, 5}) == 1, "skips blanks");
        check(Pixels.difference(new float[] {-1}, new float[] {4}) == 0, "all blank");
        System.out.println("Pixels: all good");
    }

    private static int red(byte[] img, int i) { return img[i * 4] & 255; }

    private static void check(boolean ok, String what) { if (!ok) throw new AssertionError(what); }
}
