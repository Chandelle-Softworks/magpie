using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Win32;

namespace Magpie
{
    /// <summary>What Windows itself has to be asked for.</summary>
    static class Win
    {
        public const int NoActivate = 0x08000000, ToolWindow = 0x80, TopMost = 0x8, Layered = 0x80000, ClickThrough = 0x20,
            NoRedirectionBitmap = 0x00200000;
        const uint SwpNoSize = 1, SwpNoMove = 2, SwpNoZOrder = 4, SwpNoActivate = 0x10;
        static readonly IntPtr HwndTopMost = new IntPtr(-1);

        [StructLayout(LayoutKind.Sequential)] public struct Pt { public int X, Y; public Pt(int x, int y) { X = x; Y = y; } }
        [StructLayout(LayoutKind.Sequential)] struct Blend { public byte Op, Flags, Alpha, Format; }
        [StructLayout(LayoutKind.Sequential)] struct LastInput { public uint Size, Time; }

        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int ht, uint flags);
        [DllImport("user32.dll")] public static extern bool SetLayeredWindowAttributes(IntPtr h, uint key, byte alpha, uint flags);
        [DllImport("user32.dll", SetLastError = true)] static extern bool UpdateLayeredWindow(IntPtr h, IntPtr screen, ref Pt at, ref Pt size, IntPtr from, ref Pt fromAt, uint key, ref Blend blend, uint flags);
        [DllImport("user32.dll")] static extern bool SetWindowDisplayAffinity(IntPtr h, uint affinity);
        [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
        [DllImport("user32.dll")] static extern int GetSystemMetrics(int which);
        [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput info);
        [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
        [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
        [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(Pt p, uint flags);
        [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr icon);
        [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr monitor, int type, out uint x, out uint y);
        [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
        [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr thing);
        [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr thing);
        [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
        [DllImport("gdi32.dll")] static extern int SetStretchBltMode(IntPtr dc, int mode);
        [DllImport("gdi32.dll")] static extern bool StretchBlt(IntPtr to, int x, int y, int w, int h, IntPtr from, int fx, int fy, int fw, int fh, uint how);
        [DllImport("dwmapi.dll")] public static extern int DwmFlush();
        [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int which, ref int value, int size);

        public static void Move(IntPtr h, int x, int y) { SetWindowPos(h, IntPtr.Zero, x, y, 0, 0, SwpNoSize | SwpNoZOrder | SwpNoActivate); }
        /// <summary>Over everything, where it is. Layered windows move without telling their form, so its Bounds are no guide.</summary>
        public static void Raise(IntPtr h) { SetWindowPos(h, HwndTopMost, 0, 0, 0, 0, SwpNoMove | SwpNoSize | SwpNoActivate); }
        public static void Place(IntPtr h, Rectangle r) { SetWindowPos(h, HwndTopMost, r.X, r.Y, r.Width, r.Height, SwpNoActivate); }

        /// <summary>Keeps a window out of pictures of the screen, or lets it back in. False where Windows can't.</summary>
        public static bool Unseen(IntPtr h, bool on) { return SetWindowDisplayAffinity(h, on ? 0x11u : 0u); }

        public static void DarkTitle(IntPtr h, bool dark) { int on = dark ? 1 : 0; DwmSetWindowAttribute(h, 20, ref on, 4); }

        /// <summary>True when Windows itself is set to its light theme for apps.</summary>
        public static bool LightTheme()
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"))
                {
                    object v = key == null ? null : key.GetValue("AppsUseLightTheme");
                    return v is int && (int)v == 1;
                }
            }
            catch { return false; }
        }

        /// <summary>Pixels to a dp on the screen that point is on.</summary>
        public static float Scale(Point p)
        {
            uint x, y;
            return GetDpiForMonitor(MonitorFromPoint(new Pt(p.X, p.Y), 2), 0, out x, out y) == 0 ? x / 96f : 1;
        }

        public static bool MainButtonDown { get { return GetAsyncKeyState(GetSystemMetrics(23) != 0 ? 2 : 1) < 0; } }

        /// <summary>How long nobody has touched the mouse or keyboard, in ms.</summary>
        public static uint Idle
        {
            get
            {
                var info = new LastInput { Size = 8 };
                return GetLastInputInfo(ref info) ? unchecked((uint)Environment.TickCount - info.Time) : 0;
            }
        }

        /// <summary>A piece of the screen, at another size.</summary>
        public static Bitmap Screenshot(Rectangle from, int w, int h)
        {
            var picture = new Bitmap(w, h, System.Drawing.Imaging.PixelFormat.Format32bppRgb);
            IntPtr screen = GetDC(IntPtr.Zero);
            try
            {
                using (Graphics g = Graphics.FromImage(picture))
                {
                    IntPtr to = g.GetHdc();
                    SetStretchBltMode(to, 3);
                    bool ok = StretchBlt(to, 0, 0, w, h, screen, from.X, from.Y, from.Width, from.Height, 0x00CC0020);
                    g.ReleaseHdc(to);
                    if (ok) return picture;
                }
            }
            finally { ReleaseDC(IntPtr.Zero, screen); }
            picture.Dispose();
            return null;
        }

        /// <summary>Shows a picture as a window of its own shape.</summary>
        public static void Paint(IntPtr h, Bitmap picture, int x, int y, byte alpha)
        {
            IntPtr screen = GetDC(IntPtr.Zero), dc = CreateCompatibleDC(screen), bits = picture.GetHbitmap(Color.FromArgb(0)), old = SelectObject(dc, bits);
            Pt at = new Pt(x, y), size = new Pt(picture.Width, picture.Height), from = new Pt(0, 0);
            var blend = new Blend { Op = 0, Flags = 0, Alpha = alpha, Format = 1 };
            UpdateLayeredWindow(h, screen, ref at, ref size, dc, ref from, 0, ref blend, 2);
            SelectObject(dc, old);
            DeleteObject(bits);
            DeleteDC(dc);
            ReleaseDC(IntPtr.Zero, screen);
        }
    }

    /// <summary>Whether something is playing on this PC, so that she never talks over it.</summary>
    static class Speaker
    {
        [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class Enumerator { }
        [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IEnumerator { int NotUsed(); [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IDevice device); }
        [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IDevice { [PreserveSig] int Activate(ref Guid id, int context, IntPtr with, [MarshalAs(UnmanagedType.IUnknown)] out object made); }
        [ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IMeter { [PreserveSig] int GetPeakValue(out float peak); }
        [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int state);

        /// <summary>Something is playing, or a game, a presentation or do not disturb is on.</summary>
        public static bool Busy
        {
            get
            {
                try
                {
                    int state;
                    if (SHQueryUserNotificationState(out state) == 0 && state != 5 && state != 7) return true; // 5 and 7: nothing in the way
                    IDevice device;
                    if (((IEnumerator)new Enumerator()).GetDefaultAudioEndpoint(0, 1, out device) != 0) return true;
                    Guid id = typeof(IMeter).GUID;
                    object meter;
                    float peak;
                    return device.Activate(ref id, 23, IntPtr.Zero, out meter) == 0 && ((IMeter)meter).GetPeakValue(out peak) == 0 && peak > 0.0001f;
                }
                catch (Exception e) { Log.Write("Sound: " + e.Message); return true; }
            }
        }
    }
}
