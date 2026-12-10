using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Memo
{
    /// <summary>
    /// 快捷悬浮面板：无边框小窗，随时呼出查看 / 复制笔记。
    /// 数据由主窗口提供，所有写操作都转发给主窗口执行，避免两个窗口互相覆盖。
    /// </summary>
    public class FloatForm : Form
    {
        private const string HOST = "memo.app";
        private const int W_CSS = 384;
        private const int H_CSS = 592;

        private readonly MainForm _main;
        private readonly CoreWebView2Environment _env;
        private readonly string _wwwDir;
        private readonly Size _savedSize;
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer();

        private WebView2 _web;
        private Rectangle _dragRect = Rectangle.Empty;
        private bool _ready;
        private bool _positioned;
        private Point _dragOrigin;
        private bool _dragging;

        // 边缘拖拽改变大小
        private string _resizeEdge;
        private Rectangle _resizeOrigin;
        private bool _resizing;

        public FloatForm(MainForm main, CoreWebView2Environment env, string wwwDir, Size savedSize)
        {
            _main = main;
            _env = env;
            _wwwDir = wwwDir;
            _savedSize = savedSize;

            AutoScaleMode = AutoScaleMode.None;
            Text = "备忘录 · 快捷面板";
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            TopMost = true;
            KeyPreview = true;
            BackColor = Color.FromArgb(18, 21, 26);
            DoubleBuffered = true;

            _web = new WebView2();
            _web.Dock = DockStyle.Fill;
            _web.DefaultBackgroundColor = BackColor;
            Controls.Add(_web);

            Load += OnFormLoad;
        }

        public bool Ready { get { return _ready; } }

        // ------------------------------------------------------------
        // 初始化
        // ------------------------------------------------------------
        private async void OnFormLoad(object sender, EventArgs e)
        {
            try
            {
                ClientSize = _savedSize.IsEmpty
                    ? new Size(ScaledWidth(), ScaledHeight())
                    : _savedSize;
                PositionAtCorner();
                ApplyWindowChrome();

                await _web.EnsureCoreWebView2Async(_env);

                CoreWebView2 core = _web.CoreWebView2;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.IsZoomControlEnabled = false;
                core.Settings.AreBrowserAcceleratorKeysEnabled = false;
                // 同样关掉自带的右键菜单；面板里没有自定义菜单，右键就是没有反应
                core.Settings.AreDefaultContextMenusEnabled = false;

                core.SetVirtualHostNameToFolderMapping(
                    HOST, _wwwDir, CoreWebView2HostResourceAccessKind.Allow);

                core.WebMessageReceived += OnWebMessage;
                core.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs a)
                {
                    a.Handled = true;
                    MainForm.OpenExternalUrl(a.Uri);
                };

                _ready = true;
                core.Navigate("https://" + HOST + "/float.html");
            }
            catch
            {
                // 悬浮窗初始化失败不影响主程序
                _ready = false;
            }
        }

        private int Dpi()
        {
            return DeviceDpi > 0 ? DeviceDpi : 96;
        }

        private int ScaledWidth()  { return (int)Math.Round(W_CSS * Dpi() / 96.0); }
        private int ScaledHeight() { return (int)Math.Round(H_CSS * Dpi() / 96.0); }

        private void PositionAtCorner()
        {
            Rectangle wa = Screen.FromHandle(_main.Handle).WorkingArea;
            if (_main != null && _main.WindowState == FormWindowState.Normal)
            {
                // 优先贴着主窗口所在屏幕
                Screen sc = Screen.FromControl(_main);
                if (sc != null) wa = sc.WorkingArea;
            }
            int x = wa.Right - Width - (int)Math.Round(26 * Dpi() / 96.0);
            int y = wa.Bottom - Height - (int)Math.Round(26 * Dpi() / 96.0);
            Location = new Point(Math.Max(wa.Left, x), Math.Max(wa.Top, y));
        }

        private void ApplyWindowChrome()
        {
            if (!IsHandleCreated) return;
            try
            {
                int round = Native.DWMWCP_ROUND;
                Native.DwmSetWindowAttribute(Handle, Native.DWMWA_WINDOW_CORNER_PREFERENCE,
                    ref round, sizeof(int));
                int dark = _main.IsDarkTheme ? 1 : 0;
                Native.DwmSetWindowAttribute(Handle, Native.DWMWA_USE_IMMERSIVE_DARK_MODE,
                    ref dark, sizeof(int));
            }
            catch { }
        }

        // ------------------------------------------------------------
        // 与前端通信
        // ------------------------------------------------------------
        public void Post(string json)
        {
            try
            {
                if (_ready && _web != null && _web.CoreWebView2 != null)
                    _web.CoreWebView2.PostWebMessageAsJson(json);
            }
            catch { }
        }

        /// <summary>面板刚显示时刷新一次数据</summary>
        public void RequestData()
        {
            Post("{\"type\":\"requestFocus\"}");
            _main.RequestFloatData();
        }

        private void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string raw = e.WebMessageAsJson;
            try
            {
                Dictionary<string, object> msg = _json.Deserialize<Dictionary<string, object>>(raw);
                if (msg == null) return;
                string type = GetString(msg, "type");

                switch (type)
                {
                    case "load":
                        _main.RequestFloatData();
                        break;

                    case "floatIntent":
                        _main.ForwardToMain(raw);   // 交给主窗口执行
                        break;

                    case "openMain":
                        _main.ShowMainWindow();
                        Hide();
                        break;

                    case "collapse":
                        _main.CollapseToBall();
                        break;

                    case "dragBegin":
                        _dragOrigin = Location;
                        _dragging = true;
                        break;

                    case "dragMove":
                        if (_dragging)
                        {
                            Location = new Point(
                                _dragOrigin.X + ToInt(msg, "dx"),
                                _dragOrigin.Y + ToInt(msg, "dy"));
                        }
                        break;

                    case "dragEnd":
                        _dragging = false;
                        _main.OnFloatPanelMoved(Bounds);   // 让悬浮球跟着面板走
                        break;

                    case "resizeBegin":
                        _resizeEdge = GetString(msg, "edge");
                        _resizeOrigin = Bounds;
                        _resizing = true;
                        break;

                    case "resizeMove":
                        if (_resizing) ApplyResize(ToInt(msg, "dx"), ToInt(msg, "dy"));
                        break;

                    case "resizeEnd":
                        _resizing = false;
                        _main.SaveFloatSize(Width, Height);   // 记住用户调过的大小
                        _main.OnFloatPanelMoved(Bounds);      // 从左上边拖时位置也变了
                        break;

                    case "hide":
                        Hide();
                        break;

                    case "pin":
                        TopMost = Convert.ToBoolean(msg["value"]);
                        break;

                    case "dragRegion":
                        HandleDragRegion(msg);
                        break;

                    case "log":
                        MainForm.AppendLog("[float] " + GetString(msg, "text"));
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

        private static int ToInt(Dictionary<string, object> d, string key)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null)
                return Convert.ToInt32(v, CultureInfo.InvariantCulture);
            return 0;
        }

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

        // ------------------------------------------------------------
        // 无边框拖动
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

                    if (_dragRect != Rectangle.Empty)
                    {
                        if (_dragRect.Contains(pt)) { m.Result = (IntPtr)Native.HTCAPTION; return; }
                    }
                    else
                    {
                        int barH = (int)Math.Round(42 * Dpi() / 96.0);
                        int leftGap = (int)Math.Round(86 * Dpi() / 96.0);
                        int rightGap = (int)Math.Round(116 * Dpi() / 96.0);
                        if (pt.Y >= 0 && pt.Y < barH &&
                            pt.X >= leftGap && pt.X < ClientSize.Width - rightGap)
                        {
                            m.Result = (IntPtr)Native.HTCAPTION;
                            return;
                        }
                    }
                }
                return;
            }
            base.WndProc(ref m);
        }

        /// <summary>显示并前置面板；传入球心时会贴着球展开</summary>
        public void ShowPanel(Point? ballCenter)
        {
            if (ballCenter.HasValue)
            {
                PositionNearBall(ballCenter.Value);
            }
            else if (!_positioned)
            {
                PositionAtCorner();
            }
            _positioned = true;

            Show();
            BringToFront();
            Activate();

            // 告诉前端"从球的方位长出来"
            if (ballCenter.HasValue)
            {
                float ox = (ballCenter.Value.X - Left) / (float)Math.Max(1, Width) * 100f;
                float oy = (ballCenter.Value.Y - Top) / (float)Math.Max(1, Height) * 100f;
                Post("{\"type\":\"expandFrom\",\"x\":" +
                     ox.ToString("0.##", CultureInfo.InvariantCulture) + ",\"y\":" +
                     oy.ToString("0.##", CultureInfo.InvariantCulture) + "}");
            }

            RequestData();
        }

        /// <summary>把面板摆在球旁边，并保证完整落在工作区内</summary>
        private void PositionNearBall(Point ballCenter)
        {
            Rectangle wa = Screen.FromPoint(ballCenter).WorkingArea;
            int w = Width, h = Height;
            int ballR = (int)Math.Round(29 * Dpi() / 96.0);

            int x = ballCenter.X > wa.Left + wa.Width / 2
                ? ballCenter.X + ballR - w
                : ballCenter.X - ballR;

            int y = ballCenter.Y > wa.Top + wa.Height / 2
                ? ballCenter.Y + ballR - h
                : ballCenter.Y - ballR;

            int margin = (int)Math.Round(6 * Dpi() / 96.0);
            x = Math.Max(wa.Left + margin, Math.Min(x, wa.Right - w - margin));
            y = Math.Max(wa.Top + margin, Math.Min(y, wa.Bottom - h - margin));
            Location = new Point(x, y);
        }

        /// <summary>按拖拽的边调整面板大小</summary>
        private void ApplyResize(int dx, int dy)
        {
            if (string.IsNullOrEmpty(_resizeEdge)) return;

            string e = _resizeEdge;
            int minW = (int)Math.Round(280 * Dpi() / 96.0);
            int minH = (int)Math.Round(340 * Dpi() / 96.0);

            int left = _resizeOrigin.Left, top = _resizeOrigin.Top;
            int right = _resizeOrigin.Right, bottom = _resizeOrigin.Bottom;

            if (e.IndexOf('w') >= 0) left = _resizeOrigin.Left + dx;
            if (e.IndexOf('e') >= 0) right = _resizeOrigin.Right + dx;
            if (e.IndexOf('n') >= 0) top = _resizeOrigin.Top + dy;
            if (e.IndexOf('s') >= 0) bottom = _resizeOrigin.Bottom + dy;

            if (right - left < minW)
            {
                if (e.IndexOf('w') >= 0) left = right - minW;
                else right = left + minW;
            }
            if (bottom - top < minH)
            {
                if (e.IndexOf('n') >= 0) top = bottom - minH;
                else bottom = top + minH;
            }

            SetBounds(left, top, right - left, bottom - top);
        }

        public void SyncTheme(bool dark)
        {
            BackColor = dark ? Color.FromArgb(18, 21, 26) : Color.FromArgb(251, 251, 253);
            try { if (_web != null) _web.DefaultBackgroundColor = BackColor; }
            catch { }
            ApplyWindowChrome();
        }

        // ------------------------------------------------------------
        // 调试 / 截图
        // ------------------------------------------------------------
        public async System.Threading.Tasks.Task CaptureAsync(string path)
        {
            try
            {
                if (!_ready) return;
                using (var fs = new System.IO.FileStream(
                    path, System.IO.FileMode.Create, System.IO.FileAccess.Write))
                {
                    await _web.CoreWebView2.CapturePreviewAsync(
                        CoreWebView2CapturePreviewImageFormat.Png, fs);
                }
            }
            catch (Exception ex)
            {
                try { System.IO.File.WriteAllText(path + ".error.txt", ex.ToString()); }
                catch { }
            }
        }

        public async System.Threading.Tasks.Task RunScriptAsync(string js)
        {
            try
            {
                if (_ready && _web.CoreWebView2 != null)
                    await _web.CoreWebView2.ExecuteScriptAsync(js);
            }
            catch { }
        }
    }
}
