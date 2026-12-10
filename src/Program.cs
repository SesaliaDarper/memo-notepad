using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Runtime.CompilerServices;
using System.Threading;
using System.Windows.Forms;

namespace Memo
{
    internal static class Program
    {
        /// <summary>用于唤醒已有实例的广播消息</summary>
        internal static readonly int ActivateMessage =
            Native.RegisterWindowMessage("MemoApp.Activate.Instance");

        [STAThread]
        private static void Main()
        {
            // 必须先引导：单文件模式下 WebView2 的程序集要先释放到磁盘
            Bootstrap.Init();
            RunApp();
        }

        /// <summary>
        /// 单实例锁的名字。
        /// 带 --data 指定了另一套数据目录时算「另一个实例」——两套数据本来就互不相干，
        /// 而且这样截图 / 调试时不会把正在用的那个程序顶掉。
        /// </summary>
        private static string InstanceMutexName()
        {
            string[] args = Environment.GetCommandLineArgs();
            string data = null;
            for (int i = 0; i < args.Length - 1; i++)
            {
                if (string.Equals(args[i], "--data", StringComparison.OrdinalIgnoreCase))
                {
                    data = args[i + 1];
                    break;
                }
            }
            if (string.IsNullOrEmpty(data)) return "MemoApp.SingleInstance.Mutex";

            try
            {
                using (MD5 md5 = MD5.Create())
                {
                    byte[] hash = md5.ComputeHash(Encoding.UTF8.GetBytes(
                        Path.GetFullPath(data).ToLowerInvariant()));
                    StringBuilder sb = new StringBuilder();
                    for (int i = 0; i < 6; i++) sb.Append(hash[i].ToString("x2"));
                    return "MemoApp.SingleInstance." + sb;
                }
            }
            catch
            {
                return "MemoApp.SingleInstance.Mutex";
            }
        }

        /// <summary>
        /// 真正的主逻辑。
        /// 标成 NoInlining 是为了让它晚一点被 JIT —— 一旦编译这个方法就会去加载
        /// WebView2 的程序集，那时 Bootstrap.Init() 必须已经注册好 AssemblyResolve。
        /// </summary>
        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void RunApp()
        {
            bool createdNew;
            using (var mutex = new Mutex(true, InstanceMutexName(), out createdNew))
            {
                if (!createdNew)
                {
                    // 已有实例在运行：广播消息让它前置，然后退出
                    if (ActivateMessage != 0)
                    {
                        Native.PostMessage(Native.HWND_BROADCAST, ActivateMessage, IntPtr.Zero, IntPtr.Zero);
                    }
                    return;
                }

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);

                AppDomain.CurrentDomain.UnhandledException += delegate(object s, UnhandledExceptionEventArgs e)
                {
                    try
                    {
                        string msg = e.ExceptionObject == null ? "未知错误" : e.ExceptionObject.ToString();
                        MessageBox.Show(msg, "备忘录 · 发生错误", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    }
                    catch { }
                };

                Application.ThreadException += delegate(object s, ThreadExceptionEventArgs e)
                {
                    try { MessageBox.Show(e.Exception.ToString(), "备忘录 · 发生错误", MessageBoxButtons.OK, MessageBoxIcon.Error); }
                    catch { }
                };

                try
                {
                    Application.Run(new MainForm(Environment.GetCommandLineArgs()));
                }
                finally
                {
                    mutex.ReleaseMutex();
                }
            }
        }
    }
}
