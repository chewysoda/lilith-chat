// LilithApp.exe: opens lilith's desktop app without a console window.
// Prefers the standalone app (dist\Lilith-win32-x64\Lilith.exe, built by `node desktop\electron\build.mjs`),
// then Electron from node_modules, and only then the old way (desktop\server.mjs --open in Edge's app mode).
// Build: csc /target:winexe /win32icon:..\lilith.ico /out:..\LilithApp.exe LilithApp.cs
using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

static class LilithApp
{
    static string FindNode()
    {
        foreach (var dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
        {
            try { var p = Path.Combine(dir.Trim().Trim('"'), "node.exe"); if (File.Exists(p)) return p; } catch { }
        }
        var installed = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"); // the official installer's spot
        return File.Exists(installed) ? installed : null;
    }

    static void Run(string exe, string args, string dir)
    {
        Process.Start(new ProcessStartInfo(exe, args) { WorkingDirectory = dir, UseShellExecute = false, CreateNoWindow = true });
    }

    [STAThread]
    static void Main()
    {
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        string app = Path.Combine(dir, "dist", "Lilith-win32-x64", "Lilith.exe");
        if (File.Exists(app)) { Run(app, "", Path.GetDirectoryName(app)); return; }
        string electron = Path.Combine(dir, "node_modules", "electron", "dist", "electron.exe");
        if (File.Exists(electron)) { Run(electron, "\"" + dir.TrimEnd('\\') + "\"", dir); return; }

        string server = Path.Combine(dir, "desktop", "server.mjs");
        if (!File.Exists(server)) { MessageBox.Show("desktop\\server.mjs not found next to LilithApp.exe:\n" + dir, "Lilith"); return; }
        string node = FindNode();
        if (node == null) { MessageBox.Show("Node.js wasn't found. Install it from nodejs.org, then try again.", "Lilith"); return; }
        Run(node, "\"" + server + "\" --open", dir);
    }
}
