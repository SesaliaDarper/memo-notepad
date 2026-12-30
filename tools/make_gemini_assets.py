"""制作 Gemini 主题的 7 套专属差异化角色素材（透明底 WebP + 悬浮球 PNG）
每个位置各用不同姿势/画面，避免素材单调复用：
  - gemini-logo.webp   : 专属四芒星+猫耳星夜徽章（标题栏/悬浮窗顶栏/关于页）
  - gemini-avatar.webp : Gemini.jpg 经典比脸圆形头像（侧栏陪伴条/概览页）
  - gemini-bust.webp   : Nano Banana 新绘·拈星半身像（设置页横幅）
  - gemini-peek.webp   : Nano Banana 新绘·捧脸探头 :3（悬浮面板详情页右下角）
  - gemini-smile.webp  : Gemini4.png 灿烂笑脸圆形徽章（欢迎页光环/帮助弹窗）
  - ball-gemini.png    : Gemini4.png 灿烂笑脸悬浮球 PNG（GDI+ 专用）
  - gemini-lie.webp    : Gemini.jpg 全身透明立绘（编辑区右下角）
  - gemini-sit.webp    : Gemini4.png 指星全身透明立绘（侧栏/悬浮窗空态）
"""
from PIL import Image, ImageDraw, ImageFilter
from collections import deque
import math
import os

ROOT = r"D:\SAVE\AI-Work\备忘录"
RAW_DIR = os.path.join(ROOT, "tools", "gemini-raw")
IMG_DIR = os.path.join(ROOT, "www", "img")
ASSETS = os.path.join(ROOT, "assets")
SRC_MAIN = r"C:\Users\23238\Pictures\0杂项\Gemini.jpg"
SRC_ALT = r"C:\Users\23238\Pictures\0杂项\Gemini4.png"
SRC_BUST = os.path.join(RAW_DIR, "gemini-bust.jpg")
SRC_PEEK = os.path.join(RAW_DIR, "gemini-peek.jpg")
SRC_LIE = os.path.join(RAW_DIR, "gemini-lie.jpg")
SRC_SIT = os.path.join(RAW_DIR, "gemini-sit.jpg")

os.makedirs(IMG_DIR, exist_ok=True)
os.makedirs(ASSETS, exist_ok=True)


def remove_white_bg(img, tol=36):
    """从四条边做 BFS 泛洪去白底，并柔化 1px 浅色边缘避免深色模式白边"""
    rgba = img.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()
    visited = bytearray(w * h)
    q = deque()

    def is_bg(r, g, b):
        return r >= 255 - tol and g >= 255 - tol and b >= 255 - tol

    for x in range(w):
        for y in (0, h - 1):
            r, g, b, a = px[x, y]
            if is_bg(r, g, b):
                visited[y * w + x] = 1
                q.append((x, y))
    for y in range(h):
        for x in (0, w - 1):
            idx = y * w + x
            if not visited[idx]:
                r, g, b, a = px[x, y]
                if is_bg(r, g, b):
                    visited[idx] = 1
                    q.append((x, y))

    while q:
        cx, cy = q.popleft()
        px[cx, cy] = (255, 255, 255, 0)
        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                idx = ny * w + nx
                if not visited[idx]:
                    r, g, b, a = px[nx, ny]
                    if is_bg(r, g, b):
                        visited[idx] = 1
                        q.append((nx, ny))

    for y in range(1, h - 1):
        for x in range(1, w - 1):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            if (px[x - 1, y][3] == 0 or px[x + 1, y][3] == 0 or
                    px[x, y - 1][3] == 0 or px[x, y + 1][3] == 0):
                lum = (r + g + b) / 3.0
                if lum > 200:
                    new_a = max(0, int((255 - lum) / 55.0 * 255))
                    px[x, y] = (r, g, b, new_a)

    return rgba


def trim(img):
    bbox = img.split()[3].getbbox()
    return img.crop(bbox) if bbox else img


def scale_h(img, height):
    s = height / img.height
    return img.resize((max(1, int(img.width * s)), height), Image.LANCZOS)


def make_circle_avatar(src_rgba, crop_box, size, grad_top=(86, 116, 255), grad_bot=(196, 108, 246)):
    """将裁切后的透明头像叠在星夜幻彩底上，4x 超采样圆形抗锯齿蒙版"""
    hi = size * 4
    bg = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(bg)
    for y in range(size):
        t = y / max(1, size - 1)
        r = int(grad_top[0] + (grad_bot[0] - grad_top[0]) * t)
        g = int(grad_top[1] + (grad_bot[1] - grad_top[1]) * t)
        b = int(grad_top[2] + (grad_bot[2] - grad_top[2]) * t)
        draw.line([(0, y), (size, y)], fill=(r, g, b, 255))

    face = src_rgba.crop(crop_box).resize((size, size), Image.LANCZOS)
    bg.alpha_composite(face)

    mask_hi = Image.new("L", (hi, hi), 0)
    ImageDraw.Draw(mask_hi).ellipse((2, 2, hi - 3, hi - 3), fill=255)
    mask = mask_hi.resize((size, size), Image.LANCZOS)

    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(bg, (0, 0), mask)
    return out


def make_gemini_emblem_logo(size=128):
    """4x 超采样绘制专属 Gemini 星夜猫耳四芒星徽章（小尺寸标题栏也清晰锐利）"""
    hi = size * 4
    img = Image.new("RGBA", (hi, hi), (0, 0, 0, 0))
    px = img.load()

    # 1) 深午夜蓝紫星夜渐变底
    for y in range(hi):
        for x in range(hi):
            t = (x * 0.45 + y * 0.55) / hi
            r = int(20 + (62 - 20) * t)
            g = int(16 + (34 - 16) * t)
            b = int(52 + (116 - 52) * t)
            px[x, y] = (r, g, b, 255)

    # 2) 柔光星云晕
    glow = Image.new("RGBA", (hi, hi), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((hi * 0.14, hi * 0.14, hi * 0.86, hi * 0.86), fill=(124, 108, 255, 115))
    glow = glow.filter(ImageFilter.GaussianBlur(hi * 0.12))
    img.alpha_composite(glow)

    # 3) 幻彩四芒星（带猫耳小尖角呼应）
    def star_poly(cx, cy, r_out, r_in):
        pts = []
        for i in range(8):
            ang = math.radians(i * 45 - 90)
            rad = r_out if i % 2 == 0 else r_in
            pts.append((cx + math.cos(ang) * rad, cy + math.sin(ang) * rad))
        return pts

    # 构造渐变色层 + 遮罩
    star_grad = Image.new("RGBA", (hi, hi), (0, 0, 0, 0))
    sgp = star_grad.load()
    for y in range(hi):
        for x in range(hi):
            t = (x * 0.55 + y * 0.45) / hi
            if t < 0.5:
                u = t * 2.0
                r = int(92 + (140 - 92) * u)
                g = int(214 + (132 - 214) * u)
                b = int(255)
            else:
                u = (t - 0.5) * 2.0
                r = int(140 + (244 - 140) * u)
                g = int(132 + (128 - 132) * u)
                b = int(255 + (240 - 255) * u)
            sgp[x, y] = (r, g, b, 255)

    mask = Image.new("L", (hi, hi), 0)
    md = ImageDraw.Draw(mask)
    cx, cy = hi * 0.5, hi * 0.52
    # 主四芒星
    md.polygon(star_poly(cx, cy, hi * 0.36, hi * 0.115), fill=255)
    # 顶部一对小猫耳剪影点缀在星芒上方两侧
    md.polygon([(hi * 0.24, hi * 0.34), (hi * 0.27, hi * 0.15), (hi * 0.40, hi * 0.25)], fill=235)
    md.polygon([(hi * 0.76, hi * 0.34), (hi * 0.73, hi * 0.15), (hi * 0.60, hi * 0.25)], fill=235)

    star_layer = Image.new("RGBA", (hi, hi), (0, 0, 0, 0))
    star_layer.paste(star_grad, (0, 0), mask)
    img.alpha_composite(star_layer)

    # 4) 异色双瞳呼应：左下玫瑰粉小星 + 右上鎏金小星
    d = ImageDraw.Draw(img)
    d.polygon(star_poly(hi * 0.78, hi * 0.76, hi * 0.085, hi * 0.028), fill=(255, 206, 92, 255))
    d.polygon(star_poly(hi * 0.22, hi * 0.76, hi * 0.072, hi * 0.024), fill=(255, 118, 178, 255))

    return img.resize((size, size), Image.LANCZOS)


def main():
    cut_main = remove_white_bg(Image.open(SRC_MAIN), tol=36)
    cut_alt = remove_white_bg(Image.open(SRC_ALT), tol=36)
    cut_bust = remove_white_bg(Image.open(SRC_BUST), tol=36)
    cut_lie = remove_white_bg(Image.open(SRC_LIE), tol=36)
    cut_sit = remove_white_bg(Image.open(SRC_SIT), tol=36)

    # gemini-peek.jpg 底部有一条很细的水平线，先裁掉底边 10% 再去白底，贴底更自然
    peek_raw = Image.open(SRC_PEEK)
    pw, ph = peek_raw.size
    cut_peek = remove_white_bg(peek_raw.crop((0, 0, pw, int(ph * 0.905))), tol=36)

    # 1. 编辑区右下角（Nano Banana 新绘·趴姿托腮写笔记）
    lie = scale_h(trim(cut_lie), 320)
    p = os.path.join(IMG_DIR, "gemini-lie.webp")
    lie.save(p, quality=90, method=6)
    print(f"gemini-lie.webp    {lie.size}  {os.path.getsize(p)/1024:.1f} KB")

    # 2. 空态立绘（Nano Banana 新绘·坐姿抱星光本）
    sit = scale_h(trim(cut_sit), 300)
    p = os.path.join(IMG_DIR, "gemini-sit.webp")
    sit.save(p, quality=90, method=6)
    print(f"gemini-sit.webp    {sit.size}  {os.path.getsize(p)/1024:.1f} KB")

    # 3. 设置页横幅（Nano Banana 新绘·拈星半身像）
    bust = scale_h(trim(cut_bust), 420)
    p = os.path.join(IMG_DIR, "gemini-bust.webp")
    bust.save(p, quality=90, method=6)
    print(f"gemini-bust.webp   {bust.size}  {os.path.getsize(p)/1024:.1f} KB")

    # 4. 悬浮面板详情页右下角（Nano Banana 新绘·捧脸探头 :3）
    peek = scale_h(trim(cut_peek), 260)
    p = os.path.join(IMG_DIR, "gemini-peek.webp")
    peek.save(p, quality=90, method=6)
    print(f"gemini-peek.webp   {peek.size}  {os.path.getsize(p)/1024:.1f} KB")

    # 5. 侧栏陪伴条 + 概览页圆形头像（Gemini.jpg 经典比脸）
    avatar = make_circle_avatar(cut_main, (285, 70, 695, 480), 160)
    p = os.path.join(IMG_DIR, "gemini-avatar.webp")
    avatar.save(p, quality=92, method=6)
    print(f"gemini-avatar.webp {avatar.size}  {os.path.getsize(p)/1024:.1f} KB")

    # 6. 欢迎页光环徽章 + 帮助弹窗 + 悬浮球（Gemini4.png 灿烂笑脸）
    aw, ah = cut_alt.size
    # Gemini4.png 脸部位置按比例定位（头+猫耳居中偏上）
    side = int(aw * 0.44)
    cx = int(aw * 0.49)
    cy = int(ah * 0.165)
    alt_box = (max(0, cx - side // 2), max(0, cy - side // 2),
               min(aw, cx + side // 2), min(ah, cy + side // 2))
    smile = make_circle_avatar(cut_alt, alt_box, 160,
                               grad_top=(76, 178, 255), grad_bot=(176, 114, 255))
    p = os.path.join(IMG_DIR, "gemini-smile.webp")
    smile.save(p, quality=92, method=6)
    print(f"gemini-smile.webp  {smile.size}  {os.path.getsize(p)/1024:.1f} KB")

    ball = smile.resize((128, 128), Image.LANCZOS)
    p_ball = os.path.join(ASSETS, "ball-gemini.png")
    ball.save(p_ball, optimize=True)
    print(f"ball-gemini.png    {ball.size}  {os.path.getsize(p_ball)/1024:.1f} KB")

    # 7. 专属星夜猫耳四芒星应用图标（标题栏 / 悬浮窗顶栏 / 关于页）
    logo = make_gemini_emblem_logo(128)
    p = os.path.join(IMG_DIR, "gemini-logo.webp")
    logo.save(p, quality=92, method=6)
    print(f"gemini-logo.webp   {logo.size}  {os.path.getsize(p)/1024:.1f} KB")

    # 清理旧的复用文件
    old = os.path.join(IMG_DIR, "gemini-full.webp")
    if os.path.exists(old):
        os.remove(old)
        print("removed old gemini-full.webp")


if __name__ == "__main__":
    main()
