<#
    备忘录 · 构建脚本
    -----------------
    用 Windows 自带的 .NET Framework 编译器 (csc.exe) 编译原生宿主程序，
    无需安装 .NET SDK / Visual Studio / Rust 等任何工具链。

    用法：
        pwsh -File build.ps1            # 单文件版（只产出一个 exe，推荐）
        pwsh -File build.ps1 -Multi     # 多文件版（WebView2 组件放在 exe 旁边）
        pwsh -File build.ps1 -Dev       # 开发版（额外输出 www 目录，改前端免重编译）
        pwsh -File build.ps1 -Run       # 构建完成后立即运行
#>
[CmdletBinding()]
param(
    [switch]$Multi,
    [switch]$Dev,
    [switch]$Run,
    [switch]$Clean
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
Set-Location $root

Write-Host ""
Write-Host "  备忘录 · 构建" -ForegroundColor Cyan
Write-Host "  ------------------------------" -ForegroundColor DarkGray

# ---------- 1. 定位编译器 ----------
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) {
    $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
if (-not (Test-Path $csc)) {
    throw "找不到 C# 编译器（csc.exe）。请确认已安装 .NET Framework 4.x。"
}
Write-Host "  编译器  $csc" -ForegroundColor DarkGray

# ---------- 2. 准备输出目录 ----------
$dist = Join-Path $root 'dist'
if ($Clean -and (Test-Path $dist)) { Remove-Item $dist -Recurse -Force }
New-Item -ItemType Directory -Force -Path $dist | Out-Null

# ---------- 3. 收集源文件 ----------
$sources = Get-ChildItem (Join-Path $root 'src') -Filter *.cs -File | ForEach-Object { $_.FullName }
if ($sources.Count -eq 0) { throw "src 目录下没有找到 .cs 源文件" }

$libDir   = Join-Path $root 'lib'
$wwwDir   = Join-Path $root 'www'
$assetDir = Join-Path $root 'assets'
$exePath  = Join-Path $dist 'Memo.exe'

# ---------- 4. 组装编译参数 ----------
$cscArgs = @(
    '/nologo'
    '/target:winexe'
    '/platform:x64'
    '/optimize+'
    '/debug-'
    "/out:$exePath"
    "/win32manifest:$root\src\app.manifest"
    '/reference:System.dll'
    '/reference:System.Core.dll'
    '/reference:System.Drawing.dll'
    '/reference:System.Windows.Forms.dll'
    '/reference:System.Web.Extensions.dll'
    "/reference:$libDir\Microsoft.Web.WebView2.Core.dll"
    "/reference:$libDir\Microsoft.Web.WebView2.WinForms.dll"
    # 前端资源内嵌
    "/resource:$wwwDir\index.html,www.index.html"
    "/resource:$wwwDir\styles.css,www.styles.css"
    "/resource:$wwwDir\app.js,www.app.js"
    "/resource:$wwwDir\shared.js,www.shared.js"
    "/resource:$wwwDir\float.html,www.float.html"
    "/resource:$wwwDir\float.css,www.float.css"
    "/resource:$wwwDir\float.js,www.float.js"
    # 角色素材（一个位置一张，不复用）
    "/resource:$wwwDir\img\bust.webp,www.img.bust.webp"
    "/resource:$wwwDir\img\lie.webp,www.img.lie.webp"
    "/resource:$wwwDir\img\sit.webp,www.img.sit.webp"
    "/resource:$wwwDir\img\smile.webp,www.img.smile.webp"
    "/resource:$wwwDir\img\avatar.webp,www.img.avatar.webp"
    "/resource:$wwwDir\img\peek.webp,www.img.peek.webp"
    "/resource:$wwwDir\img\logo.webp,www.img.logo.webp"
    # Gemini 主题角色素材（一位置一图，不复用）
    "/resource:$wwwDir\img\gemini-bust.webp,www.img.gemini-bust.webp"
    "/resource:$wwwDir\img\gemini-lie.webp,www.img.gemini-lie.webp"
    "/resource:$wwwDir\img\gemini-sit.webp,www.img.gemini-sit.webp"
    "/resource:$wwwDir\img\gemini-smile.webp,www.img.gemini-smile.webp"
    "/resource:$wwwDir\img\gemini-avatar.webp,www.img.gemini-avatar.webp"
    "/resource:$wwwDir\img\gemini-peek.webp,www.img.gemini-peek.webp"
    "/resource:$wwwDir\img\gemini-logo.webp,www.img.gemini-logo.webp"
    # 悬浮球用的圆形头像（GDI+ 读不了 WebP）
    "/resource:$assetDir\ball-head.png,ball.head.png"
    "/resource:$assetDir\ball-gemini.png,ball.gemini.png"
)

if (-not $Multi) {
    # 单文件版：把 WebView2 的组件也嵌进 exe，运行时由 Bootstrap 释放到
    # %LOCALAPPDATA%\Memo\bin，这样 exe 可以单独复制到任何地方运行
    $cscArgs += "/resource:$libDir\Microsoft.Web.WebView2.Core.dll,Embedded.WebView2.Core.dll"
    $cscArgs += "/resource:$libDir\Microsoft.Web.WebView2.WinForms.dll,Embedded.WebView2.WinForms.dll"
    $cscArgs += "/resource:$libDir\WebView2Loader.dll,Embedded.WebView2Loader.dll"
    $cscArgs += '/define:SINGLE_FILE'
}

if (Test-Path (Join-Path $assetDir 'app.ico')) {
    $cscArgs += "/win32icon:$assetDir\app.ico"
}

$cscArgs += $sources

# ---------- 5. 编译 ----------
Write-Host "  编译中  $($sources.Count) 个源文件 ..." -ForegroundColor DarkGray
& $csc @cscArgs
if ($LASTEXITCODE -ne 0) { throw "编译失败，退出码 $LASTEXITCODE" }

# ---------- 6. 多文件版才拷贝 WebView2 运行时组件 ----------
if ($Multi) {
    Copy-Item (Join-Path $libDir 'Microsoft.Web.WebView2.Core.dll')     $dist -Force
    Copy-Item (Join-Path $libDir 'Microsoft.Web.WebView2.WinForms.dll') $dist -Force
    Copy-Item (Join-Path $libDir 'WebView2Loader.dll')                  $dist -Force
} else {
    # 清掉上一次多文件版可能留下的 DLL，确保测的是真正的单文件
    foreach ($dll in @('Microsoft.Web.WebView2.Core.dll',
                       'Microsoft.Web.WebView2.WinForms.dll',
                       'WebView2Loader.dll')) {
        $p = Join-Path $dist $dll
        if (Test-Path $p) { Remove-Item $p -Force }
    }
}

# ---------- 7. 开发模式：输出可编辑的前端目录 ----------
if ($Dev) {
    $devWww = Join-Path $dist 'www'
    New-Item -ItemType Directory -Force -Path $devWww | Out-Null
    Copy-Item (Join-Path $wwwDir '*') $devWww -Recurse -Force
}

# ---------- 8. 产出中文名的启动程序 ----------
$finalExe = Join-Path $dist '备忘录.exe'
$stale = Join-Path $dist '备忘录.previous.exe'
if (Test-Path $stale) {
    try { Remove-Item $stale -Force -ErrorAction Stop } catch { }
}
try {
    Copy-Item $exePath $finalExe -Force -ErrorAction Stop
    Remove-Item $exePath -Force
} catch {
    # 程序正在运行导致 exe 被锁：先改名让位，再放上新版（下次重启生效）
    if (Test-Path $finalExe) {
        if (Test-Path $stale) { Remove-Item $stale -Force -ErrorAction SilentlyContinue }
        Rename-Item $finalExe '备忘录.previous.exe' -Force
    }
    Move-Item $exePath $finalExe -Force
    Write-Host "  提示    旧版正在运行，已改名让位；重启备忘录即可使用新版" -ForegroundColor Yellow
}

# ---------- 9. 汇总 ----------
$total = (Get-ChildItem $dist -Recurse -File | Measure-Object -Property Length -Sum).Sum
$fileCount = (Get-ChildItem $dist -Recurse -File | Measure-Object).Count
Write-Host ""
Write-Host "  构建完成 ✓" -ForegroundColor Green
Write-Host "  输出目录  $dist"
Write-Host "  启动程序  备忘录.exe  ($([math]::Round((Get-Item $finalExe).Length / 1KB, 1)) KB)"
if ($Multi) {
    Write-Host "  打包方式  多文件（共 $fileCount 个文件）" -ForegroundColor DarkGray
} else {
    Write-Host "  打包方式  单文件（exe 可以单独复制到任何地方运行）" -ForegroundColor DarkGray
}
Write-Host "  总体积    $([math]::Round($total / 1KB, 1)) KB"
Write-Host ""

if ($Run) {
    Start-Process -FilePath $finalExe
}
