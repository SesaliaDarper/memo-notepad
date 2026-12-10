using System;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;

namespace Memo
{
    /// <summary>
    /// 单文件模式的引导器。
    ///
    /// WebView2 的两个托管 DLL 和原生 WebView2Loader.dll 都被嵌进了 exe，
    /// 启动时释放到 %LOCALAPPDATA%\Memo\bin，然后：
    ///   - 托管程序集：靠 AppDomain.AssemblyResolve 按需从那个目录加载
    ///   - 原生 DLL  ：靠 SetDllDirectory 把目录加进搜索路径
    ///
    /// 关键点是 Init() 必须在任何 WebView2 类型被 JIT 引用之前跑完，
    /// 所以 Program.Main 只做引导，真正干活的方法单独拆开并标 NoInlining。
    /// 这里刻意不引用任何 WinForms 类型，避免提前触发程序集加载。
    /// </summary>
    internal static class Bootstrap
    {
        private const string CoreDll     = "Microsoft.Web.WebView2.Core.dll";
        private const string WinFormsDll = "Microsoft.Web.WebView2.WinForms.dll";
        private const string LoaderDll   = "WebView2Loader.dll";

        private static string _binDir;

        [MethodImpl(MethodImplOptions.NoInlining)]
        internal static void Init()
        {
            try
            {
                string exePath = Assembly.GetEntryAssembly().Location;
                string exeDir = Path.GetDirectoryName(exePath);

                // exe 旁边就有 DLL（多文件版），交给默认探测，不用自己释放
                if (exeDir != null && File.Exists(Path.Combine(exeDir, CoreDll)))
                {
                    _binDir = exeDir;
                    AppDomain.CurrentDomain.AssemblyResolve += OnResolve;
                    return;
                }

                _binDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "Memo", "bin");
                Directory.CreateDirectory(_binDir);

                Extract("Embedded.WebView2.Core.dll",     Path.Combine(_binDir, CoreDll));
                Extract("Embedded.WebView2.WinForms.dll", Path.Combine(_binDir, WinFormsDll));
                Extract("Embedded.WebView2Loader.dll",    Path.Combine(_binDir, LoaderDll));

                // 让 Core.dll 内部的 P/Invoke 能找到 WebView2Loader.dll
                try { Native.SetDllDirectory(_binDir); } catch { }

                AppDomain.CurrentDomain.AssemblyResolve += OnResolve;
            }
            catch
            {
                // 释放失败也别拦着启动，后面会给出更明确的错误提示
            }
        }

        /// <summary>把嵌入资源写到磁盘；大小一致就跳过，避免每次启动都写盘</summary>
        private static void Extract(string resourceName, string targetPath)
        {
            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream src = asm.GetManifestResourceStream(resourceName))
            {
                if (src == null) return;

                try
                {
                    FileInfo fi = new FileInfo(targetPath);
                    if (fi.Exists && fi.Length == src.Length) return;
                }
                catch { }

                string tmp = targetPath + ".tmp";
                using (FileStream fs = new FileStream(tmp, FileMode.Create, FileAccess.Write))
                {
                    src.CopyTo(fs);
                }

                try
                {
                    if (File.Exists(targetPath)) File.Delete(targetPath);
                    File.Move(tmp, targetPath);
                }
                catch
                {
                    try { File.Delete(tmp); } catch { }
                }
            }
        }

        private static Assembly OnResolve(object sender, ResolveEventArgs args)
        {
            try
            {
                string name = new AssemblyName(args.Name).Name;
                if (name != "Microsoft.Web.WebView2.Core" &&
                    name != "Microsoft.Web.WebView2.WinForms")
                {
                    return null;
                }

                string path = Path.Combine(_binDir, name + ".dll");
                if (File.Exists(path)) return Assembly.LoadFrom(path);
            }
            catch { }
            return null;
        }
    }
}
