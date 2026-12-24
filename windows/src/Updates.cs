using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace Magpie
{
    /// <summary>Newer versions, from the same latest.json the phones read. Nothing is installed until the button in the nest is clicked.</summary>
    static class Updates
    {
        const string Latest = "https://raw.githubusercontent.com/Chandelle-Softworks/chandelle-releases/main/magpie/latest.json";
        const string From = "https://github.com/Chandelle-Softworks/chandelle-releases/releases/download/";
        static string version, url, digest;
        static readonly Timer again = new Timer { Interval = 6 * 60 * 60 * 1000 };

        public static void Look()
        {
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            again.Tick += delegate { Check(); };
            again.Start();
            Later.Once(5000, Check);
        }

        static async void Check()
        {
            try
            {
                string text = await new WebClient().DownloadStringTaskAsync(Latest + "?" + DateTime.UtcNow.Ticks);
                var platforms = (Dictionary<string, object>)((Dictionary<string, object>)Json.Of(text))["platforms"];
                object entry;
                if (!platforms.TryGetValue("windows", out entry)) return;
                var windows = (Dictionary<string, object>)entry;
                var file = (Dictionary<string, object>)((object[])windows["files"])[0];
                if (new Version((string)windows["version"]) <= new Version(Application.ProductVersion)) return;
                if (!((string)file["url"]).StartsWith(From, StringComparison.Ordinal)) return;
                version = (string)windows["version"];
                url = (string)file["url"];
                digest = (string)file["digest"];
                App.Nest.Update(version, "");
            }
            catch (Exception e) { Log.Write("Updates: " + e.Message); }
        }

        public static async void Install()
        {
            if (url == null) return;
            App.Nest.Update(version, "downloading");
            try
            {
                string setup = Path.Combine(Path.GetTempPath(), "Magpie-Setup-" + version + ".exe");
                await new WebClient().DownloadFileTaskAsync(url, setup);
                string got = await Task.Run(() =>
                {
                    using (var sha = SHA256.Create()) using (FileStream s = File.OpenRead(setup)) return "sha256:" + BitConverter.ToString(sha.ComputeHash(s)).Replace("-", "").ToLowerInvariant();
                });
                if (got != digest) { File.Delete(setup); throw new Exception("the download was damaged"); }
                Process.Start(setup, "/SILENT /SUPPRESSMSGBOXES /NORESTART"); // it closes this one and opens the new one
                App.Quit();
            }
            catch (Exception e)
            {
                Log.Write("Update: " + e.Message);
                App.Nest.Update(version, "failed");
            }
        }
    }
}
