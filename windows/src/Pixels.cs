using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace Magpie
{
    /// <summary>Sums on pictures of the screen, as in Pixels.java. Windows keeps its colours as blue, green, red.</summary>
    static class Pixels
    {
        public static byte[] Bytes(Bitmap picture)
        {
            int w = picture.Width, h = picture.Height;
            var to = new byte[w * h * 4];
            BitmapData bits = picture.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
            Marshal.Copy(bits.Scan0, to, 0, to.Length);
            picture.UnlockBits(bits);
            return to;
        }

        /// <summary>The box of a picture at another size, as red, green, blue, alpha. Averages all the pixels under each new one, so a shrunken picture keeps its glints.</summary>
        public static byte[] Piece(byte[] from, int w, int h, double x0, double y0, double bw, double bh, int outW, int outH)
        {
            var to = new byte[outW * outH * 4];
            double sx = bw / outW, sy = bh / outH;
            for (int j = 0, o = 0; j < outH; j++)
            {
                int top = Clamp((int)Math.Floor(y0 + j * sy), h - 1), bottom = Clamp(Math.Max(top + 1, (int)Math.Ceiling(y0 + (j + 1) * sy)), h);
                for (int i = 0; i < outW; i++)
                {
                    int left = Clamp((int)Math.Floor(x0 + i * sx), w - 1), right = Clamp(Math.Max(left + 1, (int)Math.Ceiling(x0 + (i + 1) * sx)), w);
                    int r = 0, g = 0, b = 0, n = 0;
                    for (int row = top; row < bottom; row++)
                        for (int p = (row * w + left) * 4, end = (row * w + right) * 4; p < end; p += 4) { b += from[p]; g += from[p + 1]; r += from[p + 2]; n++; }
                    to[o++] = (byte)(r / n);
                    to[o++] = (byte)(g / n);
                    to[o++] = (byte)(b / n);
                    to[o++] = 255;
                }
            }
            return to;
        }

        static int Clamp(int v, int max) { return Math.Max(0, Math.Min(max, v)); }

        /// <summary>In how many places two grids differ by more than that.</summary>
        public static int Places(float[] a, float[] b, float more)
        {
            if (a == null || b == null || a.Length != b.Length) return int.MaxValue;
            int n = 0;
            for (int i = 0; i < a.Length; i++) if (a[i] >= 0 && b[i] >= 0 && Math.Abs(a[i] - b[i]) > more) n++;
            return n;
        }

        /// <summary>Average difference of two grids, where both have a value (below 0 is none).</summary>
        public static float Difference(float[] a, float[] b)
        {
            if (a == null || b == null || a.Length != b.Length) return 255;
            float sum = 0;
            int n = 0;
            for (int i = 0; i < a.Length; i++)
            {
                if (a[i] < 0 || b[i] < 0) continue;
                sum += Math.Abs(a[i] - b[i]);
                n++;
            }
            return n == 0 ? 0 : sum / n;
        }
    }
}
