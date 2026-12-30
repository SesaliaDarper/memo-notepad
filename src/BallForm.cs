using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Windows.Forms;

namespace Memo
{
    /// <summary>
    /// 悬浮球：一个只有 58px 的圆形小窗，点击展开快捷面板，可以拖到屏幕任意位置。
    /// 用分层窗口 (WS_EX_LAYERED + UpdateLayeredWindow) 绘制，
    /// 这样圆边是抗锯齿的，也能做出柔和投影——普通的 Region 裁剪做不到。
    /// </summary>
    public class BallForm : Form
    {
        private const int BALL_CSS   = 58;   // 球的直径
        private const int SHADOW_CSS = 10;   // 四周留给阴影的空白

        /// <summary>点击（未拖动）时触发</summary>
        public event Action Clicked;
        /// <summary>拖动结束后触发，参数为新位置</summary>
        public event Action<Point> Moved;

        private Bitmap _bmp;
        private int _size;          // 含阴影的总边长（设备像素）
        private int _pad;           // 阴影边距（设备像素）
        private int _ball;          // 球的直径（设备像素）
        private bool _hover;

        // 出现 / 消失动画
        private double _scale = 1.0;
        private double _alpha = 1.0;
        private Timer _anim;

        // 角色头像（嵌入资源，GDI+ 读不了 WebP 所以单独出 PNG）
        private Image _headWhale;
        private Image _headGemini;
        private string _skin = "whale";     // "whale" | "gemini" | "simple"

        public void SetSkin(string skin)
        {
            string next = (skin == "gemini" || skin == "simple" || skin == "whale") ? skin : "whale";
            if (_skin == next) return;
            _skin = next;
            if (IsHandleCreated) Render();
        }

        private bool _pressing;
        private bool _dragged;
        private Point _pressCursor;
        private Point _pressForm;

        public BallForm()
        {
            // 尺寸全部由 Sc() 手动按 DPI 计算，关掉 WinForms 的字体自动缩放
            AutoScaleMode = AutoScaleMode.None;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            Text = "备忘录";
            Cursor = Cursors.Hand;
            SetStyle(ControlStyles.Opaque, true);
            SetStyle(ControlStyles.UserPaint, true);
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= Native.WS_EX_LAYERED;   // 分层窗口
                return cp;
            }
        }

        private int Dpi() { return DeviceDpi > 0 ? DeviceDpi : 96; }
        private int Sc(int css) { return (int)Math.Round(css * Dpi() / 96.0); }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            _pad = Sc(SHADOW_CSS);
            _ball = Sc(BALL_CSS);
            _size = _ball + _pad * 2;
            ClientSize = new Size(_size, _size);
            Render();
        }

        // ------------------------------------------------------------
        // 绘制
        // ------------------------------------------------------------
        public void Render()
        {
            if (!IsHandleCreated || _size <= 0) return;

            if (_bmp == null || _bmp.Width != _size)
            {
                if (_bmp != null) _bmp.Dispose();
                _bmp = new Bitmap(_size, _size, PixelFormat.Format32bppArgb);
            }

            using (Graphics g = Graphics.FromImage(_bmp))
            {
                g.Clear(Color.Transparent);
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;

                // 缩放后仍然居中
                int p = _pad;
                int d = Math.Max(4, (int)Math.Round(_ball * _scale));
                int off = (_ball - d) / 2;
                p += off;
                Rectangle ballRect = new Rectangle(p, p, d, d);

                // 1) 柔和投影：一圈逐渐透明的黑
                for (int i = 7; i >= 1; i--)
                {
                    int alpha = A(Math.Max(2, 13 - i));
                    using (SolidBrush sb = new SolidBrush(Color.FromArgb(alpha, 8, 12, 36)))
                    {
                        g.FillEllipse(sb, p - i, p - i + 2, d + i * 2, d + i * 2);
                    }
                }

                // 2) 球体渐变：按当前主题切换配色
                Color c1, c2;
                if (_skin == "whale")
                {
                    c1 = _hover ? Color.FromArgb(92, 128, 214) : Color.FromArgb(63, 111, 201);
                    c2 = _hover ? Color.FromArgb(132, 168, 240) : Color.FromArgb(94, 136, 220);
                }
                else if (_skin == "gemini")
                {
                    c1 = _hover ? Color.FromArgb(104, 168, 255) : Color.FromArgb(92, 116, 255);
                    c2 = _hover ? Color.FromArgb(224, 126, 255) : Color.FromArgb(196, 108, 246);
                }
                else
                {
                    c1 = _hover ? Color.FromArgb(112, 128, 255) : Color.FromArgb(91, 108, 255);
                    c2 = _hover ? Color.FromArgb(158, 116, 250) : Color.FromArgb(139, 92, 246);
                }
                using (LinearGradientBrush lg =
                    new LinearGradientBrush(ballRect, c1, c2, 45f))
                {
                    g.FillEllipse(lg, ballRect);
                }

                // 3) 顶部高光，让球有体积感
                using (GraphicsPath clip = new GraphicsPath())
                {
                    clip.AddEllipse(ballRect);
                    Region old = g.Clip;
                    g.SetClip(clip);
                    Rectangle hlRect = new Rectangle(p, p, d, (int)(d * 0.62f));
                    using (LinearGradientBrush hl = new LinearGradientBrush(
                        hlRect, Color.FromArgb(A(78), 255, 255, 255),
                        Color.FromArgb(0, 255, 255, 255), LinearGradientMode.Vertical))
                    {
                        g.FillRectangle(hl, hlRect);
                    }
                    g.Clip = old;
                }

                // 4) 内描边，边缘更利落
                using (Pen pen = new Pen(Color.FromArgb(A(56), 255, 255, 255), Math.Max(1f, d * 0.024f)))
                {
                    g.DrawEllipse(pen, p + 0.5f, p + 0.5f, d - 1f, d - 1f);
                }

                // 5) 球体中心内容：角色主题画头像，简约主题画极简笔记线条
                Image avatar = null;
                if (_skin == "whale")
                {
                    if (_headWhale == null) _headWhale = LoadEmbeddedImage("ball.head.png");
                    avatar = _headWhale;
                }
                else if (_skin == "gemini")
                {
                    if (_headGemini == null) _headGemini = LoadEmbeddedImage("ball.gemini.png");
                    avatar = _headGemini;
                }

                if (avatar != null)
                {
                    float inset = Math.Max(1.5f, d * 0.048f);
                    g.DrawImage(avatar, new RectangleF(
                        p + inset, p + inset, d - inset * 2, d - inset * 2));
                }
                else
                {
                    // 简约主题：三条利落的居中白线，呼应主窗口应用图标
                    float cx = p + d / 2f, cy = p + d / 2f;
                    float lw = d * 0.38f;
                    float gap = d * 0.125f;
                    float stroke = Math.Max(2f, d * 0.062f);
                    using (Pen lp = new Pen(Color.FromArgb(A(245), 255, 255, 255), stroke))
                    {
                        lp.StartCap = LineCap.Round;
                        lp.EndCap = LineCap.Round;
                        g.DrawLine(lp, cx - lw / 2f, cy - gap, cx + lw / 2f, cy - gap);
                        g.DrawLine(lp, cx - lw / 2f, cy,       cx + lw / 2f, cy);
                        g.DrawLine(lp, cx - lw / 2f, cy + gap, cx + lw * 0.12f, cy + gap);
                    }
                }
            }

            ApplyLayered();
        }

        private static Image LoadEmbeddedImage(string resourceName)
        {
            try
            {
                System.Reflection.Assembly asm = System.Reflection.Assembly.GetExecutingAssembly();
                using (System.IO.Stream s = asm.GetManifestResourceStream(resourceName))
                {
                    if (s != null) return Image.FromStream(s);
                }
            }
            catch { }
            return null;
        }

        /// <summary>把绘制用的 alpha 乘上整体透明度</summary>
        private int A(int alpha)
        {
            int v = (int)Math.Round(alpha * _alpha);
            return v < 0 ? 0 : (v > 255 ? 255 : v);
        }

        // ------------------------------------------------------------
        // 出现 / 消失动画
        // ------------------------------------------------------------
        private void Animate(double toScale, double toAlpha, int ms, Action done)
        {
            if (_anim != null)
            {
                _anim.Stop();
                _anim.Dispose();
                _anim = null;
            }

            double s0 = _scale, a0 = _alpha;
            Stopwatch sw = Stopwatch.StartNew();
            Timer t = new Timer();
            t.Interval = 15;

            t.Tick += delegate
            {
                double p = Math.Min(1.0, sw.Elapsed.TotalMilliseconds / Math.Max(1, ms));
                double k = 1 - Math.Pow(1 - p, 3);          // ease-out cubic
                _scale = s0 + (toScale - s0) * k;
                _alpha = a0 + (toAlpha - a0) * k;
                Render();

                if (p >= 1)
                {
                    t.Stop();
                    t.Dispose();
                    if (_anim == t) _anim = null;
                    if (done != null) done();
                }
            };

            _anim = t;
            t.Start();
        }

        /// <summary>从小放大出现</summary>
        public void PlayAppear(int ms)
        {
            _scale = 0.45;
            _alpha = 0;
            Render();
            Animate(1.0, 1.0, ms, null);
        }

        /// <summary>缩小消失，结束后回调</summary>
        public void PlayVanish(int ms, Action done)
        {
            Animate(0.45, 0.0, ms, delegate
            {
                _scale = 1.0;
                _alpha = 1.0;
                if (done != null) done();
            });
        }

        private void ApplyLayered()
        {
            if (!IsHandleCreated || _bmp == null) return;

            IntPtr screenDc = Native.GetDC(IntPtr.Zero);
            IntPtr memDc = Native.CreateCompatibleDC(screenDc);
            IntPtr hBitmap = IntPtr.Zero;
            IntPtr oldBitmap = IntPtr.Zero;

            try
            {
                hBitmap = _bmp.GetHbitmap(Color.FromArgb(0));
                oldBitmap = Native.SelectObject(memDc, hBitmap);

                Native.SIZE size = new Native.SIZE();
                size.cx = _bmp.Width;
                size.cy = _bmp.Height;

                Native.POINT src = new Native.POINT();
                src.x = 0;
                src.y = 0;

                Native.POINT dst = new Native.POINT();
                dst.x = Left;
                dst.y = Top;

                Native.BLENDFUNCTION blend = new Native.BLENDFUNCTION();
                blend.BlendOp = Native.AC_SRC_OVER;
                blend.BlendFlags = 0;
                blend.SourceConstantAlpha = 255;
                blend.AlphaFormat = Native.AC_SRC_ALPHA;

                bool ok = Native.UpdateLayeredWindow(Handle, screenDc, ref dst, ref size,
                    memDc, ref src, 0, ref blend, Native.ULW_ALPHA);

                if (!ok)
                {
                    MainForm.AppendLog("[ball] UpdateLayeredWindow 失败 err=" +
                        System.Runtime.InteropServices.Marshal.GetLastWin32Error() +
                        " size=" + _size + " loc=" + Left + "," + Top);
                }
            }
            catch { }
            finally
            {
                if (oldBitmap != IntPtr.Zero) Native.SelectObject(memDc, oldBitmap);
                if (hBitmap != IntPtr.Zero) Native.DeleteObject(hBitmap);
                Native.DeleteDC(memDc);
                Native.ReleaseDC(IntPtr.Zero, screenDc);
            }
        }

        protected override void OnPaintBackground(PaintEventArgs e)
        {
            // 内容由 UpdateLayeredWindow 提供，这里不做任何绘制
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            // 同上
        }

        // ------------------------------------------------------------
        // 交互：拖动 / 点击
        // ------------------------------------------------------------
        protected override void OnMouseEnter(EventArgs e)
        {
            base.OnMouseEnter(e);
            if (_anim != null) return;
            _hover = true;
            Render();
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            if (_anim != null) return;
            _hover = false;
            Render();
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button != MouseButtons.Left) return;
            _pressing = true;
            _dragged = false;
            _pressCursor = Cursor.Position;
            _pressForm = Location;
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            if (!_pressing) return;

            Point cur = Cursor.Position;
            int dx = cur.X - _pressCursor.X;
            int dy = cur.Y - _pressCursor.Y;

            if (!_dragged && (Math.Abs(dx) > 3 || Math.Abs(dy) > 3)) _dragged = true;
            if (_dragged)
            {
                Location = new Point(_pressForm.X + dx, _pressForm.Y + dy);
            }
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            if (!_pressing) return;
            _pressing = false;

            if (_dragged)
            {
                if (Moved != null) Moved(Location);
            }
            else
            {
                if (Clicked != null) Clicked();
            }
        }

        /// <summary>按指定位置显示这个球</summary>
        public void ShowAt(Point location)
        {
            if (!IsHandleCreated) { Show(); }
            // Render() 之后 UpdateLayeredWindow 会按位图尺寸设定窗口大小，
            // 这里显式再确认一次，避免被 WinForms 的自动缩放改掉
            ClientSize = new Size(_size, _size);
            Location = location;
            Render();
            if (!Visible) Show();
            BringToFront();
        }

        /// <summary>把球本身的图像存成 PNG（调试 / 文档用）</summary>
        public void SavePng(string path)
        {
            try
            {
                Render();
                if (_bmp != null) _bmp.Save(path, ImageFormat.Png);
            }
            catch { }
        }
    }
}
