// Lilith.exe: starts the lilith chat (lilith.cmd next to this exe's folder) without a console window.
// Build: csc /target:winexe /win32icon:..\lilith.ico /out:..\Lilith.exe Lilith.cs
using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

static class Lilith
{
    [STAThread]
    static void Main()
    {
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        string cmd = Path.Combine(dir, "lilith.cmd");
        if (!File.Exists(cmd))
        {
            MessageBox.Show("lilith.cmd not found next to Lilith.exe:\n" + dir, "Lilith");
            return;
        }
        var psi = new ProcessStartInfo("cmd.exe", "/c \"\"" + cmd + "\"\"")
        {
            WorkingDirectory = dir,
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        Process.Start(psi);
    }
}
