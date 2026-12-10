"""把 AI 生成的应用图标处理成 Windows 多尺寸 .ico"""
from PIL import Image, ImageDraw
import os, sys

SRC = r"D:\SAVE\AI-Work\Dsh-Work\dsh-images\memo-icon.png"
OUT_DIR = r"D:\SAVE\AI-Work\备忘录\assets"
os.makedirs(OUT_DIR, exist_ok=True)

img = Image.open(SRC).convert("RGBA")
w, h = img.size

# 1) 从四角泛洪去掉纯白背景 -> 透明
for corner in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]:
    try:
        ImageDraw.floodfill(img, corner, (255, 255, 255, 0), thresh=42)
    except TypeError:
        ImageDraw.floodfill(img, corner, (255, 255, 255, 0), 42)

# 2) 裁到不透明内容的边界
alpha = img.split()[3]
bbox = alpha.getbbox()
if bbox:
    img = img.crop(bbox)

# 3) 放进正方形画布，内容占 90%（图标安全边距）
cw, ch = img.size
side = int(max(cw, ch) / 0.90)
canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
canvas.paste(img, ((side - cw) // 2, (side - ch) // 2), img)

# 4) 缩放到 1024 便于生成各尺寸
canvas = canvas.resize((1024, 1024), Image.LANCZOS)

sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]
ico_path = os.path.join(OUT_DIR, "app.ico")
canvas.save(ico_path, format="ICO", sizes=[(s, s) for s in sizes])

# 5) 额外的 PNG 资源（供界面内使用）
canvas.resize((256, 256), Image.LANCZOS).save(os.path.join(OUT_DIR, "logo-256.png"))
canvas.resize((64, 64), Image.LANCZOS).save(os.path.join(OUT_DIR, "logo-64.png"))

print("ICO:", ico_path, os.path.getsize(ico_path), "bytes")
print("sizes:", sizes)
print("content bbox:", bbox)
