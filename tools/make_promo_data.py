# -*- coding: utf-8 -*-
"""生成一组用于宣传图的示例数据（不碰真实数据目录）"""
import json, os, time

D = r"D:\SAVE\AI-Work\备忘录\.promo"
os.makedirs(D, exist_ok=True)

now = int(time.time() * 1000)
MIN = 60 * 1000
HOUR = 60 * MIN
DAY = 24 * HOUR


def at(hour, minute=0, day_delta=0):
    """今天（+day_delta）的某个时刻"""
    t = time.localtime(time.time() + day_delta * 86400)
    base = time.mktime((t.tm_year, t.tm_mon, t.tm_mday, hour, minute, 0, 0, 0, -1))
    return int(base * 1000)


notes = [
    {
        "id": "n1",
        "title": "周末的草莓蛋糕",
        "tags": ["料理"],
        "content": """## 材料

- 低筋面粉 90g ／ 鸡蛋 4 个 ／ 细砂糖 70g
- 牛奶 40g ／ 玉米油 35g ／ 淡奶油 250g
- 草莓 12 颗（留 3 颗最后摆盘）

## 步骤

1. 蛋黄糊：牛奶和油先乳化，筛入面粉，Z 字拌到没有颗粒
2. 蛋白霜：分三次加糖，打到**小弯钩**
3. 150℃ 烤 50 分钟，出炉立刻倒扣

> 上次塌腰是因为没凉透就脱模，这次多等 20 分钟。

- [x] 买草莓和淡奶油
- [ ] 提前把鸡蛋放到室温
- [ ] 把模具垫好油纸
""",
        "order": 0,
        "updatedAt": now - 3 * MIN,
        "createdAt": now - 3 * DAY,
    },
    {
        "id": "n2",
        "title": "VRC 改模 · 本周清单",
        "tags": ["改模", "VRC"],
        "todo": True,
        "due": at(23, 59),
        "content": """裙摆的权重还没刷完，先把要做的事记下来：

- [x] 换骨骼、对齐脚底
- [ ] 裙摆刷权重（这块最容易穿模）
- [ ] 表情差分导入 Blender
- [ ] 拍一组展示图

音效先丢进 AU 过一遍降噪和响度，再进 Unity。
""",
        "order": 1,
        "updatedAt": now - 42 * MIN,
        "createdAt": now - 5 * DAY,
    },
    {
        "id": "n3",
        "title": "读书笔记 · 《设计中的设计》",
        "tags": ["读书"],
        "content": """## 摘

> 设计不是一种技能，而是捕捉事物本质的感觉能力和洞察能力。

==把「无」做成「有」，比堆满更难。==

留白不是空，是让人有地方放注意力。

- 观察日常里被忽略的小事
- 把复杂的东西收成一句话
- 克制，再克制
""",
        "order": 2,
        "updatedAt": now - 5 * HOUR,
        "createdAt": now - 9 * DAY,
    },
    {
        "id": "n4",
        "title": "给妈妈打电话",
        "tags": ["生活"],
        "todo": True,
        "due": at(20, 0, -1),
        "content": "问问体检结果，顺便说周末回去吃饭。",
        "order": 3,
        "updatedAt": now - DAY,
        "createdAt": now - 2 * DAY,
    },
    {
        "id": "n5",
        "title": "接口备忘",
        "tags": ["开发"],
        "content": """用 `POST` 提交，注意带上 `Content-Type`：

```js
const res = await fetch('/api/notes', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ title, content }),
});
```

失败时统一返回 `{ ok: false, error }`。
""",
        "order": 4,
        "updatedAt": now - 26 * HOUR,
        "createdAt": now - 12 * DAY,
    },
    {
        "id": "n6",
        "title": "周会要点",
        "tags": ["工作"],
        "todo": True,
        "done": True,
        "doneAt": now - 20 * HOUR,
        "due": at(18, 0, -1),
        "content": """- 本周先把悬浮窗的编辑态做完
- 收纳动画的收尾重排不要再播入场动画
- 下周一过一遍宣传图
""",
        "order": 5,
        "updatedAt": now - 20 * HOUR,
        "createdAt": now - 6 * DAY,
    },
    {
        "id": "n7",
        "title": "旧手机数据迁移",
        "tags": ["生活"],
        "todo": True,
        "done": True,
        "doneAt": now - 2 * DAY,
        "due": at(22, 0, -2),
        "content": "照片先拷到移动硬盘，聊天记录用自带的迁移工具。",
        "order": 6,
        "updatedAt": now - 2 * DAY,
        "createdAt": now - 15 * DAY,
    },
]

for n in notes:
    n.setdefault("pinned", False)
    n.setdefault("todo", False)
    n.setdefault("done", False)
    n.setdefault("doneAt", None)
    n.setdefault("due", None)
    n["createdAt"] = n.get("createdAt", now)
    n["updatedAt"] = n.get("updatedAt", now)

with open(os.path.join(D, "notes.json"), "w", encoding="utf-8") as f:
    json.dump(notes, f, ensure_ascii=False, indent=1)

# 窗口开大一点，截图更清楚
with open(os.path.join(D, "window.json"), "w", encoding="utf-8") as f:
    json.dump({"x": 120, "y": 70, "w": 1600, "h": 900, "max": False}, f)

# 悬浮面板也开大一点
with open(os.path.join(D, "float.json"), "w", encoding="utf-8") as f:
    json.dump({"x": 1380, "y": 300, "enabled": False, "w": 470, "h": 780}, f)

print("demo data ->", D)
for n in notes:
    print("  ", n["title"], len(n["content"]))
