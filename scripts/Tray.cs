using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("CoAgent")]
[assembly: AssemblyProduct("CoAgent")]
[assembly: AssemblyVersion("0.5.2.0")]

internal sealed class Tray : ApplicationContext
{
    private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string RunName = "CoAgent";
    private readonly EventWaitHandle activate;
    private readonly NotifyIcon tray = new NotifyIcon();
    private readonly ContextMenuStrip menu = new ContextMenuStrip();
    private readonly ToolStripMenuItem startup = new ToolStripMenuItem("登录 Windows 时启动");
    private readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval = 200 };
    private readonly Stopwatch boot = new Stopwatch();
    private readonly Stopwatch opened = new Stopwatch();
    private Process service, browser;
    private Task<string> firstLine;
    private string url;
    private bool openPending, disposed;

    [STAThread]
    private static void Main(string[] args)
    {
        // A short-lived helper owns the dialog. Aborting it must never close
        // the tray or leave a disabled browser window in another process.
        if (args.Length == 1 && args[0] == "--pick-folder")
        {
            try
            {
                Application.EnableVisualStyles();
                string path = PickFolder();
                if (path != null) Console.Write(Convert.ToBase64String(System.Text.Encoding.Unicode.GetBytes(path)));
            }
            catch { Environment.ExitCode = 1; }
            return;
        }
        // Packaged hooks call this before the single-instance UI check. Never
        // put key material in process arguments, environment variables or logs.
        if (args.Length == 1 && (args[0] == "--vault-seal" || args[0] == "--vault-open"))
        {
            try
            {
                bool seal = args[0] == "--vault-seal";
                byte[] input = Convert.FromBase64String(Console.In.ReadLine());
                if (seal && input.Length != 32) throw new InvalidDataException();
                byte[] purpose = System.Text.Encoding.UTF8.GetBytes("CoAgent.Memory.v1");
                byte[] result = seal
                    ? ProtectedData.Protect(input, purpose, DataProtectionScope.CurrentUser)
                    : ProtectedData.Unprotect(input, purpose, DataProtectionScope.CurrentUser);
                if (!seal && result.Length != 32) throw new InvalidDataException();
                Console.Write(Convert.ToBase64String(result));
            }
            catch { Environment.ExitCode = 1; }
            return;
        }
        bool background = Array.IndexOf(args, "--background") >= 0;
        // Keep the legacy per-session lock so upgrades never start two services.
        // Only the owner publishes its version. An older, unmarked tray must
        // not silently handle a launch of a freshly downloaded copy.
        bool owner;
        string name = @"Local\CoAgent.Open." + WindowsIdentity.GetCurrent().User.Value;
        Version version = Assembly.GetExecutingAssembly().GetName().Version;
        string marker = name + ".Version." + version;
        using (var signal = new EventWaitHandle(false, EventResetMode.AutoReset, name, out owner))
        {
            if (owner)
            {
                using (var running = new EventWaitHandle(false, EventResetMode.ManualReset, marker))
                {
                    Application.EnableVisualStyles();
                    Application.SetCompatibleTextRenderingDefault(false);
                    using (var context = new Tray(signal, !background)) Application.Run(context);
                }
                return;
            }
            if (background) return;
            EventWaitHandle current;
            if (EventWaitHandle.TryOpenExisting(marker, out current))
            {
                using (current) signal.Set();
                return;
            }
        }
        // Release our handle before showing the warning so the old tray can
        // exit and a retry can take ownership even while this message is open.
        MessageBox.Show("另一个版本的 CoAgent 仍在后台运行，尚未启动 v" + version.ToString(3) +
            "。\n\n请先保存草稿和临时对话，等待任务完成。然后右键单击系统托盘中的 CoAgent 图标，" +
            "选择“退出并停止服务”，再打开此版本。", "CoAgent · 切换版本",
            MessageBoxButtons.OK, MessageBoxIcon.Information);
    }

    // shobjidl_core.h, in COM vtable order through the last method we need.
    [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
    private class FileOpenDialog { }

    [ComImport, Guid("D57C7288-D4AD-4768-BE02-9D969532D960"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IFileOpenDialog
    {
        [PreserveSig] int Show(IntPtr owner);
        void SetFileTypes(uint count, IntPtr filters);
        void SetFileTypeIndex(uint index);
        void GetFileTypeIndex(out uint index);
        void Advise(IntPtr events, out uint cookie);
        void Unadvise(uint cookie);
        void SetOptions(uint options);
        void GetOptions(out uint options);
        void SetDefaultFolder(IShellItem folder);
        void SetFolder(IShellItem folder);
        void GetFolder(out IShellItem folder);
        void GetCurrentSelection(out IShellItem item);
        void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
        void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string name);
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
        void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
        void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
        void GetResult(out IShellItem item);
    }

    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItem
    {
        void BindToHandler(IntPtr context, ref Guid handler, ref Guid iid, out IntPtr result);
        void GetParent(out IShellItem parent);
        void GetDisplayName(uint kind, [MarshalAs(UnmanagedType.LPWStr)] out string name);
    }

    private static string PickFolder()
    {
        const uint FOS_NOCHANGEDIR = 0x8, FOS_PICKFOLDERS = 0x20, FOS_FORCEFILESYSTEM = 0x40,
            FOS_PATHMUSTEXIST = 0x800, FOS_DONTADDTORECENT = 0x02000000;
        const uint SIGDN_FILESYSPATH = 0x80058000;
        const int cancelled = unchecked((int)0x800704C7); // HRESULT_FROM_WIN32(ERROR_CANCELLED)
        const string title = "CoAgent · 选择项目根目录";
        var dialog = (IFileOpenDialog)new FileOpenDialog();
        IShellItem item = null;
        try
        {
            uint options;
            dialog.GetOptions(out options);
            dialog.SetOptions(options | FOS_NOCHANGEDIR | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM |
                FOS_PATHMUSTEXIST | FOS_DONTADDTORECENT);
            dialog.SetTitle(title);
            var screen = Screen.FromPoint(Cursor.Position).WorkingArea;
            using (var owner = new Form {
                Text = title, FormBorderStyle = FormBorderStyle.None, Size = new Size(1, 1),
                StartPosition = FormStartPosition.Manual, Opacity = 0, TopMost = true,
                Location = new Point(screen.Left + screen.Width / 2, screen.Top + screen.Height / 2)
            })
            {
                owner.Show();
                owner.Activate();
                SetForegroundWindow(owner.Handle);
                int result = dialog.Show(owner.Handle);
                if (result == cancelled) return null;
                Marshal.ThrowExceptionForHR(result);
            }
            dialog.GetResult(out item);
            string path;
            item.GetDisplayName(SIGDN_FILESYSPATH, out path);
            if (String.IsNullOrEmpty(path)) throw new InvalidDataException();
            return path;
        }
        finally
        {
            if (item != null) Marshal.ReleaseComObject(item);
            Marshal.ReleaseComObject(dialog);
        }
    }

    private Tray(EventWaitHandle signal, bool show)
    {
        activate = signal;
        menu.Items.Add("打开 CoAgent", null, delegate { Open(); });
        menu.Items.Add(startup);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("退出并停止服务", null, delegate { ExitThread(); });
        menu.Opening += delegate { RefreshStartup(); };
        startup.Click += delegate { ToggleStartup(); };
        tray.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        tray.ContextMenuStrip = menu;
        tray.MouseClick += delegate(object sender, MouseEventArgs e) {
            if (e.Button == MouseButtons.Left) Open();
        };
        tray.Visible = true;
        timer.Tick += delegate { Tick(); };
        StartService(show);
        timer.Start();
    }

    private void StartService(bool show)
    {
        openPending = show;
        tray.Text = "CoAgent · 正在启动";
        string folder = AppDomain.CurrentDomain.BaseDirectory;
        try
        {
            if (!File.Exists(Path.Combine(folder, "dist", "index.html")) ||
                !File.Exists(Path.Combine(folder, "backend", "main.mjs")))
                throw new FileNotFoundException();
            var start = new ProcessStartInfo(Path.Combine(folder, "node.exe"),
                "--disable-warning=ExperimentalWarning backend/main.mjs desktop") {
                UseShellExecute = false, WorkingDirectory = folder,
                CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
            };
            var ready = new TaskCompletionSource<string>();
            firstLine = ready.Task;
            boot.Restart();
            service = Process.Start(start);
            // Drain both pipes, but never log the private launch URL.
            service.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) {
                ready.TrySetResult(e.Data);
            };
            service.BeginOutputReadLine();
            service.BeginErrorReadLine();
        }
        catch (Exception) { Fail("无法启动本地服务。请完整解压 CoAgent，再点击托盘重试。"); }
    }

    private static bool IsLocalUrl(string value)
    {
        Uri uri;
        return value != null && Regex.IsMatch(value,
            @"\Ahttp://127\.0\.0\.1:[1-9][0-9]{0,4}/#token=[0-9a-f]{48}\z") &&
            Uri.TryCreate(value, UriKind.Absolute, out uri) && uri.IsLoopback;
    }

    private void Tick()
    {
        if (activate.WaitOne(0)) Open();
        if (service == null) return;
        if (service.HasExited) { Fail("本地服务已停止。点击托盘可重新启动。"); return; }
        if (url != null) return;
        if (!firstLine.IsCompleted)
        {
            if (boot.Elapsed.TotalSeconds > 25) Fail("本地服务启动超时。点击托盘可重试。");
            return;
        }
        if (!IsLocalUrl(firstLine.Result)) { Fail("服务未提供有效的本机地址。请检查安装包。"); return; }
        url = firstLine.Result;
        tray.Text = "CoAgent · 正在运行";
        if (openPending) Open();
    }

    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] private static extern bool ShowWindowAsync(IntPtr window, int command);

    private static string FindEdge()
    {
        foreach (var root in new[] { Environment.SpecialFolder.ProgramFilesX86,
            Environment.SpecialFolder.ProgramFiles, Environment.SpecialFolder.LocalApplicationData })
        {
            string directory = Environment.GetFolderPath(root);
            if (String.IsNullOrEmpty(directory)) continue;
            string exe = Path.Combine(directory, @"Microsoft\Edge\Application\msedge.exe");
            if (File.Exists(exe)) return exe;
        }
        return null;
    }

    private void Open()
    {
        if (service == null) { StartService(true); return; }
        if (url == null) { openPending = true; return; }
        openPending = false;
        try
        {
            if (browser != null && !browser.HasExited)
            {
                browser.Refresh();
                var handle = browser.MainWindowHandle;
                if (handle != IntPtr.Zero && browser.MainWindowTitle == "CoAgent · 本机互联")
                {
                    if (IsIconic(handle)) ShowWindowAsync(handle, 9); // SW_RESTORE
                    SetForegroundWindow(handle);
                    return;
                }
            }
            if (opened.IsRunning && opened.Elapsed.TotalSeconds < 2) return;
            opened.Restart();
            string edge = FindEdge();
            if (edge != null)
            {
                string profile = Path.Combine(Environment.GetFolderPath(
                    Environment.SpecialFolder.LocalApplicationData), "CoAgent", "Window");
                var next = Process.Start(new ProcessStartInfo(edge,
                    "--no-first-run --no-default-browser-check --disable-extensions --disable-sync --disable-background-mode " +
                    "--user-data-dir=\"" + profile + "\" --app=\"" + url + "\"") { UseShellExecute = false });
                // Edge can hand a new window to a running process for this profile.
                if (browser != null && !browser.HasExited) next.Dispose();
                else
                {
                    if (browser != null) browser.Dispose();
                    browser = next;
                }
                return;
            }
        }
        catch (Exception) { /* Try the default browser instead. */ }
        try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
        catch (Exception) { Warn("无法打开窗口。请检查系统默认浏览器。"); }
    }

    private static string StartupCommand { get { return "\"" + Application.ExecutablePath + "\" --background"; } }

    private void RefreshStartup()
    {
        try
        {
            using (var key = Registry.CurrentUser.OpenSubKey(RunKey))
                startup.Checked = key != null && String.Equals(key.GetValue(RunName) as string,
                    StartupCommand, StringComparison.OrdinalIgnoreCase);
            startup.Enabled = true;
        }
        catch (Exception) { startup.Enabled = false; }
    }

    private void ToggleStartup()
    {
        if (!startup.Checked && StartupCommand.Length > 260)
        {
            Warn("程序路径太长，请将文件夹移至更短的路径。");
            return;
        }
        try
        {
            using (var key = Registry.CurrentUser.CreateSubKey(RunKey))
            {
                if (startup.Checked) key.DeleteValue(RunName, false);
                else key.SetValue(RunName, StartupCommand);
            }
        }
        catch (Exception) { Warn("无法更改登录启动项。请检查当前用户权限。"); }
        RefreshStartup();
    }

    private void Warn(string message)
    {
        tray.ShowBalloonTip(5000, "CoAgent", message, ToolTipIcon.Warning);
    }

    private void Fail(string message)
    {
        StopService();
        tray.Text = "CoAgent · 服务已停止，点击重试";
        Warn(message);
    }

    private void StopService()
    {
        url = null;
        opened.Reset();
        if (browser != null)
        {
            try { if (!browser.HasExited && browser.MainWindowTitle == "CoAgent · 本机互联") browser.CloseMainWindow(); }
            catch (InvalidOperationException) { }
            browser.Dispose();
            browser = null;
        }
        if (service == null) return;
        try
        {
            // The desktop entry point also sees EOF if this process crashes.
            try { service.StandardInput.Close(); }
            catch (IOException) { }
            if (!service.WaitForExit(3000)) service.Kill();
        }
        catch (InvalidOperationException) { }
        catch (System.ComponentModel.Win32Exception) { }
        service.Dispose();
        service = null;
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !disposed)
        {
            disposed = true;
            timer.Dispose();
            tray.Visible = false;
            StopService();
            tray.Icon.Dispose();
            tray.Dispose();
            menu.Dispose();
        }
        base.Dispose(disposing);
    }
}
