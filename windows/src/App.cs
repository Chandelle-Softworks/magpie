using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;
using Timer = System.Windows.Forms.Timer;

[assembly: AssemblyTitle("Magpie")]
[assembly: AssemblyProduct("Magpie")]
[assembly: AssemblyCompany("Chandelle Softworks")]

namespace Magpie
{
    /// <summary>What she has been up to, in %LOCALAPPDATA%\Magpie\log.txt. It starts over when it gets long.</summary>
    static class Log
    {
        static readonly object one = new object();

        public static void Write(string line)
        {
            lock (one)
            {
                try
                {
                    string file = Path.Combine(App.Home, "log.txt");
                    if (File.Exists(file) && new FileInfo(file).Length > 1000000) File.Delete(file);
                    File.AppendAllText(file, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff ", CultureInfo.InvariantCulture) + line + Environment.NewLine);
                }
                catch (IOException) { }
            }
        }
    }

    /// <summary>Things to remember between runs, in settings.json.</summary>
    static class Settings
    {
        static readonly string file = Path.Combine(App.Home, "settings.json");
        static readonly Dictionary<string, object> all = Read();

        static Dictionary<string, object> Read()
        {
            try { if (File.Exists(file)) return Json.Of(File.ReadAllText(file)) as Dictionary<string, object> ?? new Dictionary<string, object>(); }
            catch (Exception e) { Log.Write("Settings: " + e.Message); }
            return new Dictionary<string, object>();
        }

        public static T Get<T>(string key, T otherwise)
        {
            object v;
            return all.TryGetValue(key, out v) && v != null ? (T)Convert.ChangeType(v, typeof(T), CultureInfo.InvariantCulture) : otherwise;
        }

        public static void Set(string key, object value)
        {
            all[key] = value;
            try
            {
                File.WriteAllText(file + ".new", Json.Text(all));
                if (File.Exists(file)) File.Replace(file + ".new", file, null); else File.Move(file + ".new", file);
            }
            catch (Exception e) { Log.Write("Settings: " + e.Message); }
        }
    }

    static class Json
    {
        static JavaScriptSerializer Make() { return new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 200 }; }
        public static object Of(string text) { return Make().DeserializeObject(text); }
        public static string Text(object value) { return Make().Serialize(value); }
    }

    /// <summary>Something to do in a while, unless it is called off.</summary>
    sealed class Later
    {
        readonly Timer timer = new Timer();
        Action job;

        public Later() { timer.Tick += delegate { timer.Stop(); job(); }; }
        public void In(int ms, Action what) { timer.Stop(); job = what; timer.Interval = Math.Max(1, ms); timer.Start(); }
        public void Off() { timer.Stop(); }
        public static void Once(int ms, Action what) { new Later().In(ms, what); }
    }

    /// <summary>A page of the web app in a window, and what it says: name and arguments.</summary>
    sealed class Page : WebView2
    {
        const string Address = "https://magpie.example/";
        static Task<CoreWebView2Environment> world;
        public event Action<string, object[]> Says;
        public event Action Lost;

        static Task<CoreWebView2Environment> World()
        {
            // Every page shares one nest, so all of them live in one browser. She has to keep thinking and flying while other windows cover hers.
            return world ?? (world = CoreWebView2Environment.CreateAsync(null, Path.Combine(App.Home, "nest"), new CoreWebView2EnvironmentOptions(
                "--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --disable-features=CalculateNativeWinOcclusion")));
        }

        static System.Diagnostics.Process browser;

        /// <summary>
        /// A browser takes a moment to leave after its Magpie has, and until then a new one can't open the nest. The old Magpie waits for it
        /// to be gone, and the new one for the file it keeps locked, in case the old one crashed.
        /// </summary>
        public static void SeeOut() { try { if (browser != null && !browser.WaitForExit(6000)) Log.Write("The browser stays"); } catch (Exception e) { Log.Write("The browser: " + e.Message); } }

        public static void WaitForLast()
        {
            string locked = Path.Combine(App.Home, "nest", "EBWebView", "lockfile");
            int began = Environment.TickCount;
            while (Environment.TickCount - began < 10000)
            {
                try { if (File.Exists(locked)) using (new FileStream(locked, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) { } break; }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { } // it is being deleted
                Thread.Sleep(100);
            }
            if (Environment.TickCount - began > 90) Log.Write("Waited " + (Environment.TickCount - began) + " ms for the last one to leave");
        }

        public async Task Open(string page, string name = null, object answers = null)
        {
            await EnsureCoreWebView2Async(await World());
            CoreWebView2 core = CoreWebView2;
            if (browser == null) browser = System.Diagnostics.Process.GetProcessById((int)core.BrowserProcessId);
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.SetVirtualHostNameToFolderMapping("magpie.example", Path.Combine(App.Folder, "web"), CoreWebView2HostResourceAccessKind.DenyCors);
            if (answers != null) core.AddHostObjectToScript(name, answers);
            await core.AddScriptToExecuteOnDocumentCreatedAsync(File.ReadAllText(Path.Combine(App.Folder, "bridge.js")));
            core.WebMessageReceived += (s, e) =>
            {
                if (!e.Source.StartsWith(Address, StringComparison.Ordinal)) return;
                var said = Json.Of(e.WebMessageAsJson) as object[];
                if (said == null || said.Length == 0 || Says == null) return;
                var rest = new object[said.Length - 1];
                Array.Copy(said, 1, rest, 0, rest.Length);
                Says((string)said[0], rest);
            };
            core.NewWindowRequested += (s, e) => { e.Handled = true; if (e.Uri.StartsWith("https://")) System.Diagnostics.Process.Start(e.Uri); };
            core.ProcessFailed += (s, e) =>
            {
                Log.Write(page + " failed: " + e.ProcessFailedKind);
                if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited) App.StartOver();
                else if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited && Lost != null) BeginInvoke(Lost);
            };
            await core.CallDevToolsProtocolMethodAsync("Runtime.enable", "{}");
            core.GetDevToolsProtocolEventReceiver("Runtime.consoleAPICalled").DevToolsProtocolEventReceived += (s, e) => { if (e.ParameterObjectAsJson.Contains("\"type\":\"error\"")) Log.Write(page + ": " + Cut(e.ParameterObjectAsJson)); };
            core.GetDevToolsProtocolEventReceiver("Runtime.exceptionThrown").DevToolsProtocolEventReceived += (s, e) => Log.Write(page + ": " + Cut(e.ParameterObjectAsJson));
            core.Navigate(Address + page);
        }

        static string Cut(string s) { return s.Length > 700 ? s.Substring(0, 700) : s; }

        public void Run(string script) { if (CoreWebView2 != null) CoreWebView2.ExecuteScriptAsync(script); }

        public static string Call(string what, params object[] args)
        {
            var text = new List<string>();
            foreach (object a in args) text.Add(Json.Text(a));
            return what + "(" + string.Join(",", text) + ");";
        }
    }

    /// <summary>The app: one nest, one magpie, and an icon by the clock.</summary>
    static class App
    {
        public static readonly string Folder = AppDomain.CurrentDomain.BaseDirectory;
        public static readonly string Home = Directory.CreateDirectory(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Magpie")).FullName;
        const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        public static NestWindow Nest;
        public static Perch Bird;
        static NotifyIcon tray;
        static Mutex alone;
        static bool leaving;

        [STAThread]
        static void Main(string[] args)
        {
            bool first;
            alone = new Mutex(true, "Local\\ChandelleMagpie", out first);
            var knock = new EventWaitHandle(false, EventResetMode.AutoReset, "Local\\ChandelleMagpieKnock");
            var goodbye = new EventWaitHandle(false, EventResetMode.AutoReset, "Local\\ChandelleMagpieQuit");
            if (Array.IndexOf(args, "--quit") >= 0)
            {
                // From the installer: whoever is running gets a moment to bring home what she carries
                if (first) return;
                goodbye.Set();
                try { alone.WaitOne(15000); } catch (AbandonedMutexException) { }
                return;
            }
            if (!first)
            {
                // After an update or a crash the old one may still be on its way out
                bool mine = false;
                if (Array.IndexOf(args, "--again") >= 0) try { mine = alone.WaitOne(15000); } catch (AbandonedMutexException) { mine = true; }
                if (!mine) { knock.Set(); return; }
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
            Application.ThreadException += (s, e) => Log.Write(e.Exception.ToString());
            AppDomain.CurrentDomain.UnhandledException += (s, e) => Log.Write(e.ExceptionObject.ToString());
            Log.Write("Magpie " + Application.ProductVersion + ", " + Environment.OSVersion.VersionString);
            try { CoreWebView2Environment.GetAvailableBrowserVersionString(); }
            catch (WebView2RuntimeNotFoundException)
            {
                if (MessageBox.Show("Magpie needs Microsoft’s WebView2, which this PC doesn’t have. Open its download page?", "Magpie", MessageBoxButtons.YesNo) == DialogResult.Yes)
                    System.Diagnostics.Process.Start("https://developer.microsoft.com/microsoft-edge/webview2/consumer/");
                return;
            }

            Page.WaitForLast();
            Nest = new NestWindow();
            IntPtr handle = Nest.Handle; // so that other threads can reach this one
            ThreadPool.RegisterWaitForSingleObject(knock, (s, timedOut) => { try { Nest.BeginInvoke((Action)OpenNest); } catch (InvalidOperationException) { } }, null, -1, false);
            ThreadPool.RegisterWaitForSingleObject(goodbye, (s, timedOut) => { try { Nest.BeginInvoke((Action)Quit); } catch (InvalidOperationException) { } }, null, -1, true);
            tray = new NotifyIcon { Icon = Icons.Small, Text = "Magpie", Visible = true, ContextMenuStrip = Menu() };
            tray.MouseClick += (s, e) => { if (e.Button == MouseButtons.Left) OpenNest(); };
            if (Array.IndexOf(args, "--out") >= 0) SendOut(); else OpenNest();
            Updates.Look();
            Application.Run();
            tray.Visible = false;
            Nest.Dispose();
            Page.SeeOut();
            GC.KeepAlive(alone);
        }

        /// <summary>The menu by the clock, and on her.</summary>
        public static ContextMenuStrip Menu()
        {
            var menu = new ContextMenuStrip();
            ToolStripItem open = menu.Items.Add("Open the nest", null, (s, e) => OpenNest());
            open.Font = new Font(open.Font, FontStyle.Bold);
            ToolStripItem go = menu.Items.Add("", null, (s, e) => { if (Bird == null) SendOut(); else CallHome(); });
            menu.Items.Add(new ToolStripSeparator());
            var auto = new ToolStripMenuItem("Swoop by herself while you scroll", null, (s, e) => { SetAuto(!Settings.Get("auto", true)); Nest.PerchChanged(null); });
            var start = new ToolStripMenuItem("Send her out when Windows starts", null, (s, e) => StartWithWindows = !StartWithWindows);
            menu.Items.Add(auto);
            menu.Items.Add(start);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Quit Magpie", null, (s, e) => Quit());
            menu.Opening += (s, e) => { go.Text = Bird == null ? "Send her out" : "Call her home"; auto.Checked = Settings.Get("auto", true); start.Checked = StartWithWindows; };
            return menu;
        }

        static bool StartWithWindows
        {
            get { using (RegistryKey k = Registry.CurrentUser.OpenSubKey(RunKey)) return k != null && k.GetValue("Magpie") != null; }
            set
            {
                using (RegistryKey k = Registry.CurrentUser.CreateSubKey(RunKey))
                    if (value) k.SetValue("Magpie", "\"" + Application.ExecutablePath + "\" --out"); else k.DeleteValue("Magpie", false);
            }
        }

        public static void OpenNest() { Nest.Open(); }

        public static void SendOut()
        {
            if (Bird != null) { Nest.Tuck(); return; }
            Bird = new Perch();
            Nest.Tuck();
            Nest.PerchChanged(null);
        }

        public static void CallHome() { if (Bird != null) Bird.GoHome(true); }

        /// <summary>She is gone from the screen.</summary>
        public static void CameHome(bool openNest)
        {
            Bird = null;
            Nest.PerchChanged(null);
            if (leaving) Application.Exit();
            else if (openNest || !Nest.Visible) OpenNest();
        }

        public static void SetAuto(bool on) { Settings.Set("auto", on); if (Bird != null) Bird.Auto = on; }

        /// <summary>The nest was closed. With her out the app stays; with her in it there is nothing left to stay for.</summary>
        public static void NestClosed() { if (Bird == null) Quit(); }

        public static void Quit()
        {
            if (leaving) return;
            leaving = true;
            if (Bird != null) Bird.GoHome(false); // what she carries goes in the nest first
            else Application.Exit();
        }

        public static void StartOver()
        {
            if (leaving) return;
            leaving = true;
            tray.Visible = false;
            System.Diagnostics.Process.Start(Application.ExecutablePath, "--again" + (Bird != null && !Nest.Visible ? " --out" : ""));
            Environment.Exit(1);
        }
    }

    static class Icons
    {
        public static readonly Icon Large = Load(SystemInformation.IconSize), Small = Load(SystemInformation.SmallIconSize);

        static Icon Load(Size size)
        {
            using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("magpie.ico")) return new Icon(s, size);
        }
    }
}
