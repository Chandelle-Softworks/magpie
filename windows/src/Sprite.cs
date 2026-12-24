using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Windows.Forms;

namespace Magpie
{
    /// <summary>A picture lying over everything else, in its own shape: the branch, a bubble, buttons, a thing falling. It never takes the keyboard.</summary>
    class Sprite : Form
    {
        public static readonly Color Ink = Color.FromArgb(0x0D, 0x15, 0x26), Paper = Color.FromArgb(0xF8, 0xF1, 0xE0), Gold = Color.FromArgb(0xF4, 0xC4, 0x30);
        readonly bool through;
        Bitmap picture;
        byte alpha = 255;

        public Sprite(bool clickThrough)
        {
            through = clickThrough;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            AutoScaleMode = AutoScaleMode.None;
            Text = "Magpie";
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams p = base.CreateParams;
                p.ExStyle |= Win.Layered | Win.ToolWindow | Win.NoActivate | Win.TopMost | (through ? Win.ClickThrough : 0);
                return p;
            }
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == 0x21) { m.Result = new IntPtr(3); return; } // WM_MOUSEACTIVATE: no, thank you
            base.WndProc(ref m);
        }

        /// <summary>Takes over the picture.</summary>
        public void Draw(Bitmap now, int x, int y)
        {
            if (picture != null && picture != now) picture.Dispose();
            picture = now;
            Win.Paint(Handle, picture, x, y, alpha);
            if (!Visible) Show();
        }

        public void Fade(byte to, int x, int y) { alpha = to; Win.Paint(Handle, picture, x, y, alpha); }

        protected override void Dispose(bool disposing)
        {
            if (disposing && picture != null) picture.Dispose();
            base.Dispose(disposing);
        }

        public static Bitmap Canvas(int w, int h, Action<Graphics> draw)
        {
            var made = new Bitmap(Math.Max(1, w), Math.Max(1, h), System.Drawing.Imaging.PixelFormat.Format32bppPArgb);
            using (Graphics g = Graphics.FromImage(made))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                draw(g);
            }
            return made;
        }

        public static Font Letters(float px, FontStyle style = FontStyle.Regular) { return new Font("Segoe UI", px, style, GraphicsUnit.Pixel); }

        public static void Rounded(Graphics g, Color colour, RectangleF r, float radius)
        {
            using (var path = new GraphicsPath())
            using (var brush = new SolidBrush(colour))
            {
                float d = Math.Min(radius * 2, Math.Min(r.Width, r.Height));
                path.AddArc(r.X, r.Y, d, d, 180, 90);
                path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
                path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
                path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
                path.CloseFigure();
                g.FillPath(brush, path);
            }
        }

        /// <summary>What she says, on a scrap of paper.</summary>
        public static Bitmap Bubble(string text, float dp, float widest)
        {
            using (Font font = Letters(14 * dp))
            {
                SizeF size;
                using (var probe = new Bitmap(1, 1)) using (Graphics g = Graphics.FromImage(probe)) size = g.MeasureString(text, font, (int)(widest - 24 * dp));
                int w = (int)Math.Ceiling(size.Width + 24 * dp), h = (int)Math.Ceiling(size.Height + 18 * dp);
                return Canvas(w, h, g =>
                {
                    Rounded(g, Paper, new RectangleF(0, 0, w, h), 14 * dp);
                    using (var ink = new SolidBrush(Ink)) g.DrawString(text, font, ink, new RectangleF(12 * dp, 9 * dp, size.Width + 1, size.Height + 1));
                });
            }
        }
    }

    /// <summary>Keep, drop, swap or edit.</summary>
    sealed class Choices : Sprite
    {
        readonly string[] names;
        readonly Action[] actions;
        readonly float dp, each;
        int over = -1;
        Point at;

        public Choices(float dp, string[] names, Action[] actions) : base(false)
        {
            this.dp = dp;
            this.names = names;
            this.actions = actions;
            each = 58 * dp;
            Cursor = Cursors.Hand;
        }

        public Size Room { get { return new Size((int)(each * names.Length + 12 * dp), (int)(40 * dp)); } }

        public void Put(Point where) { at = where; Redraw(); }

        void Redraw()
        {
            Draw(Canvas(Room.Width, Room.Height, g =>
            {
                Rounded(g, Paper, new RectangleF(0, 0, Room.Width, Room.Height), 20 * dp);
                using (Font font = Letters(15 * dp))
                using (var ink = new SolidBrush(Ink))
                using (var middle = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
                    for (int i = 0; i < names.Length; i++)
                    {
                        var r = new RectangleF(6 * dp + i * each, 5 * dp, each, Room.Height - 10 * dp);
                        if (i == over) Rounded(g, Gold, r, 15 * dp);
                        g.DrawString(names[i], font, ink, r, middle);
                    }
            }), at.X, at.Y);
        }

        int Under(int x) { int i = (int)Math.Floor((x - 6 * dp) / each); return i >= 0 && i < names.Length ? i : -1; }

        protected override void OnMouseMove(MouseEventArgs e) { if (Under(e.X) != over) { over = Under(e.X); Redraw(); } }
        protected override void OnMouseLeave(EventArgs e) { over = -1; Redraw(); }
        protected override void OnMouseUp(MouseEventArgs e) { if (e.Button == MouseButtons.Left && Under(e.X) >= 0) actions[Under(e.X)](); }
    }
}
