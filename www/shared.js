/* ============================================================
   备忘录 · 共享工具层
   被主窗口 (index.html) 与悬浮窗 (float.html) 共同引用
   ============================================================ */
'use strict';

/* ------------------------------------------------------------
   0. 桌面宿主桥接
   ------------------------------------------------------------ */
const Native = (() => {
  const wv = window.chrome && window.chrome.webview;
  const isDesktop = !!(wv && typeof wv.postMessage === 'function');
  const listeners = [];

  if (isDesktop) {
    wv.addEventListener('message', e => {
      const m = e.data;
      if (!m || typeof m !== 'object') return;
      // 用副本遍历：监听器可能在回调中被移除
      listeners.slice().forEach(fn => { try { fn(m); } catch (err) { console.warn(err); } });
    });
  }

  return {
    isDesktop,
    post(msg) { if (isDesktop) wv.postMessage(msg); },
    on(fn) { listeners.push(fn); },
    /** 向宿主请求数据，超时则返回 null */
    request(type, expect, timeout = 5000) {
      if (!isDesktop) return Promise.resolve(null);
      return new Promise(resolve => {
        const timer = setTimeout(() => resolve(null), timeout);
        const handler = m => {
          if (m.type !== expect) return;
          clearTimeout(timer);
          listeners.splice(listeners.indexOf(handler), 1);
          resolve(m);
        };
        listeners.push(handler);
        wv.postMessage({ type });
      });
    },
  };
})();

if (Native.isDesktop) document.body.classList.add('desktop');

/* ------------------------------------------------------------
   1. 常量与工具
   ------------------------------------------------------------ */
const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const pad = n => String(n).padStart(2, '0');

/** HTML 转义（用 &apos; 避免产生含 # 的实体干扰标签高亮） */
const escHtml = s => String(s).replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));

const debounce = (fn, wait) => {
  let t;
  const f = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), wait); };
  f.flush = (...a) => { clearTimeout(t); fn(...a); };
  f.cancel = () => clearTimeout(t);
  return f;
};

/* 脚本异常上报给宿主，便于定位问题（写入 %APPDATA%\Memo\debug.log） */function reportError(text) {
  try { Native.post({ type: 'log', text: String(text) }); } catch (e) {}
}
window.addEventListener('error', e => {
  reportError('[JS] ' + (e.message || 'error') + ' @ ' +
    String(e.filename || '?').split('/').pop() + ':' + (e.lineno || 0));
});
window.addEventListener('unhandledrejection', e => {
  const r = e.reason;
  reportError('[Promise] ' + ((r && r.message) ? r.message : String(r)));
});

function fmtTime(ts) {
  const diff = Date.now() - ts;
  const MIN = 60000, HOUR = 3600000, DAY = 86400000;
  if (diff < 45 * 1000) return '刚刚';
  if (diff < HOUR) return Math.floor(diff / MIN) + ' 分钟前';
  const now = new Date(), then = new Date(ts);
  const hm = `${pad(then.getHours())}:${pad(then.getMinutes())}`;
  if (now.toDateString() === then.toDateString()) return hm;
  if (new Date(now.getTime() - DAY).toDateString() === then.toDateString()) return '昨天 ' + hm;
  if (now.getFullYear() === then.getFullYear()) return `${then.getMonth() + 1}月${then.getDate()}日`;
  return `${then.getFullYear()}-${pad(then.getMonth() + 1)}-${pad(then.getDate())}`;
}

function fmtFull(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const DAY_MS = 86400000;
const hhmm = ts => { const d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const startOfDay = ts => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** 日期短标签：今年显示「10月20日」，跨年显示完整日期 */
function fmtDueShort(ts) {
  const d = new Date(ts), n = new Date();
  if (d.getFullYear() === n.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 待办状态：文案 + 视觉分类 */
function dueState(n) {
  if (n.due == null) return null;
  const now = Date.now();
  const today = startOfDay(now);
  const d = n.due;

  if (n.done) return { text: fmtDueShort(d) + ' 完成', cls: 'is-done', bucket: 'done' };
  if (d < now) return { text: '已过期 ' + fmtDueShort(d), cls: 'is-overdue', bucket: 'overdue' };
  if (d < today + DAY_MS) return { text: '今天 ' + hhmm(d), cls: 'is-today', bucket: 'today' };
  if (d < today + 2 * DAY_MS) return { text: '明天 ' + hhmm(d), cls: 'is-soon', bucket: 'soon' };
  if (d < today + 7 * DAY_MS) {
    const w = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date(d).getDay()];
    return { text: w + ' ' + hhmm(d), cls: 'is-future', bucket: 'future' };
  }
  return { text: fmtDueShort(d), cls: 'is-future', bucket: 'future' };
}

/** 把「日期 + 时刻」的输入合并为时间戳 */
function combineDateTime(dateStr, timeStr) {
  if (!dateStr) return null;
  const parts = dateStr.split('-').map(Number);
  const tp = (timeStr || '23:59').split(':').map(Number);
  const d = new Date(parts[0], parts[1] - 1, parts[2], tp[0] || 0, tp[1] || 0, 0, 0);
  return d.getTime();
}

/** 时间戳拆成 date / time 输入框需要的字符串 */
const toDateInput = ts => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const toTimeInput = ts => hhmm(ts);

/** 规范化一条笔记（兼容早期版本缺少字段的数据） */
function normalizeNote(raw) {
  const now = Date.now();
  return {
    id: raw.id || uid(),
    title: String(raw.title || ''),
    content: String(raw.content || ''),
    pinned: !!raw.pinned,
    tags: Array.isArray(raw.tags)
      ? raw.tags.map(t => String(t).replace(/^#/, '').trim()).filter(Boolean).slice(0, 30)
      : [],
    due: (typeof raw.due === 'number' && raw.due > 0) ? raw.due : null,
    todo: !!raw.todo,
    done: !!raw.done,
    // 完成时间：已完成列表按它倒序排，老数据没有这个字段就用更新时间兜底
    doneAt: (typeof raw.doneAt === 'number' && raw.doneAt > 0) ? raw.doneAt : null,
    order: (typeof raw.order === 'number') ? raw.order : null,
    createdAt: Number(raw.createdAt) || now,
    updatedAt: Number(raw.updatedAt) || now,
  };
}

/**
 * 判断一条笔记是不是待办。
 * 有意不依赖正文里的关键字——人写待办不一定会写「待办」两个字：
 * 开了「待办」开关，或者设了截止时间，就算待办。
 * 勾过完成的一律也算，否则老数据里「已完成但不是待办」的那种
 * 会卡在「已完成」分类里，连取消勾选的入口都找不到。
 */
const isTodo = n => !!(n && (n.todo || n.due != null || n.done));

/** 待办排序：有截止时间的按时间升序，没设时间的排在后面 */
function sortByDue(list) {
  return [...list].sort((a, b) => {
    if (a.due == null && b.due == null) return b.updatedAt - a.updatedAt;
    if (a.due == null) return 1;
    if (b.due == null) return -1;
    return a.due - b.due;
  });
}

/**
 * 一条笔记的标签。
 * 全部由用户手动添加——不再从正文里自动抓 #标签：
 * 正文里的 # 可能只是随手写的内容，不该被系统擅自当成标签。
 */
function tagInfo(n) {
  const manual = Array.isArray(n.tags) ? n.tags.slice() : [];
  return { manual, auto: [], all: manual };
}
const allTagsOf = n => tagInfo(n).all;

/**
 * 列表排序：置顶优先 → 手动排的顺序 → 更新时间倒序。
 * order 是用户长按拖动整理出来的顺序；没设过 order 的（老数据）落在最后，
 * 靠更新时间排，这样不会因为加了这个字段就打乱已有列表。
 */
function sortNotes(list) {
  return [...list].sort((a, b) => {
    if (!!b.pinned !== !!a.pinned) return (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);

    const ao = (typeof a.order === 'number') ? a.order : Number.MAX_SAFE_INTEGER;
    const bo = (typeof b.order === 'number') ? b.order : Number.MAX_SAFE_INTEGER;
    if (ao !== bo) return ao - bo;

    return b.updatedAt - a.updatedAt;
  });
}

/**
 * 已完成列表：最近完成的排前面。
 * 这里不再管置顶和手动顺序——都完成了，重要的是「最近做完了什么」。
 */
function sortCompleted(list) {
  return [...list].sort((a, b) => {
    const ad = a.doneAt || a.updatedAt;
    const bd = b.doneAt || b.updatedAt;
    return bd - ad;
  });
}

/** 正文 -> 纯文本摘要（去掉 markdown 噪音） */
function plainText(src) {
  return String(src || '')
    .replace(/```[\s\S]*?```/g, ' [代码] ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}[#>]+\s+/gm, '')
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s*/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/[*_~=]{1,3}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 过滤不安全的链接协议（防止 javascript: 注入） */
function safeUrl(url) {
  const s = String(url || '').trim();
  if (/^(https?:|mailto:|#|\/|\.)/i.test(s)) return s;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) return s;
  return '#';
}

/** 角色主题素材映射（主窗口与悬浮窗共用） */
const SKIN_ASSETS = {
  whale: {
    logo: 'img/logo.webp',
    avatar: 'img/avatar.webp',
    bust: 'img/bust.webp',
    sit: 'img/sit.webp',
    smile: 'img/smile.webp',
    lie: 'img/lie.webp',
    peek: 'img/peek.webp',
  },
  gemini: {
    logo: 'img/gemini-logo.webp',
    avatar: 'img/gemini-avatar.webp',
    bust: 'img/gemini-bust.webp',
    sit: 'img/gemini-sit.webp',
    smile: 'img/gemini-smile.webp',
    lie: 'img/gemini-lie.webp',
    peek: 'img/gemini-peek.webp',
  },
};

/* ------------------------------------------------------------
   5. Markdown 渲染（轻量自实现）
   ------------------------------------------------------------ */
function renderMarkdown(src) {
  const text0 = String(src || '').replace(/\r\n?/g, '\n');
  if (!text0.trim()) return '<p class="md-empty" style="color:var(--text-3)">（这条笔记还是空的）</p>';

  // 5.1 围栏代码块 -> 占位
  const codeBlocks = [];
  let t = text0.replace(/```([^\n`]*)\n?([\s\S]*?)```/g, (_m, lang, code) => {
    const langAttr = lang.trim() ? ` data-lang="${escHtml(lang.trim())}"` : '';
    codeBlocks.push(`<pre${langAttr}><code>${escHtml(code.replace(/\n$/, ''))}</code></pre>`);
    return `\n\u0000CB${codeBlocks.length - 1}\u0000\n`;
  });

  // 5.2 转义
  t = escHtml(t);

  // 5.3 行内代码 -> 占位
  const inlines = [];
  t = t.replace(/`([^`\n]+)`/g, (_m, c) => {
    inlines.push(c);
    return `\u0000IC${inlines.length - 1}\u0000`;
  });

  // 5.4 行内语法
  t = t
    .replace(/\*\*([^\n]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^\n]+?)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/~~([^\n]+?)~~/g, '<del>$1</del>')
    .replace(/==([^\n]+?)==/g, '<mark>$1</mark>')
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt, url) => `<img src="${safeUrl(url)}" alt="${alt}" loading="lazy">`)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, txt, url) => `<a href="${safeUrl(url)}" target="_blank" rel="noopener">${txt}</a>`)
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');

  // 5.5 逐行块级解析
  const lines = t.split('\n');
  const out = [];
  const stack = [];
  let para = [];

  const closeList = () => { while (stack.length) out.push(`</${stack.pop()}>`); };
  const flushPara = () => {
    if (para.length) { out.push(`<p>${para.join('<br>')}</p>`); para = []; }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const s = line.trim();

    // 代码块占位
    const cb = s.match(/^\u0000CB(\d+)\u0000$/);
    if (cb) { flushPara(); closeList(); out.push(codeBlocks[+cb[1]]); continue; }

    if (!s) { flushPara(); closeList(); continue; }

    // 表格
    if (s.includes('|') && lines[i + 1] &&
        /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      flushPara(); closeList();
      const cell = r => r.trim().replace(/^\||\|$/g, '').split('|').map(x => x.trim());
      const head = cell(s);
      let j = i + 2;
      const rows = [];
      while (j < lines.length && lines[j].trim() && lines[j].includes('|')) { rows.push(cell(lines[j])); j++; }
      out.push('<table><thead><tr>' + head.map(h => `<th>${h}</th>`).join('') + '</tr></thead><tbody>' +
        rows.map(r => '<tr>' + head.map((_c, k) => `<td>${r[k] ?? ''}</td>`).join('') + '</tr>').join('') +
        '</tbody></table>');
      i = j - 1;
      continue;
    }

    // 标题
    const h = s.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (h) { flushPara(); closeList(); out.push(`<h${h[1].length}>${h[2]}</h${h[1].length}>`); continue; }

    // 分隔线
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(s)) { flushPara(); closeList(); out.push('<hr>'); continue; }

    // 引用（连续的 > 行合并到同一个 blockquote）
    const q = s.match(/^&gt;\s?(.*)$/);
    if (q) {
      flushPara(); closeList();
      const qLines = [q[1]];
      while (i + 1 < lines.length) {
        const nq = lines[i + 1].trim().match(/^&gt;\s?(.*)$/);
        if (!nq) break;
        qLines.push(nq[1]);
        i++;
      }
      out.push(`<blockquote><p>${qLines.map(x => x || '<br>').join('<br>')}</p></blockquote>`);
      continue;
    }

    // 任务列表
    const tk = s.match(/^[-*+]\s+\[([ xX])\]\s+(.*)$/);
    if (tk) {
      flushPara();
      if (stack[stack.length - 1] !== 'ul') { closeList(); out.push('<ul>'); stack.push('ul'); }
      out.push(`<li class="task"><input type="checkbox" disabled${tk[1].toLowerCase() === 'x' ? ' checked' : ''}>${tk[2]}</li>`);
      continue;
    }

    // 无序列表
    const ul = s.match(/^[-*+]\s+(.*)$/);
    if (ul) {
      flushPara();
      if (stack[stack.length - 1] !== 'ul') { closeList(); out.push('<ul>'); stack.push('ul'); }
      out.push(`<li>${ul[1]}</li>`);
      continue;
    }

    // 有序列表
    const ol = s.match(/^\d+[.)]\s+(.*)$/);
    if (ol) {
      flushPara();
      if (stack[stack.length - 1] !== 'ol') { closeList(); out.push('<ol>'); stack.push('ol'); }
      out.push(`<li>${ol[1]}</li>`);
      continue;
    }

    // 普通段落
    closeList();
    para.push(line);
  }
  flushPara(); closeList();

  // 5.6 还原行内代码
  return out.join('\n').replace(/\u0000IC(\d+)\u0000/g, (_m, i2) => `<code>${inlines[+i2]}</code>`);
}

/* ============================================================
   窗口拖动
   ------------------------------------------------------------
   WebView2 铺满整个客户区，宿主的 WM_NCHITTEST 会被它的子窗口接走，
   所以拖动必须由前端发起：
     pointerdown 记录起点 → pointermove 上报累计位移 → 宿主按偏移移动窗口
   用 setPointerCapture 保证指针移出窗口后仍能收到事件；
   3px 阈值用来区分「点击」和「拖动」。
   ============================================================ */
function bindDragRegion(node, onDblClick) {
  if (!node) return;

  let active = false;
  let started = false;
  let sx = 0, sy = 0;
  let pid = null;

  node.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    active = true;
    started = false;
    sx = e.screenX;
    sy = e.screenY;
    pid = e.pointerId;
    try { node.setPointerCapture(pid); } catch (err) {}
    e.preventDefault();
  });

  node.addEventListener('pointermove', e => {
    if (!active) return;
    const dx = e.screenX - sx;
    const dy = e.screenY - sy;

    if (!started) {
      if (Math.abs(dx) <= 3 && Math.abs(dy) <= 3) return;
      started = true;
      Native.post({ type: 'dragBegin' });
    }
    Native.post({ type: 'dragMove', dx: Math.round(dx), dy: Math.round(dy) });
  });

  function finish() {
    if (!active) return;
    active = false;
    try { if (pid !== null) node.releasePointerCapture(pid); } catch (err) {}
    pid = null;
    if (started) Native.post({ type: 'dragEnd' });
  }

  node.addEventListener('pointerup', finish);
  node.addEventListener('pointercancel', finish);

  if (onDblClick) node.addEventListener('dblclick', onDblClick);
}

/* ============================================================
   窗口边缘拖拽改变大小
   ------------------------------------------------------------
   无边框窗口没有系统边框，所以自己铺一圈热区，
   指针按下时把「从哪条边拖」和累计位移报给宿主，由宿主调整窗口。
   ============================================================ */
function bindResizeHandles() {
  const layer = document.getElementById('resizeLayer');
  if (!layer) return;

  Array.prototype.forEach.call(layer.querySelectorAll('.rz'), function (handle) {
    const edge = handle.getAttribute('data-edge');
    let active = false;
    let sx = 0, sy = 0;
    let pid = null;

    handle.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      if (document.body.classList.contains('maximized')) return;

      active = true;
      sx = e.screenX;
      sy = e.screenY;
      pid = e.pointerId;
      try { handle.setPointerCapture(pid); } catch (err) {}
      Native.post({ type: 'resizeBegin', edge: edge });
      e.preventDefault();
      e.stopPropagation();
    });

    handle.addEventListener('pointermove', function (e) {
      if (!active) return;
      Native.post({
        type: 'resizeMove',
        dx: Math.round(e.screenX - sx),
        dy: Math.round(e.screenY - sy),
      });
    });

    function finish() {
      if (!active) return;
      active = false;
      try { if (pid !== null) handle.releasePointerCapture(pid); } catch (err) {}
      pid = null;
      Native.post({ type: 'resizeEnd' });
    }

    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', finish);
  });
}

/* ============================================================
   帮助内容：快捷键 + Markdown 语法
   ------------------------------------------------------------
   主窗口的帮助浮层和悬浮面板的小抄共用这一份数据，
   以后补一条只改这里，两边一起变。
   ============================================================ */
const HELP_KEYS = [
  { keys: ['Ctrl', 'N'], desc: '新建笔记' },
  { keys: ['Ctrl', 'F'], desc: '搜索（标题 / 正文 / 标签）' },
  { keys: ['Ctrl', 'S'], desc: '立即保存' },
  { keys: ['Ctrl', 'E'], desc: '编辑 ⇄ 预览' },
  { keys: ['Ctrl', 'P'], desc: '置顶 / 取消置顶' },
  { keys: ['Ctrl', 'D'], desc: '标记完成 / 取消完成' },
  { keys: ['Ctrl', 'J'], desc: '切换浅色 / 深色' },
  { keys: ['Ctrl', ','], desc: '打开设置' },
  { keys: ['Ctrl', 'Delete'], desc: '删除当前笔记' },
  { keys: ['↑', '↓'], desc: '在笔记之间上下切换' },
  { keys: ['Ctrl', 'Shift', 'M'], desc: '全局呼出 / 收起悬浮窗' },
  { keys: ['F1'], desc: '打开这份帮助' },
  { keys: ['Esc'], desc: '关闭弹层 / 退出预览' },
];

const HELP_MD = [
  { code: '# 标题', desc: '一到六级标题，# 越多字越小' },
  { code: '**粗体**', desc: '加粗' },
  { code: '*斜体*', desc: '斜体' },
  { code: '~~删除~~', desc: '删除线' },
  { code: '==高亮==', desc: '荧光笔高亮' },
  { code: '`代码`', desc: '行内代码' },
  { code: '```', desc: '代码块（首行可加语言名）' },
  { code: '> 引用', desc: '引用块' },
  { code: '- 条目', desc: '无序列表' },
  { code: '1. 条目', desc: '有序列表' },
  { code: '- [ ] 待办', desc: '任务清单，[x] 表示已勾选' },
  { code: '| a | b |', desc: '表格（第二行写 |---|）' },
  { code: '[文字](网址)', desc: '链接' },
  { code: '![说明](图片)', desc: '插入图片' },
  { code: '---', desc: '分割线' },
];

/** 快捷键列表 → DOM 片段（两个窗口共用同一套数据结构） */
function helpKeysHtml() {
  return HELP_KEYS.map(function (it) {
    const k = it.keys.map(function (x) { return '<kbd>' + escHtml(x) + '</kbd>'; }).join('<i>+</i>');
    return '<li class="hk"><span class="hk-keys">' + k + '</span>' +
      '<span class="hk-desc">' + escHtml(it.desc) + '</span></li>';
  }).join('');
}

/** Markdown 语法表 → DOM 片段 */
function helpMdHtml() {
  return HELP_MD.map(function (it) {
    return '<li class="hm"><code class="hm-code">' + escHtml(it.code) + '</code>' +
      '<span class="hm-desc">' + escHtml(it.desc) + '</span></li>';
  }).join('');
}
