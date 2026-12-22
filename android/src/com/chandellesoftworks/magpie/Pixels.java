package com.chandellesoftworks.magpie;

/** Sums on pictures of the screen. No Android classes here, so it can be tested on a plain JVM. */
final class Pixels {
    /**
     * The box (x0, y0, bw, bh) of an RGBA picture, at another size. Averages all the pixels under each
     * new one, so a shrunken picture keeps its glints.
     */
    static byte[] piece(byte[] src, int w, int h, double x0, double y0, double bw, double bh, int outW, int outH) {
        byte[] out = new byte[outW * outH * 4];
        double sx = bw / outW, sy = bh / outH;
        for (int j = 0, o = 0; j < outH; j++) {
            int top = clamp((int) Math.floor(y0 + j * sy), h - 1);
            int bottom = clamp(Math.max(top + 1, (int) Math.ceil(y0 + (j + 1) * sy)), h);
            for (int i = 0; i < outW; i++) {
                int left = clamp((int) Math.floor(x0 + i * sx), w - 1);
                int right = clamp(Math.max(left + 1, (int) Math.ceil(x0 + (i + 1) * sx)), w);
                int r = 0, g = 0, b = 0, n = 0;
                for (int row = top; row < bottom; row++) {
                    for (int p = (row * w + left) * 4, end = (row * w + right) * 4; p < end; p += 4) {
                        r += src[p] & 255;
                        g += src[p + 1] & 255;
                        b += src[p + 2] & 255;
                        n++;
                    }
                }
                out[o++] = (byte) (r / n);
                out[o++] = (byte) (g / n);
                out[o++] = (byte) (b / n);
                out[o++] = (byte) 255;
            }
        }
        return out;
    }

    private static int clamp(int v, int max) { return Math.max(0, Math.min(max, v)); }

    /** Average difference of two grids, where both have a value (below 0 is none). */
    static float difference(float[] a, float[] b) {
        if (a == null || b == null) return 255;
        float sum = 0;
        int n = 0;
        for (int i = 0; i < a.length; i++) {
            if (a[i] < 0 || b[i] < 0) continue;
            sum += Math.abs(a[i] - b[i]);
            n++;
        }
        return n == 0 ? 0 : sum / n;
    }

    private Pixels() {}
}
