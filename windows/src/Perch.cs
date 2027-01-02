using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace Magpie
{
    /// <summary>
    /// A window you can see through and click through, with a page in it. Hers is as large as the page's view of the screen and flies
    /// along with her (web/perch-bird.js). What she thinks with (web/perch.js) has one too, where nobody sees it.
    /// </summary>
    sealed class Glass : Form
    {
        public readonly Page Page = new Page { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.Transparent };

        public Glass(Rectangle at)
        {
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            AutoScaleMode = AutoScaleMode.None;
            Text = "Magpie";
            Bounds = at;
            Controls.Add(Page);
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams p = base.CreateParams;
                p.ExStyle |= Win.Layered | Win.ClickThrough | Win.NoRedirectionBitmap | Win.ToolWindow | Win.NoActivate | Win.TopMost;
                return p;
            }
        }

        protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); Win.SetLayeredWindowAttributes(Handle, 0, 255, 2); }
        protected override void OnPaintBackground(PaintEventArgs e) { }
        protected override void WndProc(ref Message m) { if (m.Msg == 0x02E0) return; base.WndProc(ref m); } // its size is set here, not by Windows
    }

    /// <summary>
    /// The magpie over other windows: PerchService.java, for Windows. Click her, then click what you want, or wait and she takes the
    /// shiniest thing on the screen; click her while she carries something to keep, drop, swap or edit it. Left alone she watches
    /// what scrolls by. What to take is decided in web/perch.js and how she flies in web/perch-bird.js. Pictures of the screen stay in memory.
    /// </summary>
    sealed class Perch
    {
        // The same as in PerchService.java, in ms
        const int ShowOff = 3500, Glance = 700, MovingLook = 900, Lost = 25000, Aim = 4000, Choose = 8000, BubbleFor = 5000, Astray = 12000, AnotherDive = 4000;
        const float Changed = 5f, Moving = 1.5f;
        // One photo is a small part of a desktop, so it also counts when this many places in the grid change this much. Something small may be playing, so then she rests longer.
        const int SomePlaces = 8, PartRest = 3000, Restless = 30000;
        const float PlaceChanged = 24f;
        const int ThumbW = 48, ThumbH = 30;
        const int View = 320;       // dp, as in perch-bird.js
        const float Loot = 54;      // dp, as in perch-bird.js

        Screen screen;
        float dp;
        readonly Glass bird;
        readonly Sprite wood = new Sprite(true), touch = new Sprite(false);
        Glass mind;
        Sprite bubble, aiming, homeSpot;
        Choices choices;
        Bitmap woodPicture, loot;
        float woodX, woodY;         // where on it she stands, in dp
        PointF view, spot;          // dp: where on the screen her window is, and where in it her body is
        SizeF seat = new SizeF(1, 1);

        bool birdReady, ready, looking, lookedAsked, flying = true, carrying, dragging, nestOpen, locked, leaving, openNestAfter;
        bool askAtHome, editing, swapping, pointed, outOfSight, stashed, hungry, done;
        string waking = "opening";
        int turn, wakeUps;
        Dictionary<string, object> ownPick;
        bool ownPickMade;
        public bool Auto = Settings.Get("auto", true);

        readonly Later keepIt = new Later(), hush = new Later(), herOwnPick = new Later(), lost = new Later(), astray = new Later();
        readonly Timer glancer = new Timer { Interval = Glance }, dragger = new Timer { Interval = 15 };
        float[] lastThumb, lookedThumb;
        bool glancing;
        long lookBegan, lookEnded, lookTook;
        readonly Eyes eyes;

        static long Now { get { return System.Diagnostics.Stopwatch.GetTimestamp() * 1000 / System.Diagnostics.Stopwatch.Frequency; } }

        // ---- Coming and going ----

        public Perch()
        {
            string on = Settings.Get("screen", "");
            screen = Array.Find(Screen.AllScreens, s => s.DeviceName == on) ?? Screen.PrimaryScreen;
            dp = Win.Scale(screen.Bounds.Location);
            eyes = new Eyes(() => looking || flying || carrying || nestOpen);
            bird = new Glass(new Rectangle(screen.Bounds.Left, screen.Bounds.Top, (int)(View * dp), (int)(View * dp)));
            bird.Page.Says += BirdSaid;
            bird.Page.Lost += () => { birdReady = false; bird.Page.Reload(); };
            touch.Cursor = Cursors.Hand;
            touch.MouseDown += Touched;
            glancer.Tick += delegate { TakeAGlance(); };
            dragger.Tick += delegate { Drag(); };
            SystemEvents.SessionSwitch += SessionSwitched;
            SystemEvents.DisplaySettingsChanged += ScreenChanged;
            wood.Show();
            bird.Show();
            Load(bird.Page, "perch-bird.html", null, null);
        }

        async void Load(Page page, string name, string answersTo, object answers)
        {
            try { await page.Open(name, answersTo, answers); }
            catch (Exception e)
            {
                if (done) return; // called home before the page was there
                Log.Write(e.ToString());
                MessageBox.Show("She couldn’t go out. " + e.Message, "Magpie");
                Gone();
            }
        }

        /// <summary>Whatever she has in her bill goes in the nest first; nobody told her to drop it.</summary>
        public void GoHome(bool openNest)
        {
            openNestAfter |= openNest;
            if (leaving) return;
            Log.Write("Going home");
            StopAiming();
            leaving = true;
            Hush();
            outOfSight = nestOpen || !birdReady;
            stashed = !carrying;
            if (carrying) Think("kept()");
            carrying = false;
            keepIt.Off();
            CloseChoices();
            flying = true;
            if (!outOfSight) Ask("leave");
            GoneYet();
            Later.Once(4000, Gone);
        }

        void GoneYet() { if (leaving && outOfSight && stashed) Gone(); }

        void Gone()
        {
            if (done) return;
            done = true;
            foreach (Later l in new[] { keepIt, hush, herOwnPick, lost, astray }) l.Off();
            glancer.Dispose();
            dragger.Dispose();
            SystemEvents.SessionSwitch -= SessionSwitched;
            SystemEvents.DisplaySettingsChanged -= ScreenChanged;
            foreach (Form f in new Form[] { bubble, aiming, homeSpot, choices, wood, touch, bird, mind }) if (f != null) f.Dispose();
            Log.Write("Home");
            App.CameHome(openNestAfter);
        }

        /// <summary>With the nest open she is in it, not on top of it.</summary>
        public void NestOpened(bool open)
        {
            if (nestOpen == open || done) return;
            nestOpen = open;
            if (open) StopAiming();
            if (open && carrying) Keep();
            Show();
        }

        void SessionSwitched(object s, SessionSwitchEventArgs e)
        {
            if (e.Reason != SessionSwitchReason.SessionLock && e.Reason != SessionSwitchReason.SessionUnlock) return;
            bird.BeginInvoke((Action)(() =>
            {
                locked = e.Reason == SessionSwitchReason.SessionLock;
                if (locked) { StopAiming(); Keep(); }
            }));
        }

        void ScreenChanged(object s, EventArgs e)
        {
            bird.BeginInvoke((Action)(() =>
            {
                if (done) return;
                StopAiming();
                if (choices != null) Keep();
                screen = Array.Find(Screen.AllScreens, x => x.DeviceName == screen.DeviceName) ?? Screen.PrimaryScreen;
                Settle();
            }));
        }

        // ---- Where she lives ----

        bool HomeLeft { get { return Settings.Get("left", false); } }
        float W { get { return screen.Bounds.Width / dp; } }
        float H { get { return screen.Bounds.Height / dp; } }

        /// <summary>Her spot, under her feet: near the edge she was last put at, facing in, clear of the taskbar. In dp.</summary>
        PointF Home
        {
            get
            {
                Rectangle room = screen.WorkingArea, all = screen.Bounds;
                float low = (room.Bottom - all.Top) / dp - 30, high = (room.Top - all.Top) / dp + 90;
                return new PointF(HomeLeft ? (room.Left - all.Left) / dp + 52 : (room.Right - all.Left) / dp - 52, Math.Max(high, Math.Min(low, Settings.Get("height", 0.3f) * H + 30)));
            }
        }

        /// <summary>Tells her how big the screen is and where on it she lives.</summary>
        void Settle()
        {
            dp = Win.Scale(new Point(screen.Bounds.Left + 1, screen.Bounds.Top + 1));
            Win.Place(bird.Handle, new Rectangle(X(view.X), Y(view.Y), (int)(View * dp), (int)(View * dp)));
            PointF home = Home;
            Ask("room", W, H, home.X, home.Y, HomeLeft ? "right" : "left");
            GrowWood();
        }

        int X(float at) { return screen.Bounds.Left + (int)Math.Round(at * dp); }
        int Y(float at) { return screen.Bounds.Top + (int)Math.Round(at * dp); }

        void GrowWood()
        {
            if (woodPicture == null || nestOpen) return;
            PointF home = Home;
            float w = woodPicture.Width / woodScale, h = woodPicture.Height / woodScale;
            Bitmap shown = Sprite.Canvas((int)Math.Round(w * dp), (int)Math.Round(h * dp), g =>
            {
                if (!HomeLeft) { g.TranslateTransform(w * dp, 0); g.ScaleTransform(-1, 1); }
                g.DrawImage(woodPicture, 0, 0, w * dp, h * dp);
            });
            wood.Draw(shown, X(HomeLeft ? home.X - woodX : home.X + woodX - w), Y(home.Y - woodY));
        }

        float woodScale = 1;        // pixels to a dp in its picture

        void Show()
        {
            bird.Visible = !nestOpen;
            wood.Visible = touch.Visible = !nestOpen;
            if (nestOpen) Hush(); else { Raise(); GrowWood(); }
            Ask("show", !nestOpen);
            if (flying && !nestOpen) astray.In(Astray, WentAstray);
        }

        /// <summary>Over everything, in this order: the branch, her, and what feels a click on her.</summary>
        void Raise()
        {
            foreach (Form f in new Form[] { wood, bird, touch }) if (f.Visible) Win.Raise(f.Handle);
        }

        // ---- What she is asked, and what she reports ----

        void Ask(string what, params object[] args) { bird.Page.Run("window.MagpieOver && " + Page.Call("MagpieOver." + what, args)); }

        /// <summary>Sends her off. Until she is done a click on her only counts when she is carrying something.</summary>
        void Fly(string errand, params object[] args)
        {
            flying = true;
            astray.In(Astray, WentAstray);
            Ask(errand, args);
        }

        void WentAstray()
        {
            if (nestOpen) return; // she flies on when it closes
            Log.Write("She did not come back");
            flying = false;
            Wake();
            if (carrying) Keep();
        }

        static float F(object number) { return Convert.ToSingle(number); }

        void BirdSaid(string what, object[] a)
        {
            if (done) return;
            switch (what)
            {
                case "moved":
                    view = new PointF(F(a[0]), F(a[1]));
                    Win.Move(bird.Handle, X(view.X), Y(view.Y));
                    if (touch.Visible) Win.Move(touch.Handle, X(view.X), Y(view.Y));
                    break;
                case "size":
                    seat = new SizeF(F(a[0]), F(a[1]));
                    // Felt but not seen: a picture that is all but clear, as large as she is
                    touch.Draw(Sprite.Canvas((int)(seat.Width * dp), (int)(seat.Height * dp), g =>
                    {
                        using (var hint = new SolidBrush(Color.FromArgb(1, 255, 255, 255))) g.FillEllipse(hint, 0, 0, seat.Width * dp, seat.Height * dp);
                    }), X(view.X), Y(view.Y));
                    if (nestOpen) touch.Visible = false;
                    break;
                case "open":
                    spot = new PointF(F(a[0]), F(a[1]));
                    Settle(); // the page is new, so whatever she was doing is over
                    Fly("home");
                    Show();
                    break;
                case "ready": birdReady = true; Log.Write("Out"); break;
                case "grabbed": if (flying && loot != null && !leaving) carrying = true; break;
                case "ate": break;
                case "done": Done((string)a[0], (bool)a[1]); break;
                case "fell": if (F(a[2]) > 0) Fall(F(a[0]), F(a[1]), F(a[2]), F(a[3])); else Fall(Middle.X, Middle.Y, Loot, 0); break;
                case "wood":
                    if (woodPicture != null) woodPicture.Dispose();
                    woodPicture = Picture((string)a[0]);
                    woodScale = woodPicture.Width / F(a[1]);
                    woodX = F(a[3]);
                    woodY = F(a[4]);
                    GrowWood();
                    Raise();
                    break;
                case "failed":
                    Log.Write("No bird to show: " + a[0]);
                    MessageBox.Show("This PC can’t draw her (" + a[0] + ").", "Magpie");
                    openNestAfter = true;
                    Gone();
                    break;
            }
        }

        PointF Middle { get { return new PointF(view.X + spot.X, view.Y + spot.Y); } }

        void Done(string errand, bool ok)
        {
            astray.Off();
            if (errand == "leave") { outOfSight = true; GoneYet(); return; }
            if (dragging || leaving) return;
            if (!ok) { Fly("home"); return; } // the way was cut off
            flying = false;
            Log.Write("Back on her branch");
            Wake();
            Raise();
            if (errand == "eat") Think("ate()");
            if (carrying) { if (askAtHome) OfferChoices(); else keepIt.In(ShowOff, Keep); }
        }

        static Bitmap Picture(string dataUrl)
        {
            using (var bytes = new MemoryStream(Convert.FromBase64String(dataUrl.Substring(dataUrl.IndexOf(',') + 1))))
            using (var read = new Bitmap(bytes)) return new Bitmap(read);
        }

        // ---- The page she thinks in ----

        /// <summary>Not before she has landed, or her first flight would stutter.</summary>
        void Wake()
        {
            if (mind != null || leaving) return;
            ready = false;
            waking = "opening";
            lost.In(Lost, GiveUp);
            mind = new Glass(new Rectangle(-32000, -32000, 64, 64));
            Glass mine = mind;
            mind.Page.Says += (what, a) => { if (mine == mind && !done) MindSaid(what, a); };
            mind.Page.Lost += () => { if (mine == mind) StartOver(); };
            mind.Show();
            Load(mind.Page, "perch.html", "eyes", eyes);
        }

        /// <summary>A new page in place of one that has died or stopped answering.</summary>
        void StartOver()
        {
            if (leaving || done) return;
            StopAiming();
            turn++;
            looking = false;
            Ask("search", false);
            if (carrying) // the page had it, and the page is gone
            {
                carrying = false;
                keepIt.Off();
                CloseChoices();
                Ask("letGo");
            }
            Glass old = mind;
            mind = null;
            if (old != null) old.Dispose();
            if (++wakeUps > 3)
            {
                MessageBox.Show("She keeps nodding off (" + waking + "). Send her out again.", "Magpie");
                openNestAfter = true;
                Gone();
                return;
            }
            Wake();
        }

        void GiveUp()
        {
            if (ready && !looking) return;
            Log.Write("She stopped answering, " + (ready ? "looking" : waking));
            if (ready && lookedAsked) Say("She lost her train of thought. Give her a moment, then click again.");
            StartOver();
        }

        void Think(string call) { if (mind != null) mind.Page.Run("window.MagpiePerch && MagpiePerch." + call + ";"); }

        void MindSaid(string what, object[] a)
        {
            switch (what)
            {
                case "saw": if (Convert.ToInt32(a[1]) == turn) Saw(Json.Of((string)a[0]) as Dictionary<string, object>); break;
                case "waking": waking = (string)a[0]; if (!ready || looking) lost.In(Lost, GiveUp); break;
                case "thinking": if (!ready || looking) lost.In(Lost, GiveUp); break; // slow is not lost
                case "ready": ready = true; lost.Off(); glancer.Start(); Log.Write("Awake"); break;
                case "failed": Log.Write("Couldn’t wake up: " + a[0]); MessageBox.Show("She couldn’t wake up: " + a[0], "Magpie"); openNestAfter = true; Gone(); break;
                case "mood": hungry = (bool)a[0]; break;
                case "fed":
                    int learned = Convert.ToInt32(a[0]);
                    Say(learned > 0 ? "Yum. She thought over " + learned + (learned == 1 ? " thing" : " things") + " you told her." : "Yum. She’s listening.");
                    App.Nest.PerchChanged(null);
                    break;
                case "scolded": if ((bool)a[0]) Ask("rouse"); else Say("She dropped it, but she’s too hungry to learn from it."); break;
                case "stashed":
                    Log.Write("In the nest: " + a[0]);
                    stashed = true;
                    if (editing) { editing = false; App.Nest.Edit((string)a[0]); }
                    else App.Nest.PerchChanged(null);
                    GoneYet();
                    break;
            }
        }

        // ---- Clicks and drags ----

        Point downAt;
        long downSince;
        bool strayed;

        void Touched(object s, MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Right) { App.Menu().Show(Cursor.Position); return; }
            if (e.Button != MouseButtons.Left) return;
            downAt = Cursor.Position;
            downSince = Now;
            strayed = false;
            dragger.Start(); // her window is on the move, so the mouse is followed from here
        }

        void Drag()
        {
            Point at = Cursor.Position;
            double far = Math.Sqrt(Math.Pow(at.X - downAt.X, 2) + Math.Pow(at.Y - downAt.Y, 2));
            if (Win.MainButtonDown)
            {
                if (!dragging)
                {
                    if (flying || leaving || far < 6 * dp) return;
                    dragging = true;
                    Hush();
                }
                strayed |= far > 24 * dp || Now - downSince > 350;
                if (!strayed) return;
                ShowHomeSpot(at);
                Ask("follow", (at.X - screen.Bounds.Left) / dp, (at.Y - screen.Bounds.Top) / dp); // she comes along, flying
                return;
            }
            dragger.Stop();
            bool dragged = dragging && strayed, toHome = dragged && OverHomeSpot(at);
            dragging = false;
            if (homeSpot != null) { homeSpot.Dispose(); homeSpot = null; }
            if (leaving) return;
            if (!dragged) { Clicked(); return; }
            if (toHome) { GoHome(true); return; }
            Screen to = Screen.FromPoint(at);
            if (to.DeviceName != screen.DeviceName)
            {
                screen = to;
                dp = Win.Scale(at);
                Ask("moveTo", (at.X - to.Bounds.Left) / dp, (at.Y - to.Bounds.Top) / dp);
            }
            Settings.Set("screen", screen.DeviceName);
            Settings.Set("left", at.X < screen.Bounds.Left + screen.Bounds.Width / 2);
            Settings.Set("height", (at.Y - screen.Bounds.Top) / (float)screen.Bounds.Height);
            Settle();
            Fly("home");
        }

        Point HomeSpotMiddle { get { return new Point(screen.WorkingArea.Left + screen.WorkingArea.Width / 2, screen.WorkingArea.Bottom - (int)(70 * dp)); } }
        bool OverHomeSpot(Point p) { return Math.Abs(p.X - HomeSpotMiddle.X) < 60 * dp && Math.Abs(p.Y - HomeSpotMiddle.Y) < 60 * dp; }

        void ShowHomeSpot(Point mouse)
        {
            bool over = OverHomeSpot(mouse);
            if (homeSpot != null && homeSpot.Tag.Equals(over)) return;
            if (homeSpot == null) homeSpot = new Sprite(true);
            homeSpot.Tag = over;
            int side = (int)(84 * dp);
            homeSpot.Draw(Sprite.Canvas(side, side, g =>
            {
                using (var gold = new SolidBrush(Color.FromArgb(over ? 255 : 180, Sprite.Gold))) g.FillEllipse(gold, 0, 0, side - 1, side - 1);
                using (Font font = Sprite.Letters((over ? 19 : 15) * dp))
                using (var ink = new SolidBrush(Sprite.Ink))
                using (var middle = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
                    g.DrawString("Home", font, ink, new RectangleF(0, 0, side, side), middle);
            }), HomeSpotMiddle.X - side / 2, HomeSpotMiddle.Y - side / 2);
        }

        void Clicked()
        {
            if (leaving) return;
            Log.Write("Clicked" + (carrying ? ", carrying" : flying ? ", flying" : looking && lookedAsked ? ", looking" : ""));
            if (carrying)
            {
                if (choices != null) Drop(); // clicked twice: she drops it, whatever else was on offer
                else if (flying) askAtHome = true;
                else OfferChoices();
            }
            else if (flying || looking && lookedAsked) return;
            else if (!ready) Say("She’s still waking up (" + waking + "). Give her a moment.");
            else
            {
                looking = false; // whatever she was looking at for herself can wait
                swapping = false;
                Look(true);
            }
        }

        // ---- Looking ----

        async void Look(bool asked)
        {
            if (looking || !ready || locked) return;
            looking = true;
            int mine = ++turn;
            pointed = false;
            lookedAsked = asked;
            eyes.Box = "null";
            if (asked)
            {
                // The thing you mean may be right behind her, so she is left out of the picture
                Hush();
                Form[] hers = { bird, wood };
                bool unseen = true;
                foreach (Form f in hers) unseen &= Win.Unseen(f.Handle, true);
                if (!unseen) foreach (Form f in hers) f.Visible = false;
                await Task.Run(() => { for (int i = 0; i < 4; i++) Win.DwmFlush(); });
                bool got = await TakeFrame();
                if (done) return;
                foreach (Form f in hers) { Win.Unseen(f.Handle, false); f.Visible = !nestOpen; }
                if (!unseen) Raise();
                if (mine != turn) return;
                if (!got) { looking = false; Say("Windows isn’t showing her the screen."); return; }
                StartAiming();
                if (swapping) return; // only what you point at will do
            }
            else
            {
                if (!await TakeFrame()) { if (mine == turn) looking = false; return; }
                if (done || mine != turn) return;
                eyes.Box = Json.Text(new Dictionary<string, object> { { "x", view.X / W }, { "y", view.Y / H }, { "w", seat.Width / W }, { "h", seat.Height / H } });
            }
            lost.In(Lost, GiveUp);
            Think("look(" + (asked ? "true" : "false") + "," + turn + ")");
        }

        async Task<bool> TakeFrame()
        {
            lookBegan = Now;
            Rectangle all = screen.Bounds;
            byte[] bytes = await Task.Run(() =>
            {
                using (Bitmap b = Win.Screenshot(all, all.Width, all.Height)) return b == null ? null : Pixels.Bytes(b);
            });
            if (bytes == null) return false;
            eyes.Frame = bytes;
            eyes.FrameW = all.Width;
            eyes.FrameH = all.Height;
            eyes.Dp = dp;
            lookedThumb = lastThumb;
            return true;
        }

        /// <summary>She has seen the screen and is thinking about it. Meanwhile you may point at what you want. Click her again, right-click or wait, and she takes her own pick.</summary>
        void StartAiming()
        {
            ownPick = null;
            ownPickMade = false;
            Rectangle all = screen.Bounds;
            aiming = new Sprite(false) { Cursor = Cursors.Cross };
            aiming.MouseUp += (s, e) =>
            {
                Point at = Cursor.Position;
                double x = (at.X - all.Left) / dp, y = (at.Y - all.Top) / dp;
                if (e.Button != MouseButtons.Left || Math.Sqrt(Math.Pow(x - Middle.X, 2) + Math.Pow(y - Middle.Y, 2)) < 40) HerOwnPick();
                else PointedAt(x, y);
            };
            var shade = new Bitmap(all.Width, all.Height, PixelFormat.Format32bppPArgb);
            using (Graphics g = Graphics.FromImage(shade)) g.Clear(Color.FromArgb(0x38, 0, 0, 0));
            aiming.Draw(shade, all.Left, all.Top);
            Say(swapping ? "Click what you want instead." : "Click what you want, or let her pick.");
            hush.Off();
            herOwnPick.In(swapping ? Choose : Aim, HerOwnPick);
            if (!swapping) Ask("search", true); // her eyes go from one spot to the next while she thinks
        }

        void PointedAt(double x, double y)
        {
            CloseAiming();
            turn++;
            pointed = true;
            Ask("lookAt", x, y);
            lost.In(Lost, GiveUp);
            Think("look(true," + turn + "," + Json.Text(new Dictionary<string, object> { { "x", x / W }, { "y", y / H } }) + ")");
        }

        void HerOwnPick()
        {
            CloseAiming();
            if (swapping) looking = false;
            else if (ownPickMade) Saw(ownPick);
        }

        void CloseAiming()
        {
            herOwnPick.Off();
            if (aiming == null) return;
            aiming.Dispose();
            aiming = null;
            Hush();
        }

        /// <summary>Something else came up: forget about this look.</summary>
        void StopAiming()
        {
            if (aiming == null) return;
            CloseAiming();
            turn++;
            looking = false;
            Ask("search", false);
        }

        static string Excuse(Dictionary<string, object> found, bool pointed)
        {
            switch ((string)found["nothing"])
            {
                case "blank": return "All she can see is a blank screen. Some apps hide themselves from her.";
                case "muddled": return "She got muddled: " + found["why"];
                default: return pointed ? "She can’t get hold of that." : "She can’t find anything here to carry off.";
            }
        }

        /// <summary>What she made of it: { thing, sticker, calm }, { eat, calm }, { dive: points, fury }, nothing at all, or { nothing: why } if you asked.</summary>
        void Saw(Dictionary<string, object> found)
        {
            if (!looking) return; // she had been given up on
            lost.Off();
            wakeUps = 0;
            if (aiming != null) { ownPick = found; ownPickMade = true; Ask("search", false); return; } // you may still point at something else
            looking = false;
            Ask("search", false);
            lookEnded = Now;
            lookTook = lookEnded - lookBegan;
            if (found != null || lookedAsked) Log.Write("Looked for " + lookTook + " ms, " + (found == null ? "nothing" : found.ContainsKey("nothing") ? "nothing: " + found["nothing"] : found.ContainsKey("eat") ? "food" : found.ContainsKey("dive") ? "diving at a child" : "took something"));
            if (nestOpen || dragging || leaving || locked || found == null) return;
            if (found.ContainsKey("nothing")) { Say(Excuse(found, pointed)); return; }
            if (found.ContainsKey("eat"))
            {
                var food = (Dictionary<string, object>)found["eat"];
                Fly("eat", (F(food["x"]) + F(food["w"]) / 2) * W, (F(food["y"]) + F(food["h"]) / 2) * H, found["calm"]);
                return;
            }
            if (found.ContainsKey("dive"))
            {
                var spots = new List<object>();
                foreach (Dictionary<string, object> child in (object[])found["dive"])
                    spots.Add(new Dictionary<string, object> { { "x", F(child["x"]) * W }, { "y", F(child["y"]) * H } });
                Fly("dive", spots, F(found["fury"]));
                astray.In(Astray + AnotherDive * (spots.Count - 1), WentAstray);
                return;
            }
            if (loot != null) loot.Dispose();
            loot = Picture((string)found["sticker"]);
            var thing = (Dictionary<string, object>)found["thing"];
            Fly("fetch", found["sticker"], F(thing["x"]) * W, F(thing["y"]) * H, F(thing["w"]) * W, F(thing["h"]) * H, found["calm"]);
        }

        /// <summary>A cheap look at a tiny copy of the screen, and only while somebody is using the PC: has something new come up? Then she takes a proper look.</summary>
        async void TakeAGlance()
        {
            if (!Auto || !ready || nestOpen || locked || leaving || glancing || looking || flying || carrying || dragging || bubble != null || Win.Idle > 2 * Glance) return;
            glancing = true;
            try
            {
                Rectangle all = screen.Bounds;
                RectangleF her = new RectangleF(view.X / W * ThumbW - 1, view.Y / H * ThumbH - 1, seat.Width / W * ThumbW + 2, seat.Height / H * ThumbH + 2);
                float[] now = await Task.Run(() => Thumb(all, her));
                if (now == null || done) return;
                bool moving = Pixels.Difference(now, lastThumb) > Moving;
                lastThumb = now;
                bool much = Pixels.Difference(now, lookedThumb) >= Changed;
                // Now and then she looks round anyway: she may fancy something that was there all along
                if (!much && Now - lookEnded < Restless && Pixels.Places(now, lookedThumb, PlaceChanged) < SomePlaces) return;
                // A slow PC gets longer rests
                bool rested = Now - lookEnded > Math.Max(!much ? PartRest : moving ? MovingLook : 0, 2 * lookTook);
                if (rested && !looking && !flying && !carrying && !dragging && !leaving && !nestOpen) Look(false);
            }
            finally { glancing = false; }
        }

        /// <summary>Brightness in a coarse grid, leaving out the part of the screen she is on.</summary>
        static float[] Thumb(Rectangle all, RectangleF her)
        {
            using (Bitmap b = Win.Screenshot(all, ThumbW * 3, ThumbH * 3))
            {
                if (b == null) return null;
                byte[] px = Pixels.Bytes(b);
                var grid = new float[ThumbW * ThumbH];
                for (int j = 0, o = 0; j < ThumbH; j++)
                    for (int i = 0; i < ThumbW; i++, o++)
                    {
                        if (her.Contains(i + 0.5f, j + 0.5f)) { grid[o] = -1; continue; }
                        int sum = 0;
                        for (int k = 0; k < 9; k++)
                        {
                            int at = ((j * 3 + k / 3) * ThumbW * 3 + i * 3 + k % 3) * 4;
                            sum += px[at] + 2 * px[at + 1] + px[at + 2];
                        }
                        grid[o] = sum / 36f;
                    }
                return grid;
            }
        }

        // ---- What she carries ----

        /// <summary>Keep it, drop it, swap it for something else, or edit how it was cut out.</summary>
        void OfferChoices()
        {
            askAtHome = false;
            Hush();
            CloseChoices();
            keepIt.In(Choose, Keep);
            choices = new Choices(dp, new[] { "Keep", "Drop", "Swap", "Edit" }, new Action[] { Keep, Drop, Swap, () => { editing = true; Keep(); } });
            // Under her, clear of the thing hanging from her bill
            Rectangle room = screen.WorkingArea;
            Size size = choices.Room;
            int gap = (int)(8 * dp), x = Math.Max(room.Left + gap, Math.Min(room.Right - size.Width - gap, X(Middle.X) - size.Width / 2)), y = Y(Middle.Y + 66);
            if (y + size.Height > room.Bottom) y = Y(Middle.Y - 45) - size.Height;
            choices.Put(new Point(x, y));
        }

        void CloseChoices()
        {
            askAtHome = false;
            Choices old = choices;
            choices = null;
            // It may be in the middle of telling us it was clicked
            if (old != null) { old.Hide(); Later.Once(1, old.Dispose); }
        }

        void Keep()
        {
            if (!carrying) return;
            keepIt.Off();
            CloseChoices();
            carrying = false;
            Think("kept()");
            if (nestOpen) Ask("forget"); else Fly("stash"); // off to the nest with it, and back
        }

        /// <summary>Told to drop it. She always does.</summary>
        void Drop() { LetGo("dropped()"); }

        /// <summary>She lets go of this one and waits for you to point at another.</summary>
        void Swap()
        {
            LetGo("swapped()");
            swapping = true;
            Look(true);
        }

        void LetGo(string how)
        {
            keepIt.Off();
            CloseChoices();
            carrying = false;
            Ask("letGo"); // and "fell" lets it fall from there
            Think(how);
        }

        /// <summary>Down it goes, size dp across, from where its middle is now.</summary>
        void Fall(float atX, float atY, float size, float degrees)
        {
            if (loot == null) return;
            Bitmap thing = loot;
            loot = null;
            int side = (int)(size * 1.5f * dp), x = X(atX) - side / 2, top = Y(atY) - side / 2, bottom = screen.Bounds.Bottom;
            float k = size * dp / Math.Max(thing.Width, thing.Height);
            var falling = new Sprite(true);
            falling.Draw(Sprite.Canvas(side, side, g =>
            {
                g.TranslateTransform(side / 2f, side / 2f);
                g.RotateTransform(degrees);
                g.DrawImage(thing, -thing.Width * k / 2, -thing.Height * k / 2, thing.Width * k, thing.Height * k);
            }), x, top);
            thing.Dispose();
            long began = Now;
            var clock = new Timer { Interval = 15 };
            clock.Tick += delegate
            {
                float t = (Now - began) / 700f;
                if (t >= 1) { clock.Dispose(); falling.Dispose(); return; }
                falling.Fade((byte)(255 * (1 - 0.6f * t)), x, top + (int)(Math.Pow(t, 3.2) * (bottom - top)));
            };
            clock.Start();
        }

        // ---- What she says ----

        void Say(string text)
        {
            if (nestOpen || leaving || done) return;
            Hush();
            Log.Write("Says: " + text);
            Bitmap paper = Sprite.Bubble(text, dp, 260 * dp);
            PointF home = Home;
            bubble = new Sprite(false);
            bubble.MouseUp += delegate { bubble.Hide(); Later.Once(1, Hush); };
            bubble.Draw(paper, HomeLeft ? X(home.X + 46) : X(home.X - 46) - paper.Width, Y(home.Y - 30) - paper.Height / 2);
            hush.In(BubbleFor + 40 * text.Length, Hush);
            if (Settings.Get("sounds", true) && !Speaker.Busy) bird.Page.Run("window.MagpieSpeak && MagpieSpeak();");
        }

        void Hush()
        {
            hush.Off();
            if (bubble != null) bubble.Dispose();
            bubble = null;
        }
    }

    /// <summary>What the page she thinks in may ask for at once.</summary>
    [ComVisible(true), ClassInterface(ClassInterfaceType.AutoDual)]
    public sealed class Eyes
    {
        readonly Func<bool> busy;
        internal byte[] Frame = new byte[4];
        internal int FrameW = 1, FrameH = 1;
        internal float Dp = 1;
        internal string Box = "null";
        internal Eyes(Func<bool> busy) { this.busy = busy; }

        public string Screen() { return Json.Text(new Dictionary<string, object> { { "width", FrameW }, { "height", FrameH }, { "desk", Dp } }); }
        public string Bird() { return Box; }
        /// <summary>True while her head is needed for something else than catching up on old finds.</summary>
        public bool Busy() { return busy(); }
        /// <summary>A piece of the screen, as shares of it, at another size: base64 RGBA.</summary>
        public string Pixels(double x, double y, double w, double h, int outW, int outH)
        {
            return Convert.ToBase64String(Magpie.Pixels.Piece(Frame, FrameW, FrameH, x * FrameW, y * FrameH, w * FrameW, h * FrameH, outW, outH));
        }
    }
}
