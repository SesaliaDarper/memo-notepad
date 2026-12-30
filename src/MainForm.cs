using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Memo
{
    public class MainForm : Form
    {
        // ------------------------------------------------------------
        // 常量
        // ------------------------------------------------------------
        private const string HOST = "memo.app";
        private const int DEFAULT_W = 1200;
        private const int DEFAULT_H = 780;
        private const int MIN_W_CSS = 600;
        private const int MIN_H_CSS = 440;

        // ------------------------------------------------------------
        // 字段
        // ------------------------------------------------------------
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer();
        private readonly string _dataDir;
        private readonly string _cacheDir;
        private readonly string _notesFile;
        private readonly string _settingsFile;
        private readonly string _wwwDir;

        private WebView2 _web;
        private Rectangle _dragRect = Rectangle.Empty;
        private bool _isDark;
        private string _currentSkin = "whale";
        private bool _closing;
        private bool _webReady;

        // 悬浮球 / 快捷面板
        private CoreWebView2Environment _env;
        private FloatForm _float;
        private BallForm _ball;
        private Point _ballLocation = Point.Empty;
        private Size _floatSize = Size.Empty;
        private bool _floatEnabled = true;
        private bool _hotkeyOk;

        // 球相对面板左上角的偏移：面板被拖到别处后，球跟着一起走
        private Point _ballOffsetInPanel = Point.Empty;
        private bool _ballOffsetValid;

        // 系统托盘
        private NotifyIcon _tray;
        private ContextMenuStrip _trayMenu;
        private bool _reallyExit;
        private bool _trayHintShown;
        private const int HOTKEY_ID = 0x4D45;

        // 调试 / 截图模式
        private string _shotPath;
        private string _shotTheme;
        private string _shotScript;
        private string _shotFloatPath;
        private string _shotFloatScript;
        private string _shotLateScript;
        private string _shotBallPath;
        private string _dataOverride;      // 调试用：把数据目录指到别处，不碰真实数据
        private int _shotDelay = 2600;

        // ------------------------------------------------------------
        // 构造
        // ------------------------------------------------------------
        public MainForm(string[] argv)
        {
            ParseArgs(argv);

            string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            _dataDir = Path.Combine(appData, "Memo");
            _cacheDir = Path.Combine(localAppData, "Memo", "WebView2");

            // 调试 / 自动化测试时可以把数据挪走，避免动到用户真实笔记
            if (!string.IsNullOrEmpty(_dataOverride))
            {
                _dataDir = _dataOverride;
                _cacheDir = Path.Combine(_dataOverride, "_cache");
            }

            _notesFile = Path.Combine(_dataDir, "notes.json");
            _settingsFile = Path.Combine(_dataDir, "window.json");
            SafeCreateDirectory(_dataDir);
            SafeCreateDirectory(_cacheDir);
            LogDir = _dataDir;      // 日志跟数据放一起

            _wwwDir = ResolveWwwDir();

            SuspendLayout();
            AutoScaleMode = AutoScaleMode.None;
            Text = "备忘录";
            Font = new Font("Microsoft YaHei UI", 9F);
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            BackColor = Color.FromArgb(238, 240, 244);
            MinimumSize = new Size(MIN_W_CSS, MIN_H_CSS);
            KeyPreview = true;
            DoubleBuffered = true;
            AllowTransparency = false;

            RestoreWindowState();

            _web = new WebView2();
            _web.Dock = DockStyle.Fill;
            _web.DefaultBackgroundColor = Color.FromArgb(238, 240, 244);
            Controls.Add(_web);

            ResumeLayout(false);

            Load += OnFormLoad;
            Shown += OnFormShown;
            Resize += OnFormResize;
            FormClosing += OnFormClosing;
        }

        // ------------------------------------------------------------
        // 命令行参数
        // ------------------------------------------------------------
        private void ParseArgs(string[] argv)
        {
            if (argv == null) return;
            for (int i = 1; i < argv.Length; i++)
            {
                string a = argv[i];
                if (a == "--shot" && i + 1 < argv.Length) _shotPath = argv[++i];
                else if (a == "--shot-theme" && i + 1 < argv.Length) _shotTheme = argv[++i];
                else if (a == "--shot-script" && i + 1 < argv.Length) _shotScript = argv[++i];
                else if (a == "--shot-float" && i + 1 < argv.Length) _shotFloatPath = argv[++i];
                else if (a == "--shot-float-script" && i + 1 < argv.Length) _shotFloatScript = argv[++i];
                else if (a == "--shot-ball" && i + 1 < argv.Length) _shotBallPath = argv[++i];
                else if (a == "--shot-late-script" && i + 1 < argv.Length) _shotLateScript = argv[++i];
                else if (a == "--data" && i + 1 < argv.Length) _dataOverride = argv[++i];
                else if (a == "--shot-delay" && i + 1 < argv.Length)
                {
                    int d;
                    if (int.TryParse(argv[i + 1], out d)) { _shotDelay = d; i++; }
                }
            }
        }

        // ------------------------------------------------------------
        // 资源目录：优先 exe 旁的 www，否则从嵌入资源释放
        // ------------------------------------------------------------
        private string ResolveWwwDir()
        {
            try
            {
                string exeDir = Path.GetDirectoryName(Application.ExecutablePath);
                string side = Path.Combine(exeDir, "www");
                if (File.Exists(Path.Combine(side, "index.html"))) return side;
            }
            catch { }

            string target = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Memo", "www");
            SafeCreateDirectory(target);
            SafeCreateDirectory(Path.Combine(target, "img"));

            ExtractResource("www.index.html", Path.Combine(target, "index.html"));
            ExtractResource("www.styles.css", Path.Combine(target, "styles.css"));
            ExtractResource("www.app.js",     Path.Combine(target, "app.js"));
            ExtractResource("www.shared.js",  Path.Combine(target, "shared.js"));
            ExtractResource("www.float.html", Path.Combine(target, "float.html"));
            ExtractResource("www.float.css",  Path.Combine(target, "float.css"));
            ExtractResource("www.float.js",   Path.Combine(target, "float.js"));
            // 角色素材：一个位置一张
            ExtractResource("www.img.bust.webp",
                Path.Combine(target, "img", "bust.webp"));
            ExtractResource("www.img.lie.webp",
                Path.Combine(target, "img", "lie.webp"));
            ExtractResource("www.img.sit.webp",
                Path.Combine(target, "img", "sit.webp"));
            ExtractResource("www.img.smile.webp",
                Path.Combine(target, "img", "smile.webp"));
            ExtractResource("www.img.avatar.webp",
                Path.Combine(target, "img", "avatar.webp"));
            ExtractResource("www.img.peek.webp",
                Path.Combine(target, "img", "peek.webp"));
            ExtractResource("www.img.logo.webp",
                Path.Combine(target, "img", "logo.webp"));
            // Gemini 主题素材（一位置一图，不复用）
            ExtractResource("www.img.gemini-bust.webp",
                Path.Combine(target, "img", "gemini-bust.webp"));
            ExtractResource("www.img.gemini-lie.webp",
                Path.Combine(target, "img", "gemini-lie.webp"));
            ExtractResource("www.img.gemini-sit.webp",
                Path.Combine(target, "img", "gemini-sit.webp"));
            ExtractResource("www.img.gemini-smile.webp",
                Path.Combine(target, "img", "gemini-smile.webp"));
            ExtractResource("www.img.gemini-avatar.webp",
                Path.Combine(target, "img", "gemini-avatar.webp"));
            ExtractResource("www.img.gemini-peek.webp",
                Path.Combine(target, "img", "gemini-peek.webp"));
            ExtractResource("www.img.gemini-logo.webp",
                Path.Combine(target, "img", "gemini-logo.webp"));
            return target;
        }

        private static void ExtractResource(string name, string path)
        {
            try
            {
                Assembly asm = Assembly.GetExecutingAssembly();
                using (Stream s = asm.GetManifestResourceStream(name))
                {
                    if (s == null) return;
                    using (FileStream fs = new FileStream(path, FileMode.Create, FileAccess.Write))
                    {
                        s.CopyTo(fs);
                    }
                }
            }
            catch { }
        }

        private static void SafeCreateDirectory(string path)
        {
            try { if (!Directory.Exists(path)) Directory.CreateDirectory(path); }
            catch { }
        }

        /// <summary>日志目录，跟随当前数据目录（--data 调试时也会跟着走）</summary>
        internal static string LogDir;

        /// <summary>把前端上报的脚本异常写入 debug.log</summary>
        internal static void AppendLog(string text)
        {
            if (string.IsNullOrEmpty(text)) return;
            try
            {
                string dir = LogDir;
                if (string.IsNullOrEmpty(dir))
                {
                    dir = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Memo");
                }
                SafeCreateDirectory(dir);
                string file = Path.Combine(dir, "debug.log");
                try
                {
                    FileInfo fi = new FileInfo(file);
                    if (fi.Exists && fi.Length > 512 * 1024) File.Delete(file);
                }
                catch { }
                File.AppendAllText(file,
                    DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + text + Environment.NewLine,
                    new UTF8Encoding(false));
            }
            catch { }
        }

        // ------------------------------------------------------------
        // DPI 换算
        // ------------------------------------------------------------
        private int Scale(int cssPx)
        {
            int dpi = DeviceDpi > 0 ? DeviceDpi : 96;
            return (int)Math.Round(cssPx * dpi / 96.0);
        }

        // ------------------------------------------------------------
        // 启动
        // ------------------------------------------------------------
        private async void OnFormLoad(object sender, EventArgs e)
        {
            ApplyWindowChrome();
            SetupTray();
            try
            {
                CoreWebView2Environment env =
                    await CoreWebView2Environment.CreateAsync(null, _cacheDir, null);
                _env = env;
                await _web.EnsureCoreWebView2Async(env);

                CoreWebView2 core = _web.CoreWebView2;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.IsZoomControlEnabled = false;
                core.Settings.AreBrowserAcceleratorKeysEnabled = false;
                // 关掉 WebView2 自带的右键菜单（重新加载 / 检查 / 打印…）——
                // 列表里那个「标记完成 / 置顶 / 删除」是我们自己画的 HTML 菜单，不受影响
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.IsPasswordAutosaveEnabled = false;
                core.Settings.IsGeneralAutofillEnabled = false;

                core.SetVirtualHostNameToFolderMapping(
                    HOST, _wwwDir, CoreWebView2HostResourceAccessKind.Allow);

                core.WebMessageReceived += OnWebMessage;
                core.ProcessFailed += OnProcessFailed;
                core.NewWindowRequested += OnNewWindowRequested;

                _webReady = true;
                RegisterGlobalHotkey();
                core.Navigate("https://" + HOST + "/index.html");

                // 悬浮球默认常驻
                LoadFloatSettings();
                if (_floatEnabled) ShowBall();
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "无法启动内置浏览器内核（WebView2）。\r\n\r\n" + ex.Message +
                    "\r\n\r\n请确认已安装 Microsoft Edge WebView2 运行时。",
                    "备忘录 · 启动失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
            }
        }

        private void OnFormShown(object sender, EventArgs e)
        {
            if (!string.IsNullOrEmpty(_shotPath) || !string.IsNullOrEmpty(_shotFloatPath) ||
                !string.IsNullOrEmpty(_shotBallPath))
            {
                Timer t = new Timer();
                t.Interval = Math.Max(600, _shotDelay);
                t.Tick += async delegate(object s2, EventArgs a2)
                {
                    t.Stop();
                    t.Dispose();
                    await CaptureAndExitAsync();
                };
                t.Start();
            }
        }

        private async Task CaptureAndExitAsync()
        {
            try
            {
                if (!string.IsNullOrEmpty(_shotTheme) && _webReady)
                {
                    await _web.CoreWebView2.ExecuteScriptAsync(
                        "window.__forceTheme && window.__forceTheme('" + _shotTheme + "')");
                    await Task.Delay(700);
                }

                if (!string.IsNullOrEmpty(_shotScript) && _webReady)
                {
                    await _web.CoreWebView2.ExecuteScriptAsync(_shotScript);
                    await Task.Delay(900);
                }

                if (!string.IsNullOrEmpty(_shotPath))
                {
                    using (FileStream fs = new FileStream(_shotPath, FileMode.Create, FileAccess.Write))
                    {
                        await _web.CoreWebView2.CapturePreviewAsync(
                            CoreWebView2CapturePreviewImageFormat.Png, fs);
                    }
                }

                // 悬浮面板：呼出 → 等待渲染 → 截图
                if (!string.IsNullOrEmpty(_shotFloatPath))
                {
                    ShowBall();
                    await Task.Delay(600);
                    ExpandPanel();
                    await Task.Delay(1900);

                    // 面板已经展开之后再切一次主题，用来验证运行时的主题同步
                    if (!string.IsNullOrEmpty(_shotTheme) && _webReady)
                    {
                        await _web.CoreWebView2.ExecuteScriptAsync(
                            "window.__forceTheme && window.__forceTheme('" + _shotTheme + "')");
                        await Task.Delay(800);
                    }

                    // 面板展开之后再动主窗口的数据，验证推送是否及时
                    if (!string.IsNullOrEmpty(_shotLateScript) && _webReady)
                    {
                        await _web.CoreWebView2.ExecuteScriptAsync(_shotLateScript);
                        await Task.Delay(1200);
                    }

                    if (_float != null && !_float.IsDisposed)
                    {
                        if (!string.IsNullOrEmpty(_shotFloatScript))
                        {
                            await _float.RunScriptAsync(_shotFloatScript);
                            await Task.Delay(900);
                        }
                        await _float.CaptureAsync(_shotFloatPath);
                    }
                }

                // 悬浮球本体
                if (!string.IsNullOrEmpty(_shotBallPath))
                {
                    ShowBall();
                    await Task.Delay(1200);
                    if (_ball != null && !_ball.IsDisposed) _ball.SavePng(_shotBallPath);
                }
            }
            catch (Exception ex)
            {
                try { File.WriteAllText(_shotPath + ".error.txt", ex.ToString()); }
                catch { }
            }
            _closing = true;
            _reallyExit = true;      // 截图模式要真的退出，不能收进托盘
            Close();
        }

        /// <summary>网页里的外链一律交给系统默认浏览器打开</summary>
        private void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            e.Handled = true;
            OpenExternalUrl(e.Uri);
        }

        private void OnProcessFailed(object sender, CoreWebView2ProcessFailedEventArgs e)
        {
            if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited && !_closing)
            {
                try { BeginInvoke(new Action(Close)); }
                catch { }
            }
        }

        // ------------------------------------------------------------
        // 前端消息
        // ------------------------------------------------------------
        private void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                string raw = e.WebMessageAsJson;
                Dictionary<string, object> msg =
                    _json.Deserialize<Dictionary<string, object>>(raw);
                if (msg == null) return;

                string type = GetString(msg, "type");
                switch (type)
                {
                    case "load":
                        SendNotes();
                        break;

                    case "save":
                        SaveNotes(GetString(msg, "data"));
                        break;

                    case "win":
                        HandleWindowCommand(GetString(msg, "action"));
                        break;

                    case "dragRegion":
                        HandleDragRegion(msg);
                        break;

                    case "theme":
                        SetDarkTheme(GetString(msg, "value") == "dark");
                        break;

                    case "skin":
                        // 主题风格（配色 + 角色元素）变化：同步给悬浮面板和悬浮球
                        {
                            string sk = GetString(msg, "value");
                            if (!string.IsNullOrEmpty(sk)) _currentSkin = sk;
                            if (_float != null && !_float.IsDisposed) _float.Post(raw);
                            if (_ball != null && !_ball.IsDisposed) _ball.SetSkin(_currentSkin);
                        }
                        break;

                    case "state":
                        // 前端同步保存状态（用于窗口标题等）
                        break;

                    case "openExternal":
                        OpenExternalUrl(GetString(msg, "url"));
                        break;

                    case "revealData":
                        RevealDataFolder();
                        break;

                    case "getSettings":
                        PostSettings();
                        break;

                    case "setAutostart":
                        {
                            bool want = Convert.ToBoolean(msg["value"]);
                            bool ok = SetAutostart(want);
                            if (!ok) AppendLog("[autostart] 写入注册表失败");
                            PostSettings();
                        }
                        break;

                    case "floatData":
                        // 主窗口把最新数据推给悬浮面板
                        if (_float != null && !_float.IsDisposed) _float.Post(raw);
                        break;

                    case "dragBegin":
                        _dragOrigin = Location;
                        _dragging = true;
                        break;

                    case "dragMove":
                        if (_dragging)
                        {
                            int dx = ToInt(msg, "dx");
                            int dy = ToInt(msg, "dy");
                            Location = new Point(_dragOrigin.X + dx, _dragOrigin.Y + dy);
                        }
                        break;

                    case "dragEnd":
                        _dragging = false;
                        break;

                    case "resizeBegin":
                        _resizeEdge = GetString(msg, "edge");
                        _resizeOrigin = Bounds;
                        _resizing = true;
                        break;

                    case "resizeMove":
                        if (_resizing)
                        {
                            ApplyResize(_resizeEdge, _resizeOrigin,
                                ToInt(msg, "dx"), ToInt(msg, "dy"),
                                Scale(MIN_W_CSS), Scale(MIN_H_CSS));
                        }
                        break;

                    case "resizeEnd":
                        _resizing = false;
                        SaveWindowState();
                        break;

                    case "toggleBall":
                        ToggleFloatPanel();
                        break;

                    case "log":
                        AppendLog(GetString(msg, "text"));
                        break;
                }
            }
            catch { }
        }

        private static string GetString(Dictionary<string, object> d, string key)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null)
                return Convert.ToString(v, CultureInfo.InvariantCulture);
            return null;
        }

        private void Post(string json)
        {
            try
            {
                if (_webReady && _web != null && _web.CoreWebView2 != null)
                    _web.CoreWebView2.PostWebMessageAsJson(json);
            }
            catch { }
        }

        // ------------------------------------------------------------
        // 笔记读写
        // ------------------------------------------------------------
        private void SendNotes()
        {
            string content = "[]";
            try
            {
                if (File.Exists(_notesFile))
                {
                    string raw = File.ReadAllText(_notesFile, Encoding.UTF8).Trim();
                    if (raw.Length > 0)
                    {
                        // 校验：必须是合法 JSON，否则忽略损坏的文件
                        _json.DeserializeObject(raw);
                        content = raw;
                    }
                }
            }
            catch { content = "[]"; }

            Post("{\"type\":\"notes\",\"data\":" + content +
                 ",\"where\":" + _json.Serialize(_notesFile) +
                 ",\"user\":" + _json.Serialize(Environment.UserName) + "}");
        }

        private void SaveNotes(string data)
        {
            if (string.IsNullOrEmpty(data)) return;
            try
            {
                _json.DeserializeObject(data);   // 校验
                string tmp = _notesFile + ".tmp";
                File.WriteAllText(tmp, data, new UTF8Encoding(false));
                if (File.Exists(_notesFile))
                {
                    File.Replace(tmp, _notesFile, _notesFile + ".bak", true);
                }
                else
                {
                    File.Move(tmp, _notesFile);
                }
                Post("{\"type\":\"saved\",\"ok\":true}");
            }
            catch (Exception ex)
            {
                Post("{\"type\":\"saved\",\"ok\":false,\"error\":" + _json.Serialize(ex.Message) + "}");
            }
        }

        // ------------------------------------------------------------
        // 窗口控制
        // ------------------------------------------------------------
        private void HandleDragRegion(Dictionary<string, object> msg)
        {
            try
            {
                object o;
                if (!msg.TryGetValue("rect", out o) || o == null) return;
                object[] arr = o as object[];
                if (arr == null || arr.Length < 4) return;
                int x = Convert.ToInt32(arr[0]);
                int y = Convert.ToInt32(arr[1]);
                int w = Convert.ToInt32(arr[2]);
                int h = Convert.ToInt32(arr[3]);
                _dragRect = (w <= 0 || h <= 0) ? Rectangle.Empty : new Rectangle(x, y, w, h);
            }
            catch { }
        }

        private void HandleWindowCommand(string action)
        {
            try
            {
                switch (action)
                {
                    case "min":
                        WindowState = FormWindowState.Minimized;
                        break;
                    case "max":
                        WindowState = (WindowState == FormWindowState.Maximized)
                            ? FormWindowState.Normal
                            : FormWindowState.Maximized;
                        break;
                    case "close":
                        Close();
                        break;
                    case "focus":
                        ActivateSelf();
                        break;
                    case "toFloat":
                        CollapseMainToFloat();
                        break;
                }
            }
            catch { }
        }

        private void SetDarkTheme(bool dark)
        {
            _isDark = dark;
            ApplyWindowChrome();
            try
            {
                BackColor = dark ? Color.FromArgb(12, 14, 18) : Color.FromArgb(238, 240, 244);
                if (_web != null) _web.DefaultBackgroundColor = BackColor;

                // 悬浮面板要跟着主窗口一起换主题
                if (_float != null && !_float.IsDisposed)
                {
                    _float.SyncTheme(dark);
                    _float.Post("{\"type\":\"setTheme\",\"value\":\"" +
                        (dark ? "dark" : "light") + "\"}");
                }
            }
            catch { }
        }

        /// <summary>用系统默认程序打开外部链接</summary>
        public static void OpenExternalUrl(string url)
        {
            if (string.IsNullOrEmpty(url)) return;
            if (url.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
                url.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
                url.StartsWith("mailto:", StringComparison.OrdinalIgnoreCase))
            {
                try { System.Diagnostics.Process.Start(url); }
                catch { }
            }
        }

        // ------------------------------------------------------------
        // 开机自启（写 HKCU 的 Run 项，不需要管理员权限）
        // ------------------------------------------------------------
        private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        private const string RunValue = "MemoNotes";

        private bool GetAutostart()
        {
            try
            {
                using (RegistryKey k = Registry.CurrentUser.OpenSubKey(RunKey, false))
                {
                    if (k == null) return false;
                    object v = k.GetValue(RunValue);
                    return v != null && Convert.ToString(v).Trim().Length > 0;
                }
            }
            catch { return false; }
        }

        private bool SetAutostart(bool on)
        {
            try
            {
                using (RegistryKey k = Registry.CurrentUser.OpenSubKey(RunKey, true))
                {
                    if (k == null) return false;

                    if (on)
                    {
                        string exe = Application.ExecutablePath;
                        k.SetValue(RunValue, "\"" + exe + "\"", RegistryValueKind.String);
                    }
                    else if (k.GetValue(RunValue) != null)
                    {
                        k.DeleteValue(RunValue, false);
                    }
                    return true;
                }
            }
            catch { return false; }
        }

        /// <summary>把宿主侧的设置（开机自启、悬浮球、数据路径）回给设置页</summary>
        private void PostSettings()
        {
            Post("{\"type\":\"settings\"," +
                 "\"autostart\":" + (GetAutostart() ? "true" : "false") + "," +
                 "\"ball\":" + (_floatEnabled ? "true" : "false") + "," +
                 "\"dataDir\":" + _json.Serialize(_dataDir) + "," +
                 "\"dataFile\":" + _json.Serialize(_notesFile) + "," +
                 "\"version\":\"1.0\"}");
        }

        /// <summary>在资源管理器中定位数据文件</summary>
        private void RevealDataFolder()        {
            try
            {
                if (File.Exists(_notesFile))
                {
                    System.Diagnostics.Process.Start("explorer.exe", "/select,\"" + _notesFile + "\"");
                }
                else
                {
                    SafeCreateDirectory(_dataDir);
                    System.Diagnostics.Process.Start("explorer.exe", "\"" + _dataDir + "\"");
                }
            }
            catch { }
        }

        private void ApplyWindowChrome()
        {
            if (!IsHandleCreated) return;
            try
            {
                int round = (WindowState == FormWindowState.Maximized)
                    ? Native.DWMWCP_DONOTROUND : Native.DWMWCP_ROUND;
                Native.DwmSetWindowAttribute(Handle, Native.DWMWA_WINDOW_CORNER_PREFERENCE,
                    ref round, sizeof(int));

                int darkMode = _isDark ? 1 : 0;
                Native.DwmSetWindowAttribute(Handle, Native.DWMWA_USE_IMMERSIVE_DARK_MODE,
                    ref darkMode, sizeof(int));
            }
            catch { }
        }

        // ------------------------------------------------------------
        // 悬浮快捷面板
        // ------------------------------------------------------------
        public bool IsDarkTheme { get { return _isDark; } }

        private void RegisterGlobalHotkey()
        {
            try
            {
                _hotkeyOk = Native.RegisterHotKey(
                    Handle, HOTKEY_ID,
                    Native.MOD_CONTROL | Native.MOD_SHIFT | Native.MOD_NOREPEAT,
                    0x4D /* M */);
            }
            catch { _hotkeyOk = false; }

            if (!_hotkeyOk)
            {
                // 热键被别的程序占用时，不影响其它功能
                Console.WriteLine("Ctrl+Shift+M 热键注册失败");
            }
        }

        /// <summary>Ctrl+Shift+M：显示悬浮球；若球或面板已显示，则全部收起</summary>
        public void ToggleFloatPanel()
        {
            try
            {
                bool ballVisible  = _ball  != null && !_ball.IsDisposed  && _ball.Visible;
                bool panelVisible = _float != null && !_float.IsDisposed && _float.Visible;

                if (ballVisible || panelVisible) HideFloatAll();
                else ShowBall();
            }
            catch { }
        }

        /// <summary>显示悬浮球（面板若开着则先收起）</summary>
        private void ShowBall()
        {
            if (_env == null) return;

            if (_float != null && !_float.IsDisposed && _float.Visible) _float.Hide();

            Point loc = LoadFloatBallLocation();   // 必须先定位，再落盘

            if (_ball == null || _ball.IsDisposed)
            {
                _ball = new BallForm();
                _ball.SetSkin(_currentSkin);
                _ball.Clicked += delegate { ExpandPanel(); };
                _ball.Moved += delegate(Point p) { SaveFloatState(p); };
                _ball.Show();
            }
            else
            {
                _ball.SetSkin(_currentSkin);
            }

            _ballLocation = loc;
            _floatEnabled = true;
            _ball.ShowAt(loc);
            _ball.PlayAppear(190);       // 从小弹出来
            SaveFloatFile();
            NotifyBallState();
        }

        /// <summary>把球的位置夹回工作区，别让它跑出屏幕</summary>
        private Point ClampBallToScreen(Point p)
        {
            int size = (_ball != null && !_ball.IsDisposed) ? _ball.Width : Scale(78);
            Rectangle wa = Screen.FromPoint(p).WorkingArea;
            int x = Math.Max(wa.Left, Math.Min(p.X, wa.Right - size));
            int y = Math.Max(wa.Top, Math.Min(p.Y, wa.Bottom - size));
            return new Point(x, y);
        }

        /// <summary>
        /// 面板被拖动 / 缩放后调用：让悬浮球跟着面板走，
        /// 这样收起来时球就在面板旁边，而不是跳回屏幕另一头。
        /// </summary>
        public void OnFloatPanelMoved(Rectangle panelBounds)
        {
            if (!_ballOffsetValid) return;
            try
            {
                Point p = ClampBallToScreen(new Point(
                    panelBounds.Left + _ballOffsetInPanel.X,
                    panelBounds.Top + _ballOffsetInPanel.Y));

                _ballLocation = p;
                SaveFloatFile();
            }
            catch { }
        }

        /// <summary>把球展开成快捷面板</summary>
        private void ExpandPanel()
        {
            try
            {
                bool hasBall = _ball != null && !_ball.IsDisposed && _ball.Visible;
                Point ballCenter = new Point(0, 0);
                Point ballLeftTop = Point.Empty;

                if (hasBall)
                {
                    ballLeftTop = _ball.Location;
                    ballCenter = new Point(_ball.Left + _ball.Width / 2, _ball.Top + _ball.Height / 2);
                    SaveFloatState(_ball.Location);

                    // 球缩小淡出，同时面板从球的位置展开 —— 视觉上是「球化开成面板」
                    BallForm dying = _ball;
                    dying.PlayVanish(150, delegate
                    {
                        try { if (dying != null && !dying.IsDisposed) dying.Hide(); }
                        catch { }
                    });
                }

                if (_float == null || _float.IsDisposed)
                {
                    if (_env == null) return;
                    _float = new FloatForm(this, _env, _wwwDir, LoadSavedFloatSize());
                    _float.FormClosed += delegate { _float = null; };
                    _float.Show();
                }

                _float.SyncTheme(_isDark);
                _float.ShowPanel(hasBall ? (Point?)ballCenter : null);

                // 面板位置这时已经定下来了，记住球相对面板的偏移
                if (hasBall)
                {
                    _ballOffsetInPanel = new Point(
                        ballLeftTop.X - _float.Left,
                        ballLeftTop.Y - _float.Top);
                    _ballOffsetValid = true;
                }
            }
            catch { }
        }

        /// <summary>
        /// 主窗口 → 悬浮窗：把主窗口收起来，球出现在原窗口附近并直接展开成面板。
        /// 和 Ctrl+Shift+M 的区别是这里明确是「我不用大窗口了」，所以一定落到面板上。
        /// </summary>
        public void CollapseMainToFloat()
        {
            try
            {
                SaveWindowState();
                Hide();                 // 收进托盘，进程还在跑
                ShowBall();             // 球先出现（定好位置）
                ExpandPanel();          // 再从球的位置展开成面板
            }
            catch { }
        }

        /// <summary>面板收起成小球</summary>
        public void CollapseToBall()
        {
            try
            {
                if (_float != null && !_float.IsDisposed && _float.Visible)
                {
                    // 保险起见再同步一次，然后才收起
                    OnFloatPanelMoved(_float.Bounds);
                    _float.Hide();
                }
                ShowBall();
            }
            catch { }
        }

        private void HideFloatAll()
        {
            if (_ball != null && !_ball.IsDisposed)
            {
                if (_ball.Visible) SaveFloatState(_ball.Location);
                _ball.Hide();
            }
            if (_float != null && !_float.IsDisposed && _float.Visible) _float.Hide();

            _floatEnabled = false;
            SaveFloatFile();
            NotifyBallState();
        }

        private void NotifyBallState()
        {
            Post("{\"type\":\"ballState\",\"enabled\":" + (_floatEnabled ? "true" : "false") + "}");
        }

        /// <summary>未拖动过时，把球放在主窗口右下角外侧</summary>
        private Point LoadFloatBallLocation()
        {
            if (!_ballLocation.IsEmpty) return _ballLocation;

            Rectangle wa = Screen.FromHandle(Handle).WorkingArea;
            _ballLocation = new Point(wa.Right - 102, wa.Bottom - 112);
            return _ballLocation;
        }

        private static bool IsOnScreen(Point p)
        {
            foreach (Screen sc in Screen.AllScreens)
            {
                if (sc.WorkingArea.Contains(p)) return true;
            }
            return false;
        }

        private void SaveFloatState(Point ballLoc)
        {
            _ballLocation = ballLoc;
            SaveFloatFile();
        }

        private void SaveFloatFile()
        {
            try
            {
                Point p = _ballLocation;
                if (p.IsEmpty && _ball != null && !_ball.IsDisposed) p = _ball.Location;
                if (p.IsEmpty) return;   // 还没定位过，不写脏数据

                Dictionary<string, object> d = new Dictionary<string, object>();
                d["x"] = p.X;
                d["y"] = p.Y;
                d["enabled"] = _floatEnabled;
                if (!_floatSize.IsEmpty)
                {
                    d["w"] = _floatSize.Width;
                    d["h"] = _floatSize.Height;
                }
                File.WriteAllText(Path.Combine(_dataDir, "float.json"),
                    _json.Serialize(d), new UTF8Encoding(false));
            }
            catch { }
        }

        /// <summary>悬浮面板被拖拽改过大小后调用</summary>
        public void SaveFloatSize(int w, int h)
        {
            _floatSize = new Size(w, h);
            SaveFloatFile();
        }

        /// <summary>读取上次保存的面板尺寸，没保存过返回 Size.Empty</summary>
        private Size LoadSavedFloatSize()
        {
            return _floatSize;
        }

        /// <summary>
        /// 一次性把 float.json 读进内存。
        /// 必须整体读进来——如果分散地读、而保存时又整体覆盖写，
        /// 没被读到的字段就会在下一次保存时被悄悄抹掉。
        /// </summary>
        private void LoadFloatSettings()
        {
            try
            {
                string f = Path.Combine(_dataDir, "float.json");
                if (!File.Exists(f)) return;

                Dictionary<string, object> d = _json.Deserialize<Dictionary<string, object>>(
                    File.ReadAllText(f, Encoding.UTF8));
                if (d == null) return;

                if (d.ContainsKey("enabled")) _floatEnabled = Convert.ToBoolean(d["enabled"]);

                if (d.ContainsKey("x") && d.ContainsKey("y"))
                {
                    Point p = new Point(Convert.ToInt32(d["x"]), Convert.ToInt32(d["y"]));
                    // (0,0) 是早期版本留下的无效值
                    if (!(p.X == 0 && p.Y == 0) && IsOnScreen(p)) _ballLocation = p;
                }

                if (d.ContainsKey("w") && d.ContainsKey("h"))
                {
                    int w = Convert.ToInt32(d["w"]);
                    int h = Convert.ToInt32(d["h"]);
                    if (w >= 260 && w <= 2400 && h >= 300 && h <= 2400)
                        _floatSize = new Size(w, h);
                }
            }
            catch { }
        }

        /// <summary>主窗口请求悬浮窗刷新数据</summary>
        public void RequestFloatData()
        {
            Post("{\"type\":\"provideFloatData\"}");
        }

        /// <summary>把悬浮窗的操作意图转发给主窗口执行</summary>
        public void ForwardToMain(string json)
        {
            Post(json);
        }

        public void ShowMainWindow()
        {
            try
            {
                if (!Visible) Show();
                if (WindowState == FormWindowState.Minimized)
                    WindowState = FormWindowState.Normal;
                ActivateSelf();
            }
            catch { }
        }

        // ------------------------------------------------------------
        // 系统托盘
        // ------------------------------------------------------------
        private void SetupTray()
        {
            try
            {
                _trayMenu = new ContextMenuStrip();
                _trayMenu.ShowImageMargin = false;      // 去掉左侧那条空的图标栏
                _trayMenu.Font = new Font("Microsoft YaHei UI", 9.5F);
                _trayMenu.Padding = new Padding(6, 6, 6, 6);
                _trayMenu.Renderer = new ToolStripProfessionalRenderer(new TrayColors(_isDark));

                _trayMenu.Items.Add(CreateTrayItem("显示主窗口", delegate { ShowMainWindow(); }));
                _trayMenu.Items.Add(CreateTrayItem("显示 / 收起悬浮球", delegate { ToggleFloatPanel(); }));
                _trayMenu.Items.Add(new ToolStripSeparator());
                _trayMenu.Items.Add(CreateTrayItem("退出备忘录", delegate { RealExit(); }));

                // 弹出时把圆角和深色模式贴上去
                _trayMenu.Opened += delegate { StyleTrayMenu(); };

                _tray = new NotifyIcon();
                _tray.Icon = LoadAppIcon();
                _tray.Text = "备忘录";
                _tray.ContextMenuStrip = _trayMenu;
                _tray.Visible = true;
                _tray.DoubleClick += delegate { ShowMainWindow(); };
            }
            catch { }
        }

        private static ToolStripMenuItem CreateTrayItem(string text, EventHandler onClick)
        {
            ToolStripMenuItem item = new ToolStripMenuItem(text);
            item.Padding = new Padding(4, 3, 12, 3);
            item.Click += onClick;
            return item;
        }

        /// <summary>让托盘菜单用 Win11 的圆角，并跟随应用的明暗主题</summary>
        private void StyleTrayMenu()
        {
            try
            {
                if (_trayMenu == null) return;

                // 每次弹出都同步最新的明暗配色和文字颜色
                _trayMenu.Renderer = new ToolStripProfessionalRenderer(new TrayColors(_isDark));
                Color fg = _isDark ? Color.FromArgb(233, 235, 242) : Color.FromArgb(20, 22, 28);
                _trayMenu.ForeColor = fg;
                foreach (ToolStripItem item in _trayMenu.Items)
                {
                    item.ForeColor = fg;
                }

                int round = Native.DWMWCP_ROUND;
                Native.DwmSetWindowAttribute(_trayMenu.Handle,
                    Native.DWMWA_WINDOW_CORNER_PREFERENCE, ref round, sizeof(int));

                int dark = _isDark ? 1 : 0;
                Native.DwmSetWindowAttribute(_trayMenu.Handle,
                    Native.DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, sizeof(int));
            }
            catch { }
        }

        private static Icon LoadAppIcon()
        {
            try
            {
                Icon ic = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                if (ic != null) return ic;
            }
            catch { }
            return SystemIcons.Application;
        }

        /// <summary>关闭按钮：收进托盘继续后台运行</summary>
        private void HideToTray()
        {
            try
            {
                // 注意：不要改 ShowInTaskbar，那会重建窗口句柄；
                // Hide() 之后任务栏按钮本来就会自动消失。
                Hide();
                SaveWindowState();
            }
            catch { }

            if (!_trayHintShown && _tray != null)
            {
                _trayHintShown = true;
                try
                {
                    _tray.ShowBalloonTip(3000, "备忘录仍在后台运行",
                        "已最小化到托盘。双击托盘图标可以重新打开，右键可以退出。",
                        ToolTipIcon.Info);
                }
                catch { }
            }
        }

        /// <summary>真正的退出（托盘菜单）</summary>
        private void RealExit()
        {
            _reallyExit = true;
            try
            {
                if (_ball != null && !_ball.IsDisposed) _ball.Close();
                if (_float != null && !_float.IsDisposed) _float.Close();
            }
            catch { }
            Close();
        }

        private void TearDownTray()
        {
            try
            {
                if (_tray != null)
                {
                    _tray.Visible = false;
                    _tray.Dispose();
                    _tray = null;
                }
                if (_trayMenu != null)
                {
                    _trayMenu.Dispose();
                    _trayMenu = null;
                }
            }
            catch { }
        }

        /// <summary>前端拖动窗口时记录的起始位置</summary>
        private Point _dragOrigin;
        private bool _dragging;

        // 边缘拖拽改变大小
        private string _resizeEdge;
        private Rectangle _resizeOrigin;
        private bool _resizing;

        /// <summary>按拖拽的是哪条边 + 累计位移算出新的窗口矩形</summary>
        private void ApplyResize(string edge, Rectangle origin, int dx, int dy, int minW, int minH)
        {
            if (string.IsNullOrEmpty(edge)) return;

            int left = origin.Left, top = origin.Top, right = origin.Right, bottom = origin.Bottom;

            if (edge.IndexOf('w') >= 0) left = origin.Left + dx;
            if (edge.IndexOf('e') >= 0) right = origin.Right + dx;
            if (edge.IndexOf('n') >= 0) top = origin.Top + dy;
            if (edge.IndexOf('s') >= 0) bottom = origin.Bottom + dy;

            // 不允许缩到比最小尺寸还小
            if (right - left < minW)
            {
                if (edge.IndexOf('w') >= 0) left = right - minW;
                else right = left + minW;
            }
            if (bottom - top < minH)
            {
                if (edge.IndexOf('n') >= 0) top = bottom - minH;
                else bottom = top + minH;
            }

            SetBounds(left, top, right - left, bottom - top);
        }

        private static int ToInt(Dictionary<string, object> d, string key)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null)
                return Convert.ToInt32(v, CultureInfo.InvariantCulture);
            return 0;
        }

        private void OnFormResize(object sender, EventArgs e)
        {
            ApplyWindowChrome();
            if (_resizing) return;   // 拖拽过程中不必反复通知前端
            Post("{\"type\":\"winstate\",\"maximized\":" +
                 (WindowState == FormWindowState.Maximized ? "true" : "false") + "}");
        }

        // ------------------------------------------------------------
        // 窗口消息：无边框拖动 + 最大化边界
        // ------------------------------------------------------------
        protected override void WndProc(ref Message m)
        {
            if (m.Msg == Native.WM_NCHITTEST)
            {
                base.WndProc(ref m);
                if (m.Result.ToInt32() == Native.HTCLIENT)
                {
                    long lp = m.LParam.ToInt64();
                    int sx = (short)(lp & 0xFFFF);
                    int sy = (short)((lp >> 16) & 0xFFFF);
                    Point pt = PointToClient(new Point(sx, sy));

                    if (IsInDragRegion(pt))
                    {
                        m.Result = (IntPtr)Native.HTCAPTION;
                        return;
                    }
                }
                return;
            }

            if (m.Msg == Native.WM_GETMINMAXINFO)
            {
                AdjustMaximizedBounds(ref m);
                return;
            }

            if (m.Msg == Native.WM_HOTKEY)
            {
                int id = m.WParam.ToInt32();
                if (id == HOTKEY_ID)
                {
                    ToggleFloatPanel();
                    return;
                }
            }

            if (Program.ActivateMessage != 0 && m.Msg == Program.ActivateMessage)
            {
                ActivateSelf();
                return;
            }

            base.WndProc(ref m);
        }

        private void AdjustMaximizedBounds(ref Message m)
        {
            try
            {
                Native.MINMAXINFO mmi = (Native.MINMAXINFO)
                    Marshal.PtrToStructure(m.LParam, typeof(Native.MINMAXINFO));

                IntPtr mon = Native.MonitorFromWindow(Handle, Native.MONITOR_DEFAULTTONEAREST);
                Native.MONITORINFO mi = new Native.MONITORINFO();
                mi.cbSize = Marshal.SizeOf(typeof(Native.MONITORINFO));

                if (Native.GetMonitorInfo(mon, ref mi))
                {
                    int workW = mi.rcWork.Right - mi.rcWork.Left;
                    int workH = mi.rcWork.Bottom - mi.rcWork.Top;
                    mmi.ptMaxPosition.x = mi.rcWork.Left - mi.rcMonitor.Left;
                    mmi.ptMaxPosition.y = mi.rcWork.Top - mi.rcMonitor.Top;
                    mmi.ptMaxSize.x = workW;
                    mmi.ptMaxSize.y = workH;
                    mmi.ptMaxTrackSize.x = workW;
                    mmi.ptMaxTrackSize.y = workH;
                }
                mmi.ptMinTrackSize.x = Scale(MIN_W_CSS);
                mmi.ptMinTrackSize.y = Scale(MIN_H_CSS);

                Marshal.StructureToPtr(mmi, m.LParam, true);
            }
            catch { }
            m.Result = IntPtr.Zero;
        }

        /// <summary>判断某点是否落在标题栏的可拖动区域</summary>
        private bool IsInDragRegion(Point pt)
        {
            if (_dragRect != Rectangle.Empty) return _dragRect.Contains(pt);

            // 前端尚未上报时的兜底：主区域顶部空白带（避开侧栏与窗口按钮）
            int barH = Scale(40);
            int btnW = Scale(138);
            int sideW = Scale(304);
            return pt.Y >= 0 && pt.Y < barH
                && pt.X >= sideW && pt.X < ClientSize.Width - btnW;
        }

        private void ActivateSelf()
        {
            try
            {
                if (WindowState == FormWindowState.Minimized)
                    WindowState = FormWindowState.Normal;
                Show();
                Native.ShowWindow(Handle, Native.SW_RESTORE);
                Native.SetForegroundWindow(Handle);
            }
            catch { }
        }

        // ------------------------------------------------------------
        // 窗口位置记忆
        // ------------------------------------------------------------
        private void RestoreWindowState()
        {
            int x = int.MinValue, y = int.MinValue;
            int w = DEFAULT_W, h = DEFAULT_H;
            bool maximized = false;

            try
            {
                if (File.Exists(_settingsFile))
                {
                    Dictionary<string, object> d = _json.Deserialize<Dictionary<string, object>>(
                        File.ReadAllText(_settingsFile, Encoding.UTF8));
                    if (d != null)
                    {
                        if (d.ContainsKey("x")) x = Convert.ToInt32(d["x"]);
                        if (d.ContainsKey("y")) y = Convert.ToInt32(d["y"]);
                        if (d.ContainsKey("w")) w = Convert.ToInt32(d["w"]);
                        if (d.ContainsKey("h")) h = Convert.ToInt32(d["h"]);
                        if (d.ContainsKey("max")) maximized = Convert.ToBoolean(d["max"]);
                    }
                }
            }
            catch { }

            w = Math.Max(MIN_W_CSS, Math.Min(w, 6000));
            h = Math.Max(MIN_H_CSS, Math.Min(h, 4000));

            Rectangle rect = new Rectangle(x, y, w, h);

            bool visible = false;
            if (x != int.MinValue && y != int.MinValue)
            {
                foreach (Screen sc in Screen.AllScreens)
                {
                    Rectangle inter = Rectangle.Intersect(sc.WorkingArea, rect);
                    if (inter.Width > 120 && inter.Height > 80) { visible = true; break; }
                }
            }

            if (!visible)
            {
                Rectangle wa = Screen.PrimaryScreen.WorkingArea;
                rect = new Rectangle(
                    wa.Left + (wa.Width - w) / 2,
                    wa.Top + (wa.Height - h) / 2,
                    w, h);
            }

            Bounds = rect;

            if (maximized)
            {
                // 延后到窗口句柄创建完成后生效
                EventHandler h2 = null;
                h2 = delegate(object s, EventArgs e)
                {
                    Load -= h2;
                    WindowState = FormWindowState.Maximized;
                };
                Load += h2;
            }
        }

        private void SaveWindowState()
        {
            try
            {
                Rectangle r = (WindowState == FormWindowState.Normal) ? Bounds : RestoreBounds;
                Dictionary<string, object> d = new Dictionary<string, object>();
                d["x"] = r.X;
                d["y"] = r.Y;
                d["w"] = r.Width;
                d["h"] = r.Height;
                d["max"] = WindowState == FormWindowState.Maximized;
                File.WriteAllText(_settingsFile, _json.Serialize(d), new UTF8Encoding(false));
            }
            catch { }
        }

        private void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            // 除了系统关机和「托盘菜单 → 退出」，其它关闭都收进托盘继续运行。
            // 注意 CloseReason 未必是 UserClosing（实测 CloseMainWindow 会报
            // TaskManagerClosing），所以这里不能只认 UserClosing。
            if (!_reallyExit && e.CloseReason != CloseReason.WindowsShutDown)
            {
                e.Cancel = true;
                HideToTray();
                return;
            }

            _closing = true;
            SaveWindowState();

            try { if (_hotkeyOk) Native.UnregisterHotKey(Handle, HOTKEY_ID); }
            catch { }

            TearDownTray();

            try
            {
                if (_float != null && !_float.IsDisposed)
                {
                    _float.Close();
                    _float = null;
                }
                if (_ball != null && !_ball.IsDisposed)
                {
                    _ball.Close();
                    _ball = null;
                }
            }
            catch { }

            try { if (_web != null) _web.Dispose(); }
            catch { }
        }
    }

    /// <summary>
    /// 托盘右键菜单的配色表。
    /// 默认的 ProfessionalColorTable 是 Office 蓝，跟应用的两套主题都不搭，
    /// 这里换成角色主题的深海蓝 / 简约主题的中性色。
    /// </summary>
    internal class TrayColors : ProfessionalColorTable
    {
        private readonly bool _dark;

        internal TrayColors(bool dark) { _dark = dark; }

        private Color Bg
        {
            get { return _dark ? Color.FromArgb(18, 28, 50) : Color.FromArgb(252, 254, 255); }
        }
        private Color Hover
        {
            get { return _dark ? Color.FromArgb(36, 56, 96) : Color.FromArgb(233, 241, 252); }
        }
        private Color Line
        {
            get { return _dark ? Color.FromArgb(38, 54, 84) : Color.FromArgb(224, 234, 246); }
        }

        public override Color ToolStripDropDownBackground { get { return Bg; } }
        public override Color ImageMarginGradientBegin { get { return Bg; } }
        public override Color ImageMarginGradientMiddle { get { return Bg; } }
        public override Color ImageMarginGradientEnd { get { return Bg; } }

        public override Color MenuItemSelected { get { return Hover; } }
        public override Color MenuItemSelectedGradientBegin { get { return Hover; } }
        public override Color MenuItemSelectedGradientEnd { get { return Hover; } }
        public override Color MenuItemPressedGradientBegin { get { return Hover; } }
        public override Color MenuItemPressedGradientMiddle { get { return Hover; } }
        public override Color MenuItemPressedGradientEnd { get { return Hover; } }
        public override Color MenuItemBorder { get { return Color.Transparent; } }

        public override Color MenuBorder { get { return Line; } }
        public override Color SeparatorDark { get { return Line; } }
        public override Color SeparatorLight { get { return Line; } }
    }
}
