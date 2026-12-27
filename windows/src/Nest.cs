using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace Magpie
{
    /// <summary>The nest: the web app in a small window that starts out in the corner of the screen.</summary>
    sealed class NestWindow : Form
    {
        const int Wide = 430, Tall = 760, Gap = 16; // dp
        readonly Page page = new Page { Dock = DockStyle.Fill, DefaultBackgroundColor = Sprite.Ink };

        public NestWindow()
        {
            Text = "Magpie";
            Icon = Icons.Large;
            AutoScaleMode = AutoScaleMode.None;
            StartPosition = FormStartPosition.Manual;
            float dp = Win.Scale(Screen.PrimaryScreen.Bounds.Location);
            MinimumSize = new Size((int)(340 * dp), (int)(480 * dp));
            Bounds = LastPlace() ?? Corner(dp);
            Controls.Add(page);
            Dress();
            SystemEvents.UserPreferenceChanged += Changed;
            page.Says += Said;
            page.Lost += () => page.Reload();
            OpenIn(page);
        }

        /// <summary>The window in the colours Windows has now. The page follows by itself.</summary>
        void Dress()
        {
            bool light = Win.LightTheme();
            BackColor = light ? Sprite.Paper : Sprite.Ink;
            page.DefaultBackgroundColor = BackColor;
            Win.DarkTitle(Handle, !light);
        }

        void Changed(object sender, UserPreferenceChangedEventArgs e) { if (e.Category == UserPreferenceCategory.General && !IsDisposed) Dress(); }

        protected override void Dispose(bool disposing)
        {
            if (disposing) SystemEvents.UserPreferenceChanged -= Changed;
            base.Dispose(disposing);
        }

        static async void OpenIn(Page page)
        {
            try { await page.Open("index.html", "nest", new Answers()); Log.Write("The nest is open"); }
            catch (Exception e)
            {
                if (App.Leaving) return; // told to quit before the page was there
                Log.Write(e.ToString());
                MessageBox.Show("Magpie couldn’t open the nest. " + e.Message, "Magpie");
            }
        }

        static Rectangle Corner(float dp)
        {
            Rectangle room = Screen.PrimaryScreen.WorkingArea;
            int gap = (int)(Gap * dp), w = Math.Min((int)(Wide * dp), room.Width - 2 * gap), h = Math.Min((int)(Tall * dp), room.Height - 2 * gap);
            return new Rectangle(room.Right - gap - w, room.Bottom - gap - h, w, h);
        }

        static Rectangle? LastPlace()
        {
            string[] n = Settings.Get("nestAt", "").Split(',');
            if (n.Length != 4) return null;
            var r = new Rectangle(int.Parse(n[0]), int.Parse(n[1]), int.Parse(n[2]), int.Parse(n[3]));
            // Its title bar has to be within reach
            foreach (Screen s in Screen.AllScreens) if (s.WorkingArea.IntersectsWith(new Rectangle(r.X + r.Width / 4, r.Y, r.Width / 2, 20))) return r;
            return null;
        }

        void Remember() { if (WindowState == FormWindowState.Normal && Visible) Settings.Set("nestAt", string.Join(",", Left, Top, Width, Height)); }

        bool Showing { get { return Visible && WindowState != FormWindowState.Minimized; } }

        public void Open()
        {
            if (!Visible) Show();
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Activate();
            Tell();
        }

        public void Tuck()
        {
            Remember();
            Hide();
            Tell();
        }

        void Tell() { if (App.Bird != null) App.Bird.NestOpened(Showing); }

        protected override void OnResize(EventArgs e) { base.OnResize(e); if (IsHandleCreated) Tell(); }
        protected override void OnResizeEnd(EventArgs e) { base.OnResizeEnd(e); Remember(); }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                Tuck();
                App.NestClosed();
            }
            base.OnFormClosing(e);
        }

        protected override void WndProc(ref Message m)
        {
            // Moved to a screen with other pixels: Windows says how large it should be there
            if (m.Msg == 0x02E0)
            {
                var r = (Edges)Marshal.PtrToStructure(m.LParam, typeof(Edges));
                Bounds = Rectangle.FromLTRB(r.Left, r.Top, r.Right, r.Bottom);
                return;
            }
            base.WndProc(ref m);
        }

        [StructLayout(LayoutKind.Sequential)] struct Edges { public int Left, Top, Right, Bottom; }

        // ---- What the page is told ----

        public void PerchChanged(string note) { page.Run("window.MagpiePerchChanged && " + Page.Call("MagpiePerchChanged", note)); }

        /// <summary>What she just brought in, on the table to be cut out again.</summary>
        public void Edit(string id)
        {
            Open();
            page.Run("window.MagpieRecut && " + Page.Call("MagpieRecut", id));
        }

        public void Update(string version, string status) { page.Run("window.MagpieUpdate && " + Page.Call("MagpieUpdate", version, status)); }

        void Reply(Dictionary<string, object> answer) { page.Run(Page.Call("MagpieCloudCallback", Json.Text(answer))); }

        // ---- What the page asks for ----

        void Said(string what, object[] a)
        {
            switch (what)
            {
                case "startPerch": App.SendOut(); break;
                case "stopPerch": App.CallHome(); break;
                case "setPerchAuto": App.SetAuto((bool)a[0]); break;
                case "setSounds": Settings.Set("sounds", (bool)a[0]); break;
                case "shareImage": SaveAs((string)a[1], "Picture|*.png", Convert.FromBase64String(((string)a[0]).Substring(((string)a[0]).IndexOf(',') + 1))); break;
                case "exportNestFile": SaveAs((string)a[1], "Magpie nest|*.json", Encoding.UTF8.GetBytes((string)a[0])); break;
                case "installUpdate": Updates.Install(); break;
                case "signInToOneDrive": Reply(Backup.UseOneDrive()); break;
                case "pickNewCloudBackupFile": PickNew((string)a[0], (string)a[1], (string)a[2]); break;
                case "linkExistingCloudBackupFile": PickOld((string)a[0]); break;
                case "writeCloudBackup": Work(() => Backup.Write((string)a[0])); break;
                case "readCloudBackup": Work(Backup.Read); break;
                case "cloudBackupTaken": Backup.Taken(); break;
                case "unlinkCloudBackup": Backup.Unlink(); break;
            }
        }

        async void Work(Func<Dictionary<string, object>> job)
        {
            Dictionary<string, object> answer;
            try { answer = await Task.Run(job); }
            catch (Exception e) { answer = Backup.No(e.Message); }
            Reply(answer);
        }

        void SaveAs(string name, string kind, byte[] what)
        {
            using (var ask = new SaveFileDialog { FileName = name, Filter = kind })
            {
                if (ask.ShowDialog(this) != DialogResult.OK) return;
                try { File.WriteAllBytes(ask.FileName, what); }
                catch (Exception e) { MessageBox.Show(this, "That didn’t save. " + e.Message, "Magpie"); }
            }
        }

        void PickNew(string name, string provider, string json)
        {
            using (var ask = new SaveFileDialog { FileName = name, Filter = "Magpie nest|*.json" })
            {
                if (ask.ShowDialog(this) != DialogResult.OK) { Reply(Backup.Cancelled()); return; }
                Backup.Link(ask.FileName, provider, true);
            }
            Work(() => Backup.Write(json));
        }

        void PickOld(string provider)
        {
            using (var ask = new OpenFileDialog { Filter = "Magpie nest|*.json" })
            {
                if (ask.ShowDialog(this) != DialogResult.OK) { Reply(Backup.Cancelled()); return; }
                Backup.Link(ask.FileName, provider, false);
            }
            Work(Backup.Read);
        }
    }

    /// <summary>What the nest's page wants to know at once. Pages only reach classes that anybody may see.</summary>
    [ComVisible(true), ClassInterface(ClassInterfaceType.AutoDual)]
    public sealed class Answers
    {
        public string PerchStatus() { return Json.Text(new Dictionary<string, object> { { "out", App.Bird != null }, { "auto", Settings.Get("auto", true) } }); }
        public string BackupStatus() { return Json.Text(Backup.Status()); }
    }

    /// <summary>
    /// The nest's backup: a file, in a folder that OneDrive or something like it keeps in the cloud. In OneDrive it is the very file
    /// the phone uses. So before writing, it has to be as this PC last saw it; otherwise what is new in it comes in first.
    /// </summary>
    static class Backup
    {
        const string Name = "magpie-nest-backup.magpie.json"; // as in OneDrive.java

        static string At { get { return Settings.Get("backup", ""); } }

        static Dictionary<string, object> Yes()
        {
            return new Dictionary<string, object> { { "ok", true }, { "fileName", Path.GetFileName(At) }, { "providerLabel", Settings.Get("backupProvider", "Cloud Drive") }, { "lastSyncedAt", Settings.Get("backupSynced", 0L) } };
        }

        public static Dictionary<string, object> No(string why) { return new Dictionary<string, object> { { "ok", false }, { "error", why } }; }
        public static Dictionary<string, object> Cancelled() { return new Dictionary<string, object> { { "ok", false }, { "cancelled", true } }; }

        public static Dictionary<string, object> Status()
        {
            Dictionary<string, object> s = Yes();
            s["linked"] = At != "";
            if (At == "") s["fileName"] = Name;
            return s;
        }

        /// <summary>anew: whatever that file holds may be written over; the save dialog has asked.</summary>
        public static void Link(string file, string provider, bool anew)
        {
            Settings.Set("backup", file);
            Settings.Set("backupProvider", provider);
            Settings.Set("backupSynced", 0L);
            Settings.Set("backupSeen", anew ? Stamp(file) : "");
        }

        public static void Unlink()
        {
            foreach (string key in new[] { "backup", "backupProvider", "backupSeen" }) Settings.Set(key, "");
            Settings.Set("backupSynced", 0L);
        }

        public static Dictionary<string, object> UseOneDrive()
        {
            string root = Environment.GetEnvironmentVariable("OneDriveConsumer") ?? Environment.GetEnvironmentVariable("OneDrive");
            if (string.IsNullOrEmpty(root) || !Directory.Exists(root)) return No("OneDrive isn’t set up on this PC.");
            try
            {
                Link(Path.Combine(Directory.CreateDirectory(Path.Combine(root, "Apps", "Magpie")).FullName, Name), "OneDrive", false);
                return Yes();
            }
            catch (Exception e) { return No(e.Message); }
        }

        static string Stamp(string file)
        {
            var f = new FileInfo(file);
            return f.Exists ? f.LastWriteTimeUtc.Ticks + ":" + f.Length : "none";
        }

        static void Synced(string stamp)
        {
            Settings.Set("backupSeen", stamp);
            Settings.Set("backupSynced", (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds);
        }

        static string read = "";    // the file as it was when the nest last asked for it

        /// <summary>What was read is in the nest now, so that file may be written over. Until then it may not: it could be one nobody can read.</summary>
        public static void Taken() { if (read != "") Synced(read); read = ""; }

        public static Dictionary<string, object> Read()
        {
            if (At == "") return new Dictionary<string, object> { { "ok", false }, { "unlinked", true } };
            string stamp = Stamp(At);
            read = "";
            Dictionary<string, object> answer;
            if (stamp == "none") { Settings.Set("backupSeen", stamp); answer = Yes(); answer["empty"] = true; return answer; }
            string text = File.ReadAllText(At, Encoding.UTF8);
            read = stamp;
            answer = Yes();
            answer["content"] = text;
            return answer;
        }

        public static Dictionary<string, object> Write(string json)
        {
            if (At == "") return new Dictionary<string, object> { { "ok", false }, { "unlinked", true } };
            string now = Stamp(At);
            // Gone is fine: it is simply made again. Changed by someone else is not.
            if (now != "none" && now != Settings.Get("backupSeen", "")) return new Dictionary<string, object> { { "ok", false }, { "stale", true }, { "error", "The backup has changed since this PC last read it." } };
            string fresh = At + ".new";
            File.WriteAllText(fresh, json, new UTF8Encoding(false));
            if (File.Exists(At)) File.Replace(fresh, At, null); else File.Move(fresh, At);
            Synced(Stamp(At));
            return Yes();
        }
    }
}
