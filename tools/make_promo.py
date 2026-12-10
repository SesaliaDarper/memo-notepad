# -*- coding: utf-8 -*-
"""把实机截图合成宣传图

素材全部来自 .promo/raw（真机截图，示例文本），这里只做排版和装饰。
"""
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = r"D:\SAVE\AI-Work\备忘录"
RAW = os.path.join(ROOT, ".promo", "raw")
OUT = os.path.join(ROOT, ".promo")
LOGO = os.path.join(ROOT, "assets", "logo-256.png")
MASCOT = os.path.join(ROOT, "www", "img", "smile.webp")

F_BOLD = r"C:\Windows\Fonts\msyhbd.ttc"
F_REG = r"C:\Windows\Fonts\msyh.ttc"
F_LIGHT = r"C:\Windows\Fonts\msyhl.ttc"

INK = (20, 32, 60)
INK2 = (86, 99, 126)
WHITE = (255, 255, 255)
INDIGO = (91, 108, 255)
VIOLET = (139, 92, 246)


def font(size, bold=False, light=False):
    path = F_LIGHT if light else (F_BOLD if bold else F_REG)
    return ImageFont.truetype(path, size, index=0)


def bg(size, top, bottom, glows=()):
    w, h = size
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    t = (xx / max(w - 1, 1)) * 0.34 + (yy / max(h - 1, 1)) * 0.66
    base = np.zeros((h, w, 3), dtype=np.float32)
    for i in range(3):
        base[..., i] = top[i] + (bottom[i] - top[i]) * t
    for gx, gy, gr, color, strength in glows:
        d = np.sqrt((xx - gx) ** 2 + (yy - gy) ** 2) / max(gr, 1)
        m = np.clip(1 - d, 0, 1) ** 2 * strength
        for i in range(3):
            base[..., i] = base[..., i] * (1 - m) + color[i] * m
    return Image.fromarray(np.clip(base, 0, 255).astype(np.uint8), "RGB")


def rounded(img, radius):
    img = img.convert("RGBA")
    mask = Image.new("L", img.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [0, 0, img.size[0] - 1, img.size[1] - 1], radius, fill=255)
    img.putalpha(mask)
    return img


def card(img, radius=20, border=None):
    c = rounded(img, radius)
    if border:
        ImageDraw.Draw(c).rounded_rectangle(
            [0, 0, c.size[0] - 1, c.size[1] - 1], radius, outline=border, width=2)
    return c


def put(canvas, img, x, y, radius=20, border=None, blur=34, offset=(0, 20), alpha=110):
    """把截图当成一张卡片贴到 (x, y)——坐标指的是卡片左上角，阴影可以溢出画布"""
    c = card(img, radius, border)
    w, h = c.size
    pad = blur * 2
    layer = Image.new("RGBA", (w + pad * 2, h + pad * 2), (0, 0, 0, 0))
    sh = Image.new("RGBA", layer.size, (0, 0, 0, 0))
    ImageDraw.Draw(sh).rounded_rectangle(
        [pad + offset[0], pad + offset[1], pad + w + offset[0], pad + h + offset[1]],
        radius + 6, fill=(4, 8, 22, alpha))
    layer.alpha_composite(sh.filter(ImageFilter.GaussianBlur(blur)))
    layer.alpha_composite(c, (pad, pad))
    canvas.alpha_composite(layer, (int(x - pad), int(y - pad)))


def shot(name, width):
    im = Image.open(os.path.join(RAW, name)).convert("RGBA")
    k = width / im.width
    return im.resize((int(im.width * k), int(im.height * k)), Image.LANCZOS)


def add(canvas, big, x, y):
    canvas.alpha_composite(big, (int(x), int(y)))


def logo(size=58):
    return Image.open(LOGO).convert("RGBA").resize((size, size), Image.LANCZOS)


def mascot(size=150):
    im = Image.open(MASCOT).convert("RGBA")
    k = size / im.height
    return im.resize((int(im.width * k), size), Image.LANCZOS)


def chips(draw, x, y, items, f, fg=(226, 233, 250), fill=(30, 44, 92),
          border=(78, 96, 160)):
    for label in items:
        tw = draw.textlength(label, font=f)
        w = tw + 40
        draw.rounded_rectangle([x, y, x + w, y + 46], 23, fill=fill,
                               outline=border, width=2)
        draw.text((x + 20, y + 10), label, font=f, fill=fg)
        x += w + 12


def save(img, name):
    p = os.path.join(OUT, name)
    img.convert("RGB").save(p, quality=94)
    print("%-26s %dx%d  %5.0f KB" % (name, img.width, img.height,
                                     os.path.getsize(p) / 1024))


# ============================================================
# 01 主视觉：浅色编辑器
# ============================================================
def hero_light():
    W, H = 1600, 900
    im = bg((W, H), (16, 26, 60), (8, 14, 34), [
        (1240, 90, 760, (58, 90, 216), .55),
        (200, 820, 640, (86, 62, 180), .34),
    ]).convert("RGBA")

    put(im, shot("editor-light.png", 980), 572, 240, 20, (255, 255, 255, 36), 40, (0, 26), 145)
    d = ImageDraw.Draw(im)
    im.alpha_composite(logo(58), (74, 68))
    d.text((148, 72), "备忘录", font=font(38, bold=True), fill=WHITE)
    d.text((150, 120), "Memo · 桌面记事本", font=font(19), fill=(160, 178, 220))

    d.text((76, 206), "把想法、待办和", font=font(55, bold=True), fill=WHITE)
    d.text((76, 280), "还没做完的事", font=font(55, bold=True), fill=WHITE)
    d.text((76, 354), "都好好记下来", font=font(55, bold=True), fill=(140, 158, 255))

    d.text((78, 452), "单文件 1.5 MB，双击就能用。", font=font(22), fill=(198, 210, 238))
    d.text((78, 488), "数据只存在你自己的电脑上。", font=font(22), fill=(198, 210, 238))

    chips(d, 78, 548, ["Markdown", "待办 · 截止时间", "悬浮窗"], font(18))

    d.text((78, 806), "Windows 10 / 11 · 绿色免安装 · 不联网 · 深色模式", font=font(17),
           fill=(120, 136, 176))
    save(im, "01-主视觉.png")


# ============================================================
# 02 深色模式
# ============================================================
def hero_dark():
    W, H = 1600, 900
    im = bg((W, H), (34, 26, 66), (7, 10, 24), [
        (280, 160, 700, (94, 70, 190), .45),
        (1360, 740, 720, (36, 74, 170), .42),
    ]).convert("RGBA")

    put(im, shot("editor-dark.png", 1000), 556, 296, 20, (150, 165, 220, 70), 42, (0, 26), 150)

    d = ImageDraw.Draw(im)
    im.alpha_composite(mascot(146), (72, 62))
    d.text((246, 92), "深色模式", font=font(52, bold=True), fill=WHITE)
    d.text((248, 160), "夜里写东西，屏幕也不会晃眼", font=font(22), fill=(176, 188, 222))

    d.text((78, 236), "浅色 / 深色", font=font(33, bold=True), fill=(172, 188, 255))
    d.text((78, 288), "一键切换", font=font(33, bold=True), fill=(172, 188, 255))
    d.text((78, 366), "配色、圆角、角色元素都跟着换，", font=font(20), fill=(184, 196, 226))
    d.text((78, 400), "不会只剩一个惨白的输入框。", font=font(20), fill=(184, 196, 226))
    chips(d, 78, 470, ["Ctrl + J", "自动记住"], font(17),
          fill=(38, 32, 74), border=(94, 76, 158))
    save(im, "02-深色模式.png")


# ============================================================
# 03 概览页 / 待办
# ============================================================
def promo_dashboard():
    W, H = 1600, 900
    im = bg((W, H), (233, 239, 253), (206, 218, 245), [
        (180, 60, 720, (255, 255, 255), .8),
        (1420, 880, 640, (176, 194, 245), .55),
    ]).convert("RGBA")

    put(im, shot("dashboard-light.png", 960), 596, 288, 20, (255, 255, 255, 210), 34, (0, 22), 85)

    d = ImageDraw.Draw(im)
    im.alpha_composite(logo(52), (80, 82))
    d.text((148, 84), "打开就知道今天要做什么", font=font(38, bold=True), fill=INK)
    d.text((80, 172), "启动先给你一页汇总：今天到期的、还没过期的、", font=font(19), fill=INK2)
    d.text((80, 202), "已经过了的，三栏分开。", font=font(19), fill=INK2)

    rows = [
        ("今日待办", "截止时间落在今天的", (240, 169, 44)),
        ("剩余待办", "还没到期的，含没有期限的", INDIGO),
        ("已过期", "红着提醒你，但不吵", (230, 74, 94)),
    ]
    y = 268
    for title, desc, color in rows:
        d.rounded_rectangle([80, y, 88, y + 52], 4, fill=color)
        d.text((108, y + 2), title, font=font(25, bold=True), fill=INK)
        d.text((108, y + 34), desc, font=font(17), fill=INK2)
        y += 78

    d.text((80, 520), "「已完成」的不会混进来——", font=font(19, bold=True), fill=(70, 86, 200))
    d.text((80, 550), "做完了就该翻篇。", font=font(19, bold=True), fill=(70, 86, 200))
    save(im, "03-概览与待办.png")


# ============================================================
# 04 悬浮窗
# ============================================================
def promo_float():
    W, H = 1600, 900
    im = bg((W, H), (18, 24, 54), (6, 10, 26), [
        (1280, 720, 780, (48, 76, 190), .50),
        (280, 150, 620, (70, 46, 150), .40),
    ]).convert("RGBA")

    put(im, shot("editor-dark.png", 900), 52, 404, 18, (255, 255, 255, 24), 32, (-4, 20), 140)
    put(im, shot("float-detail.png", 446), 1114, 118, 20, (255, 255, 255, 34), 44, (0, 24), 170)

    d = ImageDraw.Draw(im)
    im.alpha_composite(logo(54), (76, 74))
    d.text((146, 76), "一个悬浮球，随手呼出", font=font(38, bold=True), fill=WHITE)
    d.text((78, 152), "Ctrl + Shift + M 随时叫出来，看完就收回去。", font=font(21),
           fill=(176, 188, 224))

    y = 212
    for text in ["面板里直接勾完成、复制正文",
                 "只读预览，要改内容回主窗口",
                 "主窗口一键收进悬浮窗，反过来也一步"]:
        d.ellipse([80, y + 8, 90, y + 18], fill=(120, 146, 255))
        d.text((106, y), text, font=font(18), fill=(204, 214, 240))
        y += 40
    save(im, "04-悬浮窗.png")


# ============================================================
# 05 已完成
# ============================================================
def promo_done():
    W, H = 1600, 900
    im = bg((W, H), (237, 241, 251), (213, 221, 242), [
        (1240, 90, 720, (255, 255, 255), .8),
        (150, 860, 660, (186, 200, 244), .5),
    ]).convert("RGBA")

    put(im, shot("done-light.png", 960), 596, 288, 20, (255, 255, 255, 215), 34, (0, 22), 85)

    d = ImageDraw.Draw(im)
    d.rounded_rectangle([78, 88, 86, 150], 4, fill=(122, 136, 168))
    d.text((108, 84), "做完了，就收起来", font=font(38, bold=True), fill=INK)
    d.text((80, 172), "勾上完成的卡片先变暗、留在原地，", font=font(19), fill=INK2)
    d.text((80, 202), "等你离开这条笔记，才收进「已完成」。", font=font(19), fill=INK2)

    steps = [("1", "勾上完成", "卡片当场变暗、划掉"),
             ("2", "退出这条笔记", "换笔记 / 进概览 / 离开程序"),
             ("3", "收进「已完成」", "徽章跳一下，列表悄悄补位")]
    y = 272
    for num, title, desc in steps:
        d.rounded_rectangle([80, y, 130, y + 50], 14, fill=(238, 242, 255),
                            outline=(206, 216, 250), width=2)
        d.text((93, y + 8), num, font=font(24, bold=True), fill=(91, 108, 255))
        d.text((148, y + 1), title, font=font(22, bold=True), fill=INK)
        d.text((148, y + 30), desc, font=font(16), fill=INK2)
        y += 84
    save(im, "05-已完成.png")


# ============================================================
# 06 竖版
# ============================================================
def promo_vertical():
    W, H = 1080, 1440
    im = bg((W, H), (16, 24, 56), (6, 10, 26), [
        (540, 100, 740, (54, 78, 190), .50),
        (920, 1260, 720, (74, 52, 160), .40),
    ]).convert("RGBA")

    d = ImageDraw.Draw(im)
    im.alpha_composite(logo(62), (72, 72))
    d.text((152, 74), "备忘录", font=font(38, bold=True), fill=WHITE)
    d.text((72, 170), "轻量 · 零依赖", font=font(44, bold=True), fill=WHITE)
    d.text((72, 228), "的桌面记事本", font=font(44, bold=True), fill=WHITE)
    d.text((74, 302), "Markdown ／ 待办与截止时间 ／ 悬浮窗 ／ 深色模式",
           font=font(19), fill=(174, 188, 224))

    put(im, shot("editor-light.png", 968), 56, 368, 18, (255, 255, 255, 36), 32, (0, 22), 130)
    put(im, shot("float-list-light.png", 291), 690, 852, 16, (255, 255, 255, 40), 36, (0, 18), 165)

    d.text((76, 1372), "单文件 1.5 MB · 双击就用 · 数据只在本机", font=font(18),
           fill=(138, 154, 194))
    d.text((76, 962), "Ctrl + Shift + M 随时叫出悬浮窗，", font=font(21), fill=(196, 208, 236))
    d.text((76, 998), "看完再收回去，不占桌面。", font=font(21), fill=(196, 208, 236))
    save(im, "06-竖版.png")


hero_light()
hero_dark()
promo_dashboard()
promo_float()
promo_done()
promo_vertical()
