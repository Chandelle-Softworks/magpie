using System; using System.Drawing; using System.IO; using System.Runtime.InteropServices; using System.Windows.Forms;
using Microsoft.Web.WebView2.Core; using Microsoft.Web.WebView2.WinForms;
class W : Form {
  [DllImport("dwmapi.dll")] static extern int DwmExtendFrameIntoClientArea(IntPtr h, ref M m);
  [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr h, uint k, byte a, uint f);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  struct M { public int a,b,c,d; }
  static string mode;
  WebView2 v = new WebView2();
  protected override CreateParams CreateParams { get { var p = base.CreateParams; p.ExStyle |= 0x08000000|0x80|0x8; 
    if (mode.Contains("n")) p.ExStyle |= 0x00200000; if (mode.Contains("t")) p.ExStyle |= 0x80020; return p; } }
  protected override void OnPaintBackground(PaintEventArgs e) { if (!mode.Contains("n")) e.Graphics.Clear(Color.Black); }
  async void Go() {
    if (mode.Contains("t")) SetLayeredWindowAttributes(Handle, 0, 255, 2);
    if (mode.Contains("d")) { var m = new M{a=-1,b=-1,c=-1,d=-1}; DwmExtendFrameIntoClientArea(Handle, ref m); }
    v.DefaultBackgroundColor = Color.Transparent; v.Dock = DockStyle.Fill; Controls.Add(v);
    var env = await CoreWebView2Environment.CreateAsync(null, Path.GetFullPath("spikedata"), null);
    await v.EnsureCoreWebView2Async(env);
    v.CoreWebView2.NavigateToString("<body style='margin:0;background:transparent'><div style='margin:40px;width:200px;height:200px;border-radius:50%;background:linear-gradient(red,transparent)'></div>");
    v.NavigationCompleted += delegate { var t = new Timer{Interval=1500}; t.Tick += delegate { t.Stop();
      using (var b = new Bitmap(400,320)) { using (var g = Graphics.FromImage(b)) g.CopyFromScreen(Left-40,Top,0,0,b.Size); b.Save("spike_"+mode+".png"); }
      var h = GetAncestor(WindowFromPoint(new Point(Left+140,Top+140)),2); File.AppendAllText("spike.log", mode+" hit mine="+(h==Handle)+"\r\n"); Close(); }; t.Start(); };
  }
  [STAThread] static void Main(string[] a) { mode = a[0]; var w = new W{FormBorderStyle=FormBorderStyle.None, StartPosition=FormStartPosition.Manual, Bounds=new Rectangle(300,200,320,320), TopMost=true, ShowInTaskbar=false}; w.Shown += delegate { w.Go(); }; Application.Run(w); }
}
