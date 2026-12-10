"""把生图模型产出的角色素材处理成界面可直接用的资源

一张图只服务一个位置，避免同一张立绘到处贴。
"""
from PIL import Image, ImageDraw
import os

D = r"D:\SAVE\AI-Work\Dsh-Work\dsh-images"
ROOT = r"D:\SAVE\AI-Work\备忘录"
IMG_DIR = os.path.join(ROOT, "www", "img")
ASSETS = os.path.join(ROOT, "assets")
os.makedirs(IMG_DIR, exist_ok=True)
os.makedirs(ASSETS, exist_ok=True)


def drop_white(img, thresh=30):
    """从四角泛洪，把外部白色背景变透明（角色身上的白色被轮廓包住，不会被误伤）"""
    img = img.convert("RGBA")
    w, h = img.size
    for corner in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]:
        try:
            ImageDraw.floodfill(img, corner, (255, 255, 255, 0), thresh=thresh)
        except TypeError:
            ImageDraw.floodfill(img, corner, (255, 255, 255, 0), thresh)
    return img


def trim(img):
    bbox = img.split()[3].getbbox()
    return img.crop(bbox) if bbox else img


def prep(name, height, quality=88):
    """抠图 → 裁剪 → 缩放到指定高度 → 存 WebP"""
    src = os.path.join(D, name + ".png")
    img = trim(drop_white(Image.open(src)))
    scale = height / img.height
    img = img.resize((max(1, int(img.width * scale)), height), Image.LANCZOS)
    out = os.path.join(IMG_DIR, name.split("-", 1)[1] + ".webp")
    img.save(out, quality=quality, method=6)
    print("%-22s %-12s %6.1f KB" % (
        os.path.basename(out), "%dx%d" % img.size, os.path.getsize(out) / 1024))
    return img


def circle(img, size):
    """裁成正方形后套圆形蒙版"""
    w, h = img.size
    side = min(w, h)
    left = (w - side) // 2
    top = max(0, int(h * 0.02)) if h > side else 0
    if top + side > h:
        top = h - side
    sq = img.crop((left, top, left + side, top + side)).resize((size, size), Image.LANCZOS)
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, size - 1, size - 1), fill=255)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(sq, (0, 0), mask)
    return out


print("--- 界面素材 ---")
bust = prep("whale-bust", 420)     # 概览页半身像
sit  = prep("whale-sit", 300)      # 空状态坐姿
smile = prep("whale-smile", 220)   # 悬浮球头像
head = prep("whale-chibi-full", 240)  # 侧栏陪伴条头像
peek = prep("whale-peek", 260)     # 悬浮面板详情页右下角的「探头」小像

print()
print("--- 悬浮球用的圆形头像（GDI+ 读不了 WebP）---")
ball = circle(smile, 128)
ball_path = os.path.join(ASSETS, "ball-head.png")
ball.save(ball_path, optimize=True)
print("%-22s %-12s %6.1f KB" % ("ball-head.png", "128x128", os.path.getsize(ball_path) / 1024))

print()
print("--- 侧栏头像也是圆形，直接给 CSS 用 ---")
h2 = circle(head, 128)
h2_path = os.path.join(IMG_DIR, "avatar.webp")
h2.save(h2_path, quality=90, method=6)
print("%-22s %-12s %6.1f KB" % ("avatar.webp", "128x128", os.path.getsize(h2_path) / 1024))

print()
print("--- 应用图标 ---")
icon = Image.open(os.path.join(D, "whale-app-icon.png")).convert("RGBA").resize((1024, 1024), Image.LANCZOS)
ico_path = os.path.join(ASSETS, "app.ico")
icon.save(ico_path, format="ICO", sizes=[(s, s) for s in [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]])
print("%-22s %-12s %6.1f KB" % ("app.ico", "multi", os.path.getsize(ico_path) / 1024))
icon.resize((128, 128), Image.LANCZOS).save(
    os.path.join(IMG_DIR, "logo.webp"), quality=90, method=6)
print("%-22s %-12s %6.1f KB" % (
    "logo.webp", "128x128", os.path.getsize(os.path.join(IMG_DIR, "logo.webp")) / 1024))
icon.resize((256, 256), Image.LANCZOS).save(
    os.path.join(ASSETS, "logo-256.png"), optimize=True)
icon.resize((64, 64), Image.LANCZOS).save(
    os.path.join(ASSETS, "logo-64.png"), optimize=True)

# 清掉上一版遗留的素材
for old in ["mascot.webp", "mascot-head.webp", "app-icon.webp"]:
    p = os.path.join(IMG_DIR, old)
    if os.path.exists(p):
        os.remove(p)
        print("removed", old)
