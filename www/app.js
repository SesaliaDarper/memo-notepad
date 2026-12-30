/* ============================================================
   备忘录 · 应用逻辑
   桌面模式下数据由 C# 宿主写入本地文件；浏览器模式下退回 localStorage
   ============================================================ */
(() => {
'use strict';

/* ------------------------------------------------------------
   常量（其余工具函数见 shared.js）
   ------------------------------------------------------------ */
const K_NOTES = 'memo.notes.v1';
const K_THEME = 'memo.theme';
const K_PREVIEW = 'memo.preview';
const K_DASH = 'memo.showDashboard';
const K_SKIN = 'memo.skin';
const K_USER = 'memo.userName';


/* ------------------------------------------------------------
   2. 存储层
   ------------------------------------------------------------ */
let memFallback = false;
let dataLocation = '';       // 桌面模式下的数据文件路径
let lastSaveOk = true;

const Store = {
  available: true,

  /** 浏览器模式同步读取；桌面模式返回 null（由 init 异步获取） */
  load() {
    if (Native.isDesktop) return null;
    try {
      const raw = localStorage.getItem(K_NOTES);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr : [];
    } catch (e) {
      this.available = false;
      memFallback = true;
      console.warn('localStorage 不可用，改用内存模式', e);
      return [];
    }
  },

  save(notes) {
    if (Native.isDesktop) {
      try {
        Native.post({ type: 'save', data: JSON.stringify(notes) });
      } catch (e) {
        lastSaveOk = false;
        console.warn('保存到本地文件失败', e);
      }
      return;
    }
    if (memFallback) return;
    try { localStorage.setItem(K_NOTES, JSON.stringify(notes)); }
    catch (e) { this.available = false; console.warn('保存失败', e); }
  },

  get(k, d = null) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

/* ------------------------------------------------------------
   3. 应用状态
   ------------------------------------------------------------ */
const state = {
  notes: [],
  activeId: null,
  query: '',
  filter: 'all',
  tag: null,
  preview: Store.get(K_PREVIEW) === '1',
  theme: 'light',
  skin: Store.get(K_SKIN) || 'whale',
  customUser: Store.get(K_USER) || '',
  version: '1.0',
  itemMenuId: null,
  userName: '',
};

/* ------------------------------------------------------------
   4. DOM 引用
   ------------------------------------------------------------ */
const el = {
  noteList: $('#noteList'), noteCount: $('#noteCount'), sideEmpty: $('#sideEmpty'),
  search: $('#search'), btnClearSearch: $('#btnClearSearch'),
  filterBar: $('#filterBar'), tagStrip: $('#tagStrip'), doneBadge: $('#doneBadge'),
  welcome: $('#welcome'), editor: $('#editor'),
  titleInput: $('#titleInput'), bodyInput: $('#bodyInput'), preview: $('#preview'),
  scBubble: $('#scBubble'),
  metaTime: $('#metaTime'), metaTags: $('#metaTags'),
  btnDue: $('#btnDue'), btnDone: $('#btnDone'), btnTodo: $('#btnTodo'), footNote: $('#footNote'),
  duePanel: $('#duePanel'), dueDate: $('#dueDate'), dueTime: $('#dueTime'),
  dueOk: $('#dueOk'), dueClear: $('#dueClear'),
  dashboard: $('#dashboard'), dashGreeting: $('#dashGreeting'), dashDate: $('#dashDate'),
  dcToday: $('#dcToday'), dcTodo: $('#dcTodo'), dcOverdue: $('#dcOverdue'),
  dcTodayCount: $('#dcTodayCount'), dcTodoCount: $('#dcTodoCount'), dcOverdueCount: $('#dcOverdueCount'),
  dashEnter: $('#dashEnter'), dashSkip: $('#dashSkip'),
  settings: $('#settings'), setClose: $('#setClose'), setSubtitle: $('#setSubtitle'),
  segSkin: $('#segSkin'), segTheme: $('#segTheme'),
  swBall: $('#swBall'), swDash: $('#swDash'), swAutostart: $('#swAutostart'),
  setDataPath: $('#setDataPath'), setVersion: $('#setVersion'), setUser: $('#setUser'),
  setReveal: $('#setReveal'), setImport: $('#setImport'),
  setExportJson: $('#setExportJson'), setExportMd: $('#setExportMd'), setClear: $('#setClear'),
  welcomeTitle: $('#welcomeTitle'), welcomeSub: $('#welcomeSub'),
  statWords: $('#statWords'), statLines: $('#statLines'), statRead: $('#statRead'),
  saveState: $('#saveState'), btnPin: $('#btnPin'), btnPreview: $('#btnPreview'),
  modeBadge: $('#modeBadge'), modeLabel: $('#modeLabel'),
  btnTheme: $('#btnTheme'), themeIco: $('#themeIco'), themeLabel: $('#themeLabel'),
  itemMenu: $('#itemMenu'), scrim: $('#scrim'),
  sidebar: $('#sidebar'), btnSettings: $('#btnSettings'), btnDrawer: $('#btnDrawer'),
  modalLayer: $('#modalLayer'), modalTitle: $('#modalTitle'), modalText: $('#modalText'),
  modalOk: $('#modalOk'), modalCancel: $('#modalCancel'),
  toastStack: $('#toastStack'), fileInput: $('#fileInput'),
  tbDrag: $('#tbDrag'), winMin: $('#winMin'), winMax: $('#winMax'), winClose: $('#winClose'),
  winFloat: $('#winFloat'),
  helpLayer: $('#helpLayer'), helpTabs: $('#helpTabs'), helpInk: $('#helpInk'),
  helpBody: $('#helpBody'), helpFoot: $('#helpFoot'), helpClose: $('#helpClose'),
  btnHelp: $('#btnHelp'), btnSyntax: $('#btnSyntax'),
  maxRect: $('#maxRect'),
};


/* ------------------------------------------------------------
   6. 数据操作
   ------------------------------------------------------------ */

/**
 * 刚被标成完成（或刚从完成里捞回来）的笔记。
 * 它们这会儿仍然留在原来的分类里——卡片先变暗，等用户退出这条备忘录
 * 的界面，才真正挪到「已完成」去。
 */
const pendingMove = new Set();
const leaveTimers = new Map();

/**
 * 「刚新建、还一个字没写」的备忘录。
 * 用户离开这条笔记的界面时如果还是空的，就悄悄销毁——新建完转头去做别的事
 * 很常见，列表里留一堆「无标题」没有必要。
 * 只记本次运行里新建的，绝不碰用户以前的空笔记。
 */
const drafts = new Set();

/** 是不是一条完全空白的笔记（标题、正文、标签、待办、截止时间都没有） */
function isBlankNote(n) {
  return !!n
    && !String(n.title || '').trim()
    && !String(n.content || '').trim()
    && !(Array.isArray(n.tags) && n.tags.length)
    && n.due == null
    && !n.todo
    && !n.pinned;
}

/**
 * 离开一条笔记时调用：本次新建且依然空白的，直接销毁。
 * 写过字（哪怕只有一个空格以外的字符）就转正，不再管它。
 * 返回被销毁的 id（没销毁返回 null）。
 * opts.noRender —— 调用方自己会重画时传 true，避免同一帧里画两遍。
 */
function discardBlankDraft(id, opts = {}) {
  if (!id || !drafts.has(id)) return null;
  const n = getNote(id);
  if (!n) { drafts.delete(id); return null; }
  if (!isBlankNote(n)) { drafts.delete(id); return null; }

  drafts.delete(id);
  pendingMove.delete(id);
  clearTimeout(leaveTimers.get(id));
  leaveTimers.delete(id);

  const idx = state.notes.findIndex(x => x.id === id);
  if (idx >= 0) state.notes.splice(idx, 1);

  if (state.activeId === id) {
    const next = visibleNotes()[0];
    state.activeId = next ? next.id : null;
  }
  commit();

  if (!opts.noRender) {
    renderList(false);
    renderTags();
    updateCount();
    renderEditor();
  }
  return id;
}

/** 一条笔记在当前筛选下该不该显示 */
function passFilter(n) {
  const inDone = state.filter === 'done';
  if (pendingMove.has(n.id)) return true;      // 还没走，留在原地
  return inDone ? !!n.done : !n.done;          // 已完成的只出现在「已完成」
}

function visibleNotes() {
  const q = state.query.trim().toLowerCase();
  let list = state.notes.filter(n => {
    if (!passFilter(n)) return false;
    if (state.tag && !allTagsOf(n).includes(state.tag)) return false;
    if (state.filter === 'todo' && !isTodo(n)) return false;
    if (state.filter === 'recent' && Date.now() - n.updatedAt > 7 * 86400000) return false;
    if (!q) return true;
    return (n.title + '\n' + n.content + '\n' + allTagsOf(n).join(' ')).toLowerCase().includes(q);
  });
  return state.filter === 'done' ? sortCompleted(list) : sortNotes(list);
}

const getNote = id => state.notes.find(n => n.id === id) || null;

/**
 * 老数据没有 order 字段：按当前的显示顺序补一份，
 * 这样加了手动排序之后，已有列表的排列不会突然变化。
 */
function migrateOrder() {
  if (state.notes.some(n => typeof n.order === 'number')) return;
  const sorted = [...state.notes].sort((a, b) => {
    if (!!b.pinned !== !!a.pinned) return (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
    return b.updatedAt - a.updatedAt;
  });
  sorted.forEach((n, i) => { n.order = i; });
}

function createNote(seed = {}) {
  const now = Date.now();
  // 新笔记排在最前面
  const minOrder = state.notes.reduce(
    (m, x) => Math.min(m, typeof x.order === 'number' ? x.order : 0), 0);

  const n = normalizeNote({
    id: uid(),
    title: seed.title || '',
    content: seed.content || '',
    pinned: !!seed.pinned,
    tags: seed.tags || [],
    due: seed.due || null,
    done: !!seed.done,
    order: (typeof seed.order === 'number') ? seed.order : minOrder - 1,
    createdAt: seed.createdAt || now,
    updatedAt: seed.updatedAt || now,
  });
  state.notes.unshift(n);
  persist();
  return n;
}

function deleteNote(id, animate = true) {
  const idx = state.notes.findIndex(n => n.id === id);
  if (idx < 0) return;
  pendingMove.delete(id);
  drafts.delete(id);
  clearTimeout(leaveTimers.get(id));
  leaveTimers.delete(id);
  state.notes.splice(idx, 1);
  persist();

  if (state.activeId === id) {
    const next = visibleNotes()[0];
    state.activeId = next ? next.id : null;
    renderEditor();
  }

  if (animate) {
    const li = el.noteList.querySelector(`.note-item[data-id="${id}"]`);
    if (li) {
      li.classList.add('removing');
      setTimeout(() => { renderList(); renderTags(); updateCount(); }, 320);
      return;
    }
  }
  renderList(); renderTags(); updateCount();
}

/**
 * 真正要写进文件的那份。
 * 新建后一个字都没写的草稿只活在内存里——这样即便直接关掉程序，
 * 磁盘上也不会多出一条「无标题」。
 */
function persistableNotes() {
  return state.notes.filter(n => !(drafts.has(n.id) && isBlankNote(n)));
}

/**
 * 落盘并把最新数据推给悬浮面板。
 * 所有会改变数据的操作都要走这里——只 Store.save 的话，
 * 悬浮窗要等到下次正文自动保存才会看到变化。
 */
function commit() {
  Store.save(persistableNotes());
  pushFloatData();
  updateCompanionBubble();   // 侧栏那句提示也跟着数据走
  updateDoneBadge();
}
const persist = debounce(commit, 260);

/* ------------------------------------------------------------
   7. 渲染 —— 侧栏列表
   ------------------------------------------------------------ */
function highlight(text, q) {
  const safe = escHtml(text);
  if (!q) return safe;
  const qq = escHtml(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  try { return safe.replace(new RegExp(qq, 'gi'), m => `<em>${m}</em>`); }
  catch { return safe; }
}

/**
 * 重画侧栏列表。
 *
 * 这里是「按 id 对账」，不是整列重建：
 *   · 顺序、内容没变  → 一列 DOM 都不动（以前每次重建，卡片上的动画都会重播，看着就是闪）
 *   · 只是增减/换序  → 复用还在的节点（appendChild 只是移动，不会重建），
 *                      只给真正新出现的卡片播入场动画
 * 这样任何一次数据变化都不会让整列卡片一起"闪"一下。
 *
 * animateEntry=false 用在「刚把卡片收走」这类收尾重排上。
 */
function renderList(animateEntry = true) {
  const list = visibleNotes();
  const q = state.query.trim();
  const want = list.map(n => n.id);
  const wantSet = new Set(want);

  if (!list.length) {
    el.noteList.innerHTML = '';
    el.sideEmpty.hidden = false;
    const p = el.sideEmpty.querySelector('p');
    p.textContent = state.query ? '没有匹配的笔记'
      : state.tag ? `没有 #${state.tag} 标签的笔记`
      : state.filter === 'todo' ? '还没有待办事项'
      : state.filter === 'recent' ? '最近一周没有更新'
      : state.filter === 'done' ? '还没有完成的备忘录'
      : (state.notes.length ? '剩下的都进「已完成」了 ✨' : '这里还没有笔记');
    $('#btnNewEmpty').hidden = !!state.query || state.filter === 'done';
    updateCount(0);
    updateCompanionBubble();
    return;
  }
  el.sideEmpty.hidden = true;

  const scrollTop = el.noteList.scrollTop;
  const existing = new Map();
  $$('.note-item', el.noteList).forEach(li => existing.set(li.dataset.id, li));

  // 1) 已经不在列表里的摘掉；搜索词变了的也要重做（卡片里带着高亮 <em>）
  existing.forEach((li, id) => {
    if (!wantSet.has(id) || li.dataset.q !== q) {
      li.remove();
      existing.delete(id);
    }
  });

  // 2) 数一下这次要新增几张：新增的多就说明是整屏切换（切分类、搜索），
  //    这种情况不播入场动画，否则等于整列闪一下。
  const fresh = want.filter(id => !existing.has(id));
  const animateFresh = animateEntry && fresh.length <= 3;

  // 3) 按目标顺序摆放：还在的节点直接移动，缺的才新建
  list.forEach((n, i) => {
    let li = existing.get(n.id);
    if (!li) {
      li = buildNoteItem(n, q, i, animateFresh);
      existing.set(n.id, li);
    } else {
      // 复用的节点：内容按最新数据就地更新（含置顶图标、完成态、标签……）
      patchItem(n.id);
      li.classList.toggle('is-active', n.id === state.activeId);
    }
    // 只在位置不对时才挪，避免无谓的 remove/insert（会打断正在跑的动画）
    const at = el.noteList.children[i];
    if (at !== li) el.noteList.insertBefore(li, at || null);
  });

  el.noteList.scrollTop = scrollTop;
  updateCount(list.length);
  updateCompanionBubble();
}

/** 造一张卡片（只在真的需要新建节点时调用） */
function buildNoteItem(n, q, i, animate) {
  const li = document.createElement('li');
  const ds = dueState(n);
  const isT = isTodo(n);
  const overdue = !!(isT && !n.done && n.due != null && n.due < Date.now());

  li.className = 'note-item'
    + (animate ? '' : ' no-entry')
    + (n.id === state.activeId ? ' is-active' : '')
    + (isT ? ' is-todo' : '')
    + (n.done ? ' is-done' : '')
    + (overdue ? ' is-overdue' : '');
  li.dataset.id = n.id;
  li.dataset.q = q || '';
  li.style.setProperty('--i', Math.min(i, 14));
  li.setAttribute('role', 'listitem');

  const tags = allTagsOf(n).slice(0, 3);
  const excerpt = plainText(n.content).slice(0, 120) || '暂无内容';
  const title = n.title.trim() || '无标题';

  li.innerHTML = `
    <span class="ni-bar"></span>
    <div class="ni-top">
      <h3 class="ni-title">${highlight(title, q)}</h3>
      ${n.pinned ? ICON_PIN : ''}
      <button class="ni-more" title="更多操作" aria-label="更多操作">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg>
      </button>
    </div>
    <p class="ni-excerpt">${highlight(excerpt, q)}</p>
    <div class="ni-foot">
      ${ds ? `<span class="ni-due ${ds.cls}">${escHtml(ds.text)}</span>`
           : (isT ? '<span class="ni-due is-plain">待办</span>' : '')}
      ${tags.length ? `<span class="ni-tags">${tags.map(t => `<span class="ni-tag">#${escHtml(t)}</span>`).join('')}</span>` : ''}
      <span class="ni-time">${fmtTime(n.updatedAt)}</span>
    </div>`;
  return li;
}

const ICON_PIN = '<span class="ni-pin" title="已置顶">'
  + '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor">'
  + '<path d="M9 3h6a1 1 0 0 1 .96 1.28L15 8.5l2.6 2.2A1 1 0 0 1 16.9 12.4H13v7.1a1 1 0 0 1-2 0v-7.1H7.1a1 1 0 0 1-.7-1.7L9 8.5 8.04 4.28A1 1 0 0 1 9 3z"/>'
  + '</svg></span>';

function updateCount(shown) {
  const n = shown ?? visibleNotes().length;
  const narrowed = !!(state.query || state.tag || state.filter !== 'all');
  el.noteCount.textContent = state.filter === 'done' && !state.query && !state.tag
    ? `${n} 条已完成`
    : narrowed ? `${n} / ${state.notes.length} 条`
    : `${n} 条笔记`;
  updateDoneBadge();
}

/** 「已完成」分类上的数量徽章 */
function updateDoneBadge() {
  if (!el.doneBadge) return;
  const n = state.notes.filter(x => x.done).length;
  el.doneBadge.textContent = n;
  el.doneBadge.hidden = n === 0;
}

/** 卡片刚被收走时让徽章跳一下，暗示「进到已完成里了」 */
function pulseDoneBadge() {
  const chip = el.filterBar.querySelector('.chip[data-filter="done"]');
  if (!chip) return;
  chip.classList.remove('is-pulse');
  void chip.offsetWidth;
  chip.classList.add('is-pulse');
  setTimeout(() => chip.classList.remove('is-pulse'), 720);
}

/** 局部刷新某一项（输入时不重建整个列表，避免动画抖动） */
function patchItem(id) {
  const n = getNote(id);
  const li = el.noteList.querySelector(`.note-item[data-id="${id}"]`);
  if (!n || !li) return;

  const ds = dueState(n);
  const isT = isTodo(n);
  const overdue = !!(isT && !n.done && n.due != null && n.due < Date.now());

  li.classList.toggle('is-todo', isT);
  li.classList.toggle('is-done', !!n.done);
  li.classList.toggle('is-overdue', overdue);

  const titleEl = li.querySelector('.ni-title');
  const titleText = n.title.trim() || '无标题';
  if (titleEl.textContent !== titleText) titleEl.textContent = titleText;

  const exEl = li.querySelector('.ni-excerpt');
  const exText = plainText(n.content).slice(0, 120) || '暂无内容';
  if (exEl.textContent !== exText) exEl.textContent = exText;

  const timeEl = li.querySelector('.ni-time');
  const timeText = fmtTime(n.updatedAt);
  if (timeEl.textContent !== timeText) timeEl.textContent = timeText;

  // 置顶小图标：插在标题之后、更多按钮之前，与 buildNoteItem 结构保持一致
  const top = li.querySelector('.ni-top');
  const pinEl = top.querySelector('.ni-pin');
  if (n.pinned && !pinEl) {
    const moreBtn = top.querySelector('.ni-more');
    if (moreBtn) moreBtn.insertAdjacentHTML('beforebegin', ICON_PIN);
    else top.insertAdjacentHTML('beforeend', ICON_PIN);
  } else if (!n.pinned && pinEl) {
    pinEl.remove();
  }

  const foot = li.querySelector('.ni-foot');

  // 截止日期徽章（没有截止时间的待办显示一个素色「待办」标记）
  let dueEl = foot.querySelector('.ni-due');
  const dueKey = ds ? ds.cls + '|' + ds.text : (isT ? 'plain|待办' : '');
  if (dueKey) {
    if (!dueEl) {
      dueEl = document.createElement('span');
      foot.insertBefore(dueEl, foot.firstChild);
    }
    if (dueEl.dataset.key !== dueKey) {
      dueEl.className = 'ni-due ' + (ds ? ds.cls : 'is-plain');
      dueEl.textContent = ds ? ds.text : '待办';
      dueEl.dataset.key = dueKey;
    }
  } else if (dueEl) {
    dueEl.remove();
  }

  // 标签：内容没变就不动 DOM，免得每次输入都重建
  const tags = allTagsOf(n).slice(0, 3);
  const tagKey = tags.join('\u0001');
  let box = foot.querySelector('.ni-tags');
  if (tags.length) {
    if (!box) {
      box = document.createElement('span');
      box.className = 'ni-tags';
      foot.insertBefore(box, foot.querySelector('.ni-time'));
    }
    if (box.dataset.key !== tagKey) {
      box.innerHTML = tags.map(t => `<span class="ni-tag">#${escHtml(t)}</span>`).join('');
      box.dataset.key = tagKey;
    }
  } else if (box) {
    box.remove();
  }
}

/* ------------------------------------------------------------
   8. 渲染 —— 标签条
   ------------------------------------------------------------ */
function renderTags() {
  const counts = new Map();
  // 只统计当前分类里看得见的笔记，免得出现「点了标签却一条都没有」
  state.notes.filter(passFilter).forEach(n => allTagsOf(n).forEach(t => counts.set(t, (counts.get(t) || 0) + 1)));
  const tags = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);

  if (!tags.length) { el.tagStrip.hidden = true; el.tagStrip.innerHTML = ''; return; }
  el.tagStrip.hidden = false;
  el.tagStrip.innerHTML = tags.map(([t, c]) =>
    `<button class="tag-chip${state.tag === t ? ' is-active' : ''}" data-tag="${escHtml(t)}">#${escHtml(t)} <span style="opacity:.55">${c}</span></button>`
  ).join('');
}

/* ------------------------------------------------------------
   9. 渲染 —— 编辑器
   ------------------------------------------------------------ */
function renderEditor() {
  const n = getNote(state.activeId);
  if (!n) {
    el.welcome.hidden = false;
    el.editor.hidden = true;
    el.editor.style.animation = 'none';
    return;
  }
  if (el.welcome.hidden === false) {
    el.editor.style.animation = 'riseIn .42s var(--ease-out) both';
  }
  el.welcome.hidden = true;
  el.editor.hidden = false;

  if (el.titleInput.value !== n.title) el.titleInput.value = n.title;
  if (el.bodyInput.value !== n.content) el.bodyInput.value = n.content;

  el.btnPin.classList.toggle('is-on', !!n.pinned);
  renderMeta(n);
  updateStats(n);
  syncMascotTone();
  renderPreviewIfOn();
}

const ICON_CLOCK = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.6V12l3 1.8"/></svg>';
const ICON_PLUS_SM = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 6v12M6 12h12"/></svg>';
const ICON_CIRCLE = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="8.5"/></svg>';
const ICON_CHECK = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7"/></svg>';

/**
 * 元信息栏拆成三块独立更新。
 * 之所以不合并成一个 renderMeta：输入时只需要刷新时间，
 * 整体重建会让标签区的 popIn 动画每敲一个字就重播一次（看起来像抽搐）。
 */
function renderMetaTime(n) {
  if (!n) return;
  const text = `创建于 ${fmtFull(n.createdAt)} · 更新于 ${fmtFull(n.updatedAt)}` +
    (n.pinned ? ' · 已置顶' : '');
  if (el.metaTime.textContent !== text) el.metaTime.textContent = text;
}

function renderMetaActions(n) {
  if (!n) return;

  // 待办开关（不依赖正文关键字，手动指定）
  const isT = isTodo(n);
  el.btnTodo.className = 'm-chip m-todo' + (isT ? ' is-on' : '');
  el.btnTodo.innerHTML = (isT ? ICON_CHECK : ICON_CIRCLE) +
    `<span>${isT ? '待办' : '标记为待办'}</span>`;

  // 截止时间
  const ds = dueState(n);
  if (ds) {
    el.btnDue.className = 'm-chip m-due ' + ds.cls;
    el.btnDue.innerHTML = ICON_CLOCK + `<span>${escHtml(ds.text)}</span>`;
  } else {
    el.btnDue.className = 'm-chip m-due is-empty';
    el.btnDue.innerHTML = ICON_PLUS_SM + '<span>截止日期</span>';
  }

  // 完成状态：只要标记成待办就能勾选
  el.btnDone.hidden = !isT;
  el.btnDone.className = 'm-chip m-done' + (n.done ? ' is-on' : '');
  el.btnDone.innerHTML = (n.done ? ICON_CHECK : ICON_CIRCLE) +
    `<span>${n.done ? '已完成' : '标记完成'}</span>`;
}

function renderMetaTags(n) {
  if (!n) return;
  const ti = tagInfo(n);
  el.metaTags.innerHTML =
    ti.manual.map(t =>
      `<span class="mtag mtag-manual">#${escHtml(t)}` +
      `<button class="mtag-x" data-remove-tag="${escHtml(t)}" title="移除标签" aria-label="移除标签">×</button></span>`
    ).join('') +
    `<button class="mtag-add" id="btnAddTag">＋ 标签</button>`;
}

function renderMeta(n) {
  if (!n) return;
  renderMetaTime(n);
  renderMetaActions(n);
  renderMetaTags(n);
}

/* ------------------------------------------------------------
   9.1 标签编辑
   ------------------------------------------------------------ */
function commitTag(raw) {
  const n = getNote(state.activeId);
  if (!n) return;
  const tag = String(raw || '').trim().replace(/^#+/, '').replace(/\s+/g, '');
  if (!tag) { renderMeta(n); return; }
  if (tag.length > 20) { toast('标签太长了（最多 20 字）', 'warn', 1800); renderMeta(n); return; }
  if (!n.tags.includes(tag)) {
    n.tags.push(tag);
    n.updatedAt = Date.now();
    persist();
    toast('已添加标签 #' + tag, 'ok', 1400);
  } else {
    toast('已经有这个标签了', 'info', 1400);
  }
  renderMeta(n);
  patchItem(n.id);
  renderTags();
}

function removeTag(tag) {
  const n = getNote(state.activeId);
  if (!n) return;
  n.tags = n.tags.filter(t => t !== tag);
  n.updatedAt = Date.now();
  persist();
  renderMeta(n);
  patchItem(n.id);
  renderTags();
}

function startTagInput() {
  const addBtn = el.metaTags.querySelector('#btnAddTag');
  if (!addBtn) return;

  const wrap = document.createElement('span');
  wrap.className = 'mtag-input-wrap';
  wrap.innerHTML =
    '<input id="tagInput" type="text" placeholder="标签名" maxlength="20" autocomplete="off" spellcheck="false">' +
    '<div class="tag-suggest" id="tagSuggest" hidden></div>';
  addBtn.replaceWith(wrap);

  const input = $('#tagInput');
  input.focus();

  input.addEventListener('input', () => showTagSuggest(input.value));
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ',' || e.key === '，') {
      e.preventDefault();
      commitTag(input.value);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      renderMeta(getNote(state.activeId));
    }
  });
  input.addEventListener('blur', () => {
    setTimeout(() => {
      if (!document.body.contains(input)) return;
      if (input.value.trim()) commitTag(input.value);
      else renderMeta(getNote(state.activeId));
    }, 170);
  });
}

function showTagSuggest(q) {
  const box = $('#tagSuggest');
  if (!box) return;
  const n = getNote(state.activeId);
  const used = new Set(n ? n.tags : []);
  const all = new Set();
  state.notes.forEach(x => allTagsOf(x).forEach(t => all.add(t)));

  const key = String(q || '').trim().toLowerCase();
  const list = [...all]
    .filter(t => !used.has(t) && (!key || t.toLowerCase().includes(key)))
    .slice(0, 6);

  if (!list.length) { box.hidden = true; return; }
  box.hidden = false;
  box.innerHTML = list.map(t => `<button type="button" data-suggest="${escHtml(t)}">#${escHtml(t)}</button>`).join('');
}

/* ------------------------------------------------------------
   9.2 截止时间
   ------------------------------------------------------------ */
function openDuePanel() {
  const n = getNote(state.activeId);
  if (!n) return;

  el.duePanel.hidden = false;
  el.dueDate.value = n.due ? toDateInput(n.due) : toDateInput(Date.now());
  el.dueTime.value = n.due ? toTimeInput(n.due) : '23:59';

  const r = el.btnDue.getBoundingClientRect();
  const w = el.duePanel.offsetWidth, h = el.duePanel.offsetHeight;
  let left = Math.min(r.left, window.innerWidth - w - 12);
  let top = r.bottom + 8;
  if (top + h > window.innerHeight - 12) top = Math.max(12, r.top - h - 8);
  el.duePanel.style.left = Math.max(12, left) + 'px';
  el.duePanel.style.top = Math.max(12, top) + 'px';
}

function closeDuePanel() { el.duePanel.hidden = true; }

function setDue(ts) {
  const n = getNote(state.activeId);
  if (!n) return;
  n.due = ts;
  if (ts == null && !n.todo) {
    n.done = false;
    n.doneAt = null;
    pendingMove.delete(n.id);
  }
  n.updatedAt = Date.now();
  persist();
  renderMeta(n);
  patchItem(n.id);
  closeDuePanel();
  toast(ts ? '已设置截止时间' : '已清除截止时间', 'ok', 1400);
}

function applyQuickDue(kind) {
  const base = new Date();
  base.setHours(23, 59, 0, 0);
  const d = new Date(base.getTime());
  const dow = d.getDay();            // 0=周日

  if (kind === 'today') { /* 就是今天 */ }
  else if (kind === 'tomorrow') d.setDate(d.getDate() + 1);
  else if (kind === 'weekend') {
    const add = (7 - dow) % 7 || 7;
    d.setDate(d.getDate() + add);
  } else if (kind === 'nextweek') {
    const add = ((8 - dow) % 7) || 7;
    d.setDate(d.getDate() + add);
    d.setHours(9, 0, 0, 0);
  }
  el.dueDate.value = toDateInput(d.getTime());
  el.dueTime.value = hhmm(d.getTime());
}

/**
 * 标记完成 / 取消完成。
 * 有两点是刻意这么做的：
 *  1. 不重排列表——卡片原地变暗、打上删除线，立刻消失会让人以为把东西弄丢了；
 *  2. 不马上搬家——等用户退出这条备忘录的界面（换一条、进概览、离开程序），
 *     卡片才带着一段动画收进「已完成」。
 */
function markDone(id, done) {
  const n = getNote(id);
  if (!n) return false;
  if (!isTodo(n)) { toast('先把它标记成待办，才能勾选完成', 'warn', 2200); return false; }
  if (!!n.done === !!done) return false;

  n.done = !!done;
  n.doneAt = done ? Date.now() : null;
  n.updatedAt = Date.now();

  pendingMove.add(n.id);
  commit();                       // 落盘 + 推给悬浮面板
  patchItem(n.id);
  if (n.id === state.activeId) renderMeta(n);
  updateCount();
  renderTags();

  // 不在编辑中的那条没有「退出」这个动作，给它一点时间自己走
  const watching = n.id === state.activeId && document.hasFocus();
  if (!watching) {
    clearTimeout(leaveTimers.get(n.id));
    leaveTimers.set(n.id, setTimeout(() => flushDoneMoves(), 1100));
  }
  return true;
}

/**
 * 卡片真正离开当前分类的时刻。
 * animate=false 用在「整张列表本来就要重画」的场合（切分类、搜索、进概览），
 * 那些地方再单独播一次动画只是白费。
 */
function flushDoneMoves(animate = true) {
  if (!pendingMove.size) return;
  leaveTimers.forEach(t => clearTimeout(t));
  leaveTimers.clear();

  const ids = [...pendingMove];
  pendingMove.clear();

  let leaving = 0;
  if (animate) {
    ids.forEach(id => {
      const li = el.noteList.querySelector('.note-item[data-id="' + id + '"]');
      if (!li || li.classList.contains('is-leaving')) return;
      li.classList.add('is-leaving');
      leaving++;
    });
  }

  updateDoneBadge();
  if (!leaving) { renderList(); renderTags(); return; }

  pulseDoneBadge();
  setTimeout(() => {
    // 收走的正好是正在编辑的那条：把选中挪到下一条，别停在一条看不见的笔记上
    const act = getNote(state.activeId);
    const gone = !!(act && !visibleNotes().some(x => x.id === act.id));
    if (gone) {
      const next = visibleNotes()[0];
      state.activeId = next ? next.id : null;
    }
    renderList(false);          // 收尾重排不再播入场动画，否则像是闪了一下
    renderTags();
    if (gone) renderEditor();
  }, 510);
}

function toggleDone(id) {
  const n = getNote(id || state.activeId);
  if (!n) return;
  if (!markDone(n.id, !n.done)) return;
  toast(n.done ? '已完成 · 退出这条备忘录后收进「已完成」' : '已恢复为待办 · 离开后回到列表', 'ok', 2600);
}

/** 待办开关：关掉时一并清空截止时间与完成状态 */
function toggleTodo(id) {
  const n = getNote(id || state.activeId);
  if (!n) return;

  if (isTodo(n)) {
    const hadDue = n.due != null;
    n.todo = false;
    n.due = null;
    n.done = false;
    n.doneAt = null;
    pendingMove.delete(n.id);
    clearTimeout(leaveTimers.get(n.id));
    leaveTimers.delete(n.id);
    toast(hadDue ? '已取消待办，截止时间一并清除' : '已取消待办', 'ok', 1800);
  } else {
    n.todo = true;
    toast('已标记为待办', 'ok', 1400);
  }

  n.updatedAt = Date.now();
  persist();
  renderMeta(n);
  patchItem(n.id);
  renderTags();
}

/**
 * 编辑区右下角的角色是常驻的，只按「有没有内容」切换浓淡：
 * 有字时压到很淡（不干扰阅读），空着时亮一点（像在等你写）。
 */
function syncMascotTone() {
  const hasText = !!el.bodyInput.value.trim();
  document.body.classList.toggle('has-content', hasText);
}

/** 侧栏角色的一句话，跟着待办状态和当前主题走 */
function updateCompanionBubble() {
  if (!el.scBubble) return;

  const isGem = state.skin === 'gemini';
  let text;
  if (!state.notes.length) {
    text = isGem ? '喵~ 还没有笔记，写一条星光灵感吧 ✦' : '还没有笔记，写一条试试？';
  } else {
    const b = dashBuckets();
    if (b.overdue.length) {
      text = isGem
        ? `喵！有 ${b.overdue.length} 件事过期了，快来看看吧 ✦`
        : `有 ${b.overdue.length} 件事过期了，要不要看看？`;
    } else if (b.today.length) {
      text = isGem
        ? `今天还有 ${b.today.length} 件待办哦，一起加油喵 ✦`
        : `今天还有 ${b.today.length} 件待办哦`;
    } else if (b.upcoming.length) {
      text = isGem
        ? `${b.upcoming.length} 件待办在星河里排着队呢 ✦`
        : `${b.upcoming.length} 件待办在路上，慢慢来`;
    } else {
      text = isGem ? '喵~ 今天想记录什么新灵感？ ✦' : '今天想记点什么呢？';
    }
  }

  if (el.scBubble.textContent !== text) el.scBubble.textContent = text;
}

function updateStats(n) {  const content = n ? n.content : '';
  const plain = plainText(content);
  const words = plain.replace(/\s/g, '').length;
  const lines = content ? content.split('\n').length : 0;
  const sec = Math.max(1, Math.round(words / 5));
  el.statWords.textContent = `${words} 字`;
  el.statLines.textContent = `${lines} 行`;
  el.statRead.textContent = sec < 60
    ? `约 ${sec} 秒读完`
    : `约 ${Math.round(sec / 60)} 分钟读完`;
}

function renderPreviewIfOn() {
  if (state.preview) el.preview.innerHTML = renderMarkdown(el.bodyInput.value);
}

function setPreview(on, { toast: showToast = false } = {}) {
  state.preview = on;
  Store.set(K_PREVIEW, on ? '1' : '0');
  el.preview.hidden = !on;
  el.bodyInput.hidden = on;
  el.btnPreview.classList.toggle('is-on', on);

  // 两个模式的观感差异要做足，否则纯文本笔记根本分不出来
  document.body.classList.toggle('edit-mode', !on);
  document.body.classList.toggle('preview-mode', on);
  if (el.modeBadge) {
    el.modeBadge.className = 'mode-badge ' + (on ? 'is-preview' : 'is-edit');
    el.modeLabel.textContent = on ? '预览' : '编辑中';
  }

  if (on) {
    el.preview.innerHTML = renderMarkdown(el.bodyInput.value);
    el.preview.style.animation = 'none';
    void el.preview.offsetWidth;
    el.preview.style.animation = 'fadeSwitch .4s var(--ease-out) both';
  }
  if (showToast) toast(on ? '已切换到预览模式' : '已切换到编辑模式', 'info');
}

/* ------------------------------------------------------------
   11.1 帮助浮层（快捷键 / Markdown 语法）
   ------------------------------------------------------------ */
let helpTab = 'keys';

function moveHelpInk() {
  const active = el.helpTabs.querySelector('.help-tab.is-active');
  if (!active || !el.helpInk) return;
  const pr = el.helpTabs.getBoundingClientRect();
  const ar = active.getBoundingClientRect();
  el.helpInk.style.width = ar.width + 'px';
  el.helpInk.style.transform = 'translateX(' + (ar.left - pr.left) + 'px)';
}

function renderHelp() {
  $$('.help-tab').forEach(t => t.classList.toggle('is-active', t.dataset.help === helpTab));
  el.helpBody.innerHTML = '<ul class="help-list">' +
    (helpTab === 'keys' ? helpKeysHtml() : helpMdHtml()) + '</ul>';
  el.helpFoot.textContent = helpTab === 'keys'
    ? '按住列表项约 0.3 秒可以拖动排序；卡片上右键还有更多操作'
    : '语法在编辑和预览里都通用，按 Ctrl + E 可以随时切到预览看效果';
  moveHelpInk();
  el.helpBody.scrollTop = 0;
  el.helpBody.style.animation = 'none';
  void el.helpBody.offsetWidth;
  el.helpBody.style.animation = 'fadeSwitch .26s var(--ease-out) both';
}

function openHelp(tab) {
  if (tab) helpTab = tab;
  el.helpLayer.hidden = false;
  el.helpLayer.classList.remove('closing');
  renderHelp();
  setTimeout(() => { try { el.helpClose.focus(); } catch (e) {} }, 60);
}

function closeHelp() {
  if (el.helpLayer.hidden) return;
  el.helpLayer.classList.add('closing');
  setTimeout(() => {
    el.helpLayer.hidden = true;
    el.helpLayer.classList.remove('closing');
  }, 180);
}

const helpOpen = () => !el.helpLayer.hidden;

/* ------------------------------------------------------------
   10. 保存状态
   ------------------------------------------------------------ */
function setSaveState(mode) {
  el.saveState.className = 'save-state' + (mode ? ' is-' + mode : '');
  el.saveState.querySelector('em').textContent =
    mode === 'saving' ? '保存中…' : mode === 'saved' ? '已保存' : '已保存';
}

const doSave = debounce(() => {
  Store.save(persistableNotes());
  setSaveState('saved');
  pushFloatData();
}, 480);

function onEdit() {
  const n = getNote(state.activeId);
  if (!n) return;
  n.title = el.titleInput.value;
  n.content = el.bodyInput.value;
  n.updatedAt = Date.now();

  setSaveState('saving');
  doSave();
  updateStats(n);

  // 输入只会改标题/正文，标签和截止时间不会变，
  // 所以这里只刷新时间文本，避免重建标签区导致动画重播
  renderMetaTime(n);
  syncMascotTone();
  patchItem(n.id);
  renderPreviewIfOn();
}

/* ------------------------------------------------------------
   11. Toast / Modal / 涟漪
   ------------------------------------------------------------ */
const TOAST_ICON = {
  ok: '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7"/></svg>',
  warn: '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"><path d="M12 6v8M12 18h.01"/></svg>',
  err: '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  info: '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"><path d="M12 11v6M12 7h.01"/></svg>',
};

function toast(msg, type = 'ok', ms = 2200) {
  const t = document.createElement('div');
  t.className = 'toast ' + type;
  t.innerHTML = `<span class="t-ico">${TOAST_ICON[type] || TOAST_ICON.ok}</span><span>${escHtml(msg)}</span>`;
  el.toastStack.appendChild(t);
  setTimeout(() => {
    t.classList.add('out');
    setTimeout(() => t.remove(), 300);
  }, ms);
  while (el.toastStack.children.length > 3) el.toastStack.firstElementChild.remove();
}

let modalResolve = null;
function confirmDialog({ title = '确认操作', text = '', okText = '确定', danger = true } = {}) {
  el.modalTitle.textContent = title;
  el.modalText.textContent = text;
  el.modalOk.textContent = okText;
  el.modalOk.className = danger ? 'danger-btn' : 'primary-btn';
  el.modalLayer.hidden = false;
  el.modalLayer.classList.remove('closing');
  setTimeout(() => el.modalOk.focus(), 60);
  return new Promise(res => { modalResolve = res; });
}
function closeModal(result) {
  if (el.modalLayer.hidden) return;
  el.modalLayer.classList.add('closing');
  setTimeout(() => {
    el.modalLayer.hidden = true;
    el.modalLayer.classList.remove('closing');
  }, 200);
  if (modalResolve) { modalResolve(result); modalResolve = null; }
}

/** 按钮涟漪 */
document.addEventListener('pointerdown', e => {
  const btn = e.target.closest('.icon-btn, .primary-btn, .ghost-btn, .danger-btn, .foot-btn, .chip, .tag-chip');
  if (!btn) return;
  const r = btn.getBoundingClientRect();
  const size = Math.max(r.width, r.height);
  const span = document.createElement('span');
  span.className = 'ripple';
  span.style.width = span.style.height = size + 'px';
  span.style.left = (e.clientX - r.left - size / 2) + 'px';
  span.style.top = (e.clientY - r.top - size / 2) + 'px';
  if (getComputedStyle(btn).position === 'static') btn.style.position = 'relative';
  btn.appendChild(span);
  setTimeout(() => span.remove(), 640);
});

/* ------------------------------------------------------------
   12. 选择 / 新建 / 删除
   ------------------------------------------------------------ */
function selectNote(id) {
  if (state.activeId === id) { closeDrawer(); return; }
  const prev = state.activeId;
  doSave.flush();

  // 1) 先切过去：编辑器立刻显示目标笔记。顺序很重要——
  //    以前先回收空白草稿、再切，中间任何一次重绘都会让人看到「还停在原地」。
  state.activeId = id;
  $$('.note-item').forEach(li => li.classList.toggle('is-active', li.dataset.id === id));
  renderEditor();
  closeDrawer();

  // 2) 再收拾上一条：新建后没写过的空稿就地摘掉，只删这一张卡片，不重画整列
  if (prev && prev !== id) {
    const dropped = discardBlankDraft(prev, { noRender: true });
    if (dropped) {
      const gone = el.noteList.querySelector(`.note-item[data-id="${dropped}"]`);
      if (gone) gone.remove();
      renderTags();
      updateCount();
    }
  }

  flushDoneMoves();          // 离开上一条 = 刚标完完成的那张该搬家了

  const li = el.noteList.querySelector(`.note-item[data-id="${id}"]`);
  if (li) li.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function newNote(opts = {}) {
  discardBlankDraft(state.activeId, { noRender: true });   // 连着点两次新建，第一张空的就别留着了
  flushDoneMoves(false);
  doSave.flush();
  const n = createNote();
  drafts.add(n.id);
  state.query = '';
  state.tag = null;
  state.filter = 'all';
  el.search.value = '';
  el.btnClearSearch.hidden = true;
  $$('.chip').forEach(c => c.classList.toggle('is-active', c.dataset.filter === 'all'));
  state.activeId = n.id;
  renderList(); renderTags(); renderEditor();
  // 悬浮面板发起的创建：主窗口可能还在托盘里，别抢焦点、也别在主窗口弹提示
  if (opts.silent) return n;
  el.titleInput.focus();
  toast('已创建新笔记', 'ok', 1500);
  return n;
}

async function removeNote(id) {
  const n = getNote(id);
  if (!n) return;
  const ok = await confirmDialog({
    title: '删除这条笔记？',
    text: `「${(n.title.trim() || '无标题').slice(0, 22)}」将被永久删除，此操作无法撤销。`,
    okText: '删除',
  });
  if (!ok) return;
  deleteNote(id);
  toast('已删除', 'warn', 1600);
}

/* ------------------------------------------------------------
   13. 抽屉（移动端）
   ------------------------------------------------------------ */
const closeDrawer = () => { el.sidebar.classList.remove('open'); el.scrim.classList.remove('show'); };
const openDrawer = () => { el.sidebar.classList.add('open'); el.scrim.classList.add('show'); };

/* ------------------------------------------------------------
   14. 主题
   ------------------------------------------------------------ */
const SUN = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.2 5.2l1.6 1.6M17.2 17.2l1.6 1.6M18.8 5.2l-1.6 1.6M6.8 17.2l-1.6 1.6"/></svg>';
const MOON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/></svg>';

function applyTheme(theme, animate = true) {
  state.theme = theme;
  document.documentElement.dataset.theme = theme;
  Store.set(K_THEME, theme);
  el.themeIco.innerHTML = theme === 'dark' ? MOON : SUN;
  el.themeLabel.textContent = theme === 'dark' ? '深色' : '浅色';
  // 让宿主窗口的圆角、边框与标题栏配色跟随主题
  Native.post({ type: 'theme', value: theme });
  if (animate) {
    document.documentElement.classList.add('theme-anim');
    setTimeout(() => document.documentElement.classList.remove('theme-anim'), 460);
  }
}

// 供宿主 / 调试截图调用
window.__forceTheme = t => applyTheme(t, false);

/* ------------------------------------------------------------
   14.1 主题风格（data-skin）
   ------------------------------------------------------------
   和明暗模式正交：skin 决定配色与角色元素，theme 决定明暗。
   ------------------------------------------------------------ */
const SKINS = {
  simple: {
    name: '简约',
    welcomeTitle: '开始记录你的想法',
    welcomeSub: '支持 Markdown、标签与待办，输入即自动保存',
    settingsSubtitle: '把这里调成你喜欢的样子',
  },
  whale: {
    name: '鲸鱼女仆',
    welcomeTitle: '今天想记点什么呢？',
    welcomeSub: '深海配色 · 白荷叶边 · 一切都会好好收进笔记本',
    settingsSubtitle: '想怎么调整都可以，我都记着',
  },
  gemini: {
    name: 'Gemini',
    welcomeTitle: '喵~ 今天想记录什么星光灵感？',
    welcomeSub: '星夜幻彩 · 四芒星辉 · 陪你记下每一刻闪念 ✦',
    settingsSubtitle: '星海里的每一处细节，都可以按你的心意调整 ✦',
  },
};

function applySkinImages(skin) {
  const assets = SKIN_ASSETS[skin] || SKIN_ASSETS.whale;
  const swap = (sel, key) => {
    const img = $(sel);
    if (img && assets[key] && img.getAttribute('src') !== assets[key]) {
      img.setAttribute('src', assets[key]);
    }
  };
  swap('.tb-avatar', 'logo');
  swap('.sc-avatar', 'avatar');
  swap('.empty-mascot', 'sit');
  swap('.welcome-badge', 'smile');
  swap('.editor-mascot', 'lie');
  swap('.set-mascot', 'bust');
  swap('.set-about-logo', 'logo');
  swap('.dash-mascot', 'avatar');
  swap('.help-avatar', 'smile');
}

function applySkin(skin, animate = true) {
  if (!SKINS[skin]) skin = 'simple';
  state.skin = skin;
  document.documentElement.dataset.skin = skin;
  Store.set(K_SKIN, skin);

  // 欢迎页、设置页与角色素材跟着主题走
  const meta = SKINS[skin];
  if (el.welcomeTitle) el.welcomeTitle.textContent = meta.welcomeTitle;
  if (el.welcomeSub) el.welcomeSub.textContent = meta.welcomeSub;
  if (el.setSubtitle) el.setSubtitle.textContent = meta.settingsSubtitle || '把这里调成你喜欢的样子';
  applySkinImages(skin);
  updateCompanionBubble();

  syncSkinMenu();
  Native.post({ type: 'skin', value: skin });
  pushFloatData();

  if (animate) {
    document.documentElement.classList.add('theme-anim');
    setTimeout(() => document.documentElement.classList.remove('theme-anim'), 460);
  }
}

function syncSkinMenu() {
  // 设置页里的分段按钮跟着当前主题走
  if (el.segSkin) {
    $$('#segSkin button').forEach(b => b.classList.toggle('is-on', b.dataset.val === state.skin));
  }
}

/* ------------------------------------------------------------
   14.2 设置页
   ------------------------------------------------------------ */
let settingsOpen = false;

function openSettings() {
  if (settingsOpen) return;
  settingsOpen = true;

  // 同步各控件的当前状态
  $$('#segSkin button').forEach(b => b.classList.toggle('is-on', b.dataset.val === state.skin));
  $$('#segTheme button').forEach(b => b.classList.toggle('is-on', b.dataset.val === state.theme));
  el.swDash.checked = dashboardEnabled();
  if (el.setUser) el.setUser.value = state.customUser;
  if (el.setVersion) el.setVersion.textContent = 'v' + (state.version || '1.0');

  el.settings.hidden = false;
  el.settings.classList.remove('closing');
  if (el.setSubtitle) el.setSubtitle.textContent = SKINS[state.skin].settingsSubtitle || '把这里调成你喜欢的样子';

  // 向宿主问一下开机自启和数据路径
  Native.post({ type: 'getSettings' });
}

function closeSettings() {
  if (!settingsOpen) return;
  settingsOpen = false;
  el.settings.classList.add('closing');
  setTimeout(() => {
    el.settings.hidden = true;
    el.settings.classList.remove('closing');
  }, 260);
}

/** 宿主回报的设置（开机自启、悬浮球、数据路径、版本） */
function syncHostSettings(m) {
  if (el.swAutostart) el.swAutostart.checked = !!m.autostart;
  if (el.swBall && typeof m.ball === 'boolean') el.swBall.checked = m.ball;
  if (el.setDataPath && m.dataFile) el.setDataPath.textContent = m.dataFile;
  if (el.setVersion && m.version) {
    state.version = m.version;
    el.setVersion.textContent = 'v' + m.version;
  }
}

/* ------------------------------------------------------------
   15. 导入导出
   ------------------------------------------------------------ */
function download(name, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 400);
}

function exportJson() {
  if (!state.notes.length) return toast('没有可导出的笔记', 'warn');
  const data = { app: 'memo', version: 1, exportedAt: new Date().toISOString(), notes: state.notes };
  const d = new Date();
  download(`备忘录备份_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}.json`,
    JSON.stringify(data, null, 2), 'application/json;charset=utf-8');
  toast(`已导出 ${state.notes.length} 条笔记`, 'ok');
}

function exportMarkdown(note) {
  const n = note || getNote(state.activeId);
  if (!n) return toast('请先选择一条笔记', 'warn');
  const title = (n.title.trim() || '无标题').replace(/[\\/:*?"<>|]/g, '_');
  const tags = allTagsOf(n);
  const head = `# ${n.title.trim() || '无标题'}\n\n` +
    `> 创建：${fmtFull(n.createdAt)}　|　更新：${fmtFull(n.updatedAt)}` +
    (tags.length ? `　|　标签：${tags.map(t => '#' + t).join(' ')}` : '') + '\n\n---\n\n';
  const safe = n.content.replace(/^#\s+/m, '## ');
  download(`${title}.md`, head + safe, 'text/markdown;charset=utf-8');
  toast('已导出 Markdown', 'ok');
}

function exportAllMarkdown() {
  if (!state.notes.length) return toast('没有可导出的笔记', 'warn');
  const sorted = sortNotes(state.notes);
  const body = sorted.map(n =>
    `# ${n.title.trim() || '无标题'}\n\n> 更新于 ${fmtFull(n.updatedAt)}\n\n${n.content}\n\n---\n`
  ).join('\n');
  const d = new Date();
  download(`备忘录合集_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}.md`,
    body, 'text/markdown;charset=utf-8');
  toast(`已导出 ${sorted.length} 条笔记`, 'ok');
}

function importJson(file) {
  const reader = new FileReader();
  reader.onload = async () => {
    let data;
    try { data = JSON.parse(reader.result); }
    catch { return toast('文件格式错误，无法解析', 'err'); }
    const incoming = Array.isArray(data) ? data : data.notes;
    if (!Array.isArray(incoming)) return toast('未找到笔记数据', 'err');

    const ok = await confirmDialog({
      title: '导入备份',
      text: `即将合并 ${incoming.length} 条笔记到当前数据（同 ID 会覆盖），是否继续？`,
      okText: '导入',
      danger: false,
    });
    if (!ok) return;

    let added = 0, updated = 0;
    incoming.forEach(raw => {
      if (!raw || typeof raw !== 'object') return;
      const n = normalizeNote(raw);
      const at = state.notes.findIndex(x => x.id === n.id);
      if (at >= 0) { state.notes[at] = n; updated++; } else { state.notes.push(n); added++; }
    });
    persist.cancel();
    commit();
    renderList(); renderTags(); renderEditor();
    toast(`导入完成：新增 ${added}，覆盖 ${updated}`, 'ok', 2800);
  };
  reader.onerror = () => toast('读取文件失败', 'err');
  reader.readAsText(file, 'utf-8');
}

/* ------------------------------------------------------------
   16. 事件绑定
   ------------------------------------------------------------ */
// 顶部
$('#btnNew').addEventListener('click', newNote);
$('#btnNewEmpty').addEventListener('click', newNote);
$('#btnNewBig').addEventListener('click', newNote);
$('#btnImportBig').addEventListener('click', () => el.fileInput.click());
el.btnDrawer.addEventListener('click', openDrawer);
el.scrim.addEventListener('click', () => { closeDrawer(); hidePopMenus(); });

// 搜索
// 搜索（防抖：笔记多时不必每敲一个字就重建整个列表）
const doSearch = debounce(() => renderList(), 120);
el.search.addEventListener('input', e => {
  state.query = e.target.value;
  el.btnClearSearch.hidden = !e.target.value;
  flushDoneMoves(false);     // 开始搜索也算离开当前分类
  doSearch();
});
el.btnClearSearch.addEventListener('click', () => {
  el.search.value = '';
  state.query = '';
  el.btnClearSearch.hidden = true;
  flushDoneMoves(false);
  renderList();
  el.search.focus();
});
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    el.search.focus();
    el.search.select();
  }
});

// 过滤
el.filterBar.addEventListener('click', e => {
  const btn = e.target.closest('.chip');
  if (!btn) return;
  flushDoneMoves(false);     // 换分类本身就是一次「退出」
  state.filter = btn.dataset.filter;
  $$('.chip').forEach(c => c.classList.toggle('is-active', c === btn));
  renderList();
  renderTags();
});

// 标签条
el.tagStrip.addEventListener('click', e => {
  const btn = e.target.closest('.tag-chip');
  if (!btn) return;
  flushDoneMoves(false);
  const t = btn.dataset.tag;
  state.tag = state.tag === t ? null : t;
  renderTags();
  renderList();
});

// 列表
el.noteList.addEventListener('click', e => {
  let li = e.target.closest('.note-item');
  if (!li) {
    /*
     * 兜底：如果按下和松开之间卡片被重建过（换分类、回收空稿……），
     * 浏览器会把 click 派发到列表容器上，这里按坐标把那一下要找的卡片找回来，
     * 免得出现「点了没反应」。
     */
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    li = hit && hit.closest ? hit.closest('.note-item') : null;
    if (!li || !el.noteList.contains(li)) return;
  }
  const id = li.dataset.id;
  const more = e.target.closest('.ni-more');
  if (more) {
    e.stopPropagation();
    openItemMenu(id, more);
    return;
  }
  hidePopMenus();
  selectNote(id);
});
el.noteList.addEventListener('contextmenu', e => {
  const li = e.target.closest('.note-item');
  if (!li) return;
  e.preventDefault();
  openItemMenu(li.dataset.id, li, true);
});

// 编辑器输入
el.titleInput.addEventListener('input', onEdit);
el.bodyInput.addEventListener('input', onEdit);
el.titleInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); el.bodyInput.focus(); }
});
el.titleInput.addEventListener('blur', () => {
  doSave.flush();
  /*
   * 这里以前是 renderList()——整列重画。
   * 而 blur 是在 pointerdown 时同步触发的：用户点另一张卡片 → 标题失焦 →
   * 整列重建 → 鼠标下面的节点被替换掉 → 浏览器随后派发的 click 落到列表容器上，
   * 于是一下「点了没反应、还停在原地」，那一下重建也就是看到的闪。
   * 现在只刷当前这张卡片，别的一概不动。
   */
  if (state.activeId) patchItem(state.activeId);
  renderTags();
});
el.bodyInput.addEventListener('blur', () => doSave.flush());

// 编辑器操作
el.btnPin.addEventListener('click', () => togglePin(state.activeId));
el.btnPreview.addEventListener('click', () => setPreview(!state.preview, { toast: true }));
$('#btnExport').addEventListener('click', () => exportMarkdown());
$('#btnDelete').addEventListener('click', () => removeNote(state.activeId));

// 待办 / 截止时间 / 完成
el.btnTodo.addEventListener('click', () => toggleTodo(state.activeId));
el.btnDue.addEventListener('click', e => {
  e.stopPropagation();
  if (el.duePanel.hidden) openDuePanel(); else closeDuePanel();
});
el.btnDone.addEventListener('click', () => toggleDone(state.activeId));
el.dueOk.addEventListener('click', () => {
  const ts = combineDateTime(el.dueDate.value, el.dueTime.value);
  if (!ts) { toast('请选择一个日期', 'warn', 1600); return; }
  setDue(ts);
});
el.dueClear.addEventListener('click', () => setDue(null));
el.duePanel.addEventListener('click', e => {
  e.stopPropagation();
  const q = e.target.closest('[data-quick]');
  if (q) applyQuickDue(q.dataset.quick);
});
document.addEventListener('click', e => {
  if (!el.duePanel.hidden && !e.target.closest('#duePanel') && !e.target.closest('#btnDue')) {
    closeDuePanel();
  }
});
window.addEventListener('resize', () => closeDuePanel());

// 标签编辑（事件委托，因为 chip 会随渲染重建）
el.metaTags.addEventListener('click', e => {
  const rm = e.target.closest('[data-remove-tag]');
  if (rm) { removeTag(rm.dataset.removeTag); return; }
  const sug = e.target.closest('[data-suggest]');
  if (sug) { commitTag(sug.dataset.suggest); return; }
  if (e.target.closest('#btnAddTag')) startTagInput();
});
el.metaTags.addEventListener('keydown', e => {
  if (e.target.id === 'tagInput' && e.key === 'Escape') e.stopPropagation();
});

// 启动概览页
el.dashEnter.addEventListener('click', hideDashboard);
el.dashSkip.addEventListener('click', hideDashboard);
el.dashboard.addEventListener('click', e => {
  const li = e.target.closest('.dc-list li[data-id]');
  if (!li) return;
  const id = li.dataset.id;
  hideDashboard();
  setTimeout(() => focusNote(id), 280);
});
document.addEventListener('keydown', e => {
  if (el.dashboard.hidden) return;
  if (e.target === el.dueDate || e.target === el.dueTime) return;
  // 忽略纯修饰键和功能键（避免 Alt+Tab / Ctrl+Shift+M 误关概览页）
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (/^(Shift|Control|Alt|Meta|CapsLock|Tab|F\d+|PrintScreen|NumLock|ScrollLock)$/.test(e.key)) return;
  e.preventDefault();
  hideDashboard();
}, true);

// 主题
el.btnTheme.addEventListener('click', () => {
  applyTheme(state.theme === 'dark' ? 'light' : 'dark');
  toast(state.theme === 'dark' ? '已切换到深色模式' : '已切换到浅色模式', 'info', 1400);
});

// 设置页
el.btnSettings.addEventListener('click', () => openSettings());
el.setClose.addEventListener('click', () => closeSettings());

// 帮助浮层（快捷键 / Markdown 语法）
el.btnHelp.addEventListener('click', () => openHelp('keys'));
el.btnSyntax.addEventListener('click', () => openHelp('md'));
$('#setHelp').addEventListener('click', () => openHelp('keys'));
el.helpTabs.addEventListener('click', e => {
  const b = e.target.closest('.help-tab');
  if (!b || b.dataset.help === helpTab) return;
  helpTab = b.dataset.help;
  renderHelp();
});
el.helpClose.addEventListener('click', closeHelp);
el.helpLayer.addEventListener('click', e => { if (e.target === el.helpLayer) closeHelp(); });
window.addEventListener('resize', () => { if (helpOpen()) moveHelpInk(); });

// 主题风格
el.segSkin.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b || b.dataset.val === state.skin) return;
  applySkin(b.dataset.val);
  toast('已切换到「' + SKINS[b.dataset.val].name + '」主题', 'ok', 1700);
});

// 明暗模式
el.segTheme.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b || b.dataset.val === state.theme) return;
  applyTheme(b.dataset.val);
});

// 悬浮球开关
el.swBall.addEventListener('change', () => {
  Native.post({ type: 'toggleBall' });
});

// 启动时显示概览
el.swDash.addEventListener('change', () => {
  Store.set(K_DASH, el.swDash.checked ? '1' : '0');
  toast(el.swDash.checked ? '启动时会先显示概览' : '启动时直接进入备忘录', 'info', 1800);
});

// 开机自启
el.swAutostart.addEventListener('change', () => {
  Native.post({ type: 'setAutostart', value: el.swAutostart.checked });
});

// 自定义用户名（边打边存，但防抖一下）
const saveUserName = debounce(() => {
  const v = el.setUser.value.trim().slice(0, 16);
  state.customUser = v;
  Store.set(K_USER, v);
  renderDashboard();
  updateCompanionBubble();
}, 320);
el.setUser.addEventListener('input', () => saveUserName());
el.setUser.addEventListener('blur', () => saveUserName.flush());

// 数据操作
el.setReveal.addEventListener('click', () => {
  if (Native.isDesktop) Native.post({ type: 'revealData' });
  else toast('浏览器模式下数据保存在浏览器本地存储中', 'info', 2600);
});
el.setImport.addEventListener('click', () => el.fileInput.click());
el.setExportJson.addEventListener('click', () => exportJson());
el.setExportMd.addEventListener('click', () => exportAllMarkdown());
el.setClear.addEventListener('click', async () => {
  const ok = await confirmDialog({
    title: '清空所有笔记？',
    text: `共 ${state.notes.length} 条笔记将被永久删除，建议先导出备份。`,
    okText: '全部清空',
  });
  if (!ok) return;
  state.notes = [];
  state.activeId = null;
  commit();
  renderList(); renderTags(); renderEditor();
  toast('已清空所有笔记', 'warn');
});

/* ------------------------------------------------------------
   12.1 长按拖动整理顺序
   ------------------------------------------------------------
   长按 340ms 激活；拖动时被拖项跟着走，组内其他项让位。
   置顶是独立的一档，所以拖动不会跨过置顶/非置顶的边界。
   ------------------------------------------------------------ */
let sortState = null;
let pressTimer = null;
let pressStart = null;
const LONG_PRESS_MS = 340;

function beginSort(li, startY) {
  if (state.filter === 'done') return;   // 已完成按完成时间排，不参与手动整理
  const items = $$('.note-item', el.noteList);
  if (items.length < 2) return;

  sortState = {
    li: li,
    startY: startY,
    items: items,
    // 存成普通对象：自动滚动时要按位移修正 top，DOMRect 的属性是只读的
    rects: items.map(x => {
      const r = x.getBoundingClientRect();
      return { top: r.top, height: r.height };
    }),
    from: items.indexOf(li),
    to: items.indexOf(li),
    moved: false,
    lastY: startY,
    lastClientY: startY,
    vel: 0,
    tilt: 0,
    slot: null,
    raf: 0,
  };

  /* 落位槽：一块虚线框，先在原地待命，真正拖起来之后才显形。
     它用 offsetTop 定位（布局坐标），滚动列表也不会算错。 */
  const slot = document.createElement('li');
  slot.className = 'sort-slot';
  slot.style.top = items[sortState.from].offsetTop + 'px';
  slot.style.height = li.offsetHeight + 'px';
  el.noteList.appendChild(slot);
  sortState.slot = slot;

  /* 被拖的卡片右下角挂一个「第几 / 共几」的小标签：
     卡片跟着手指走的时候，光看缝隙还是拿不准，数字最直接。 */
  const badge = document.createElement('span');
  badge.className = 'sort-badge';
  badge.textContent = (sortState.from + 1) + ' / ' + items.length;
  li.appendChild(badge);
  sortState.badge = badge;

  li.classList.add('is-sorting');
  el.noteList.classList.add('sorting');
  document.body.classList.add('is-sorting-list');
  try { if (navigator.vibrate) navigator.vibrate(12); } catch (e) {}

  // 贴边自动滚动：单独跑一条帧循环，不依赖 pointermove
  autoScrollStep();
}

/**
 * 拖着卡片贴住列表上下边缘时持续滚动。
 * 以前这段写在 pointermove 里——指针停着不动就一个事件都没有，
 * 于是「拖到最上 / 最底」时列表纹丝不动。现在改成帧循环。
 */
function autoScrollStep() {
  const s = sortState;
  if (!s) return;

  const box = el.noteList.getBoundingClientRect();
  const EDGE = 56;
  const y = s.lastClientY;
  let d = 0;
  if (y < box.top + EDGE) d = -Math.ceil(((box.top + EDGE - y) / EDGE) * 16);
  else if (y > box.bottom - EDGE) d = Math.ceil(((y - box.bottom + EDGE) / EDGE) * 16);

  if (d) {
    const before = el.noteList.scrollTop;
    el.noteList.scrollTop = before + d;
    const delta = el.noteList.scrollTop - before;
    if (delta) {
      s.startY -= delta;                          // 卡片视觉上跟着内容走
      s.rects.forEach(r => { r.top -= delta; });  // 落点判据同步
      moveSort(y);                                // 用同一个指针位置重算落点
    }
  }
  s.raf = requestAnimationFrame(autoScrollStep);
}

function moveSort(clientY) {
  const s = sortState;
  if (!s) return;

  s.lastClientY = clientY;

  const dy = clientY - s.startY;
  if (Math.abs(dy) > 3) s.moved = true;

  // 按移动速度做一点倾斜，看起来像真的被"拎"着甩
  s.vel = s.vel * 0.72 + (clientY - s.lastY) * 0.28;
  s.lastY = clientY;
  const targetTilt = Math.max(-2.2, Math.min(2.2, s.vel * 0.4));
  s.tilt += (targetTilt - s.tilt) * 0.35;

  const lift = s.moved ? 1.025 : 1;
  s.li.style.transform =
    `translateY(${dy}px) scale(${lift}) rotate(${s.tilt.toFixed(2)}deg)`;

  const me = getNote(s.li.dataset.id);
  if (!me) return;
  const myPinned = !!me.pinned;

  // 拖过了哪一项的中线，就插到那一项的位置
  let to = s.from;
  const midOf = i => s.rects[i].top + s.rects[i].height / 2;

  if (dy > 0) {
    for (let i = s.from + 1; i < s.items.length; i++) {
      const n = getNote(s.items[i].dataset.id);
      if (!n || !!n.pinned !== myPinned) break;   // 不跨置顶边界
      if (clientY > midOf(i)) to = i; else break;
    }
  } else if (dy < 0) {
    for (let i = s.from - 1; i >= 0; i--) {
      const n = getNote(s.items[i].dataset.id);
      if (!n || !!n.pinned !== myPinned) break;
      if (clientY < midOf(i)) to = i; else break;
    }
  }

  s.to = to;

  // 其他项让位
  const shift = s.rects[s.from].height + 4;   // 列表项之间还有 4px 间距
  s.items.forEach((item, i) => {
    if (i === s.from) return;
    let t = 0;
    if (s.from < to && i > s.from && i <= to) t = -shift;
    else if (s.from > to && i >= to && i < s.from) t = shift;
    item.style.transform = t ? `translateY(${t}px)` : '';
  });

  // 落位槽跟着目标位置走：拖起来之后才显形，让人一眼看出会落在哪
  if (s.slot) {
    const target = s.items[to] || s.li;
    s.slot.style.top = target.offsetTop + 'px';
    s.slot.style.height = s.li.offsetHeight + 'px';
    s.slot.classList.toggle('is-on', s.moved && to !== s.from);
  }
  if (s.badge) s.badge.textContent = (to + 1) + ' / ' + s.items.length;
}

function endSort(asClick) {
  const s = sortState;
  sortState = null;
  if (!s) return;

  if (s.raf) cancelAnimationFrame(s.raf);
  el.noteList.classList.remove('sorting');
  document.body.classList.remove('is-sorting-list');
  s.items.forEach(x => { x.style.transform = ''; });
  s.li.classList.remove('is-sorting');
  if (s.slot) { s.slot.remove(); s.slot = null; }
  if (s.badge) { s.badge.remove(); s.badge = null; }

  /*
   * 没真的拖动 = 一次「按得久了一点的点击」。
   * 这里千万不能再 renderList()：innerHTML 一清，鼠标下面的节点就没了，
   * 浏览器随后派发的 click 只能落到列表容器上，卡片节点找不到，
   * 表现就是「点了没反应、还停在原地」，中间那一闪也是重建列表造成的。
   */
  if (!s.moved) {
    if (asClick) selectNote(s.li.dataset.id);
    return;
  }
  if (s.to === s.from) return;

  const ids = s.items.map(x => x.dataset.id);
  const moved = ids.splice(s.from, 1)[0];
  ids.splice(s.to, 0, moved);

  // 按新顺序重新编号
  ids.forEach((id, i) => {
    const n = getNote(id);
    if (n) n.order = i;
  });

  commit();

  // 直接把卡片挪到新位置——复用节点，不重建，落位时就不会闪
  ids.forEach(id => {
    const li = el.noteList.querySelector(`.note-item[data-id="${id}"]`);
    if (li) el.noteList.appendChild(li);
  });

  // 落位时给它一下小回弹，能看清"放到哪了"
  const dropped = el.noteList.querySelector(`.note-item[data-id="${moved}"]`);
  if (dropped) {
    dropped.classList.add('just-dropped');
    setTimeout(() => dropped.classList.remove('just-dropped'), 420);
  }

  toast('已调整顺序', 'ok', 1200);
}

function cancelSort() {
  clearTimeout(pressTimer);
  pressTimer = null;
  pressStart = null;
  if (sortState) endSort();
}

el.noteList.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  const li = e.target.closest('.note-item');
  if (!li) return;
  if (e.target.closest('.ni-more')) return;   // 那个是菜单按钮

  pressStart = { x: e.clientX, y: e.clientY, li: li };
  clearTimeout(pressTimer);
  pressTimer = setTimeout(() => {
    if (!pressStart) return;
    beginSort(pressStart.li, pressStart.y);
    pressStart = null;
  }, LONG_PRESS_MS);
});

document.addEventListener('pointermove', e => {
  if (pressStart) {
    // 先滑了就不算长按，交给列表正常滚动
    if (Math.abs(e.clientY - pressStart.y) > 8 || Math.abs(e.clientX - pressStart.x) > 8) {
      cancelSort();
    }
    return;
  }
  if (sortState) {
    moveSort(e.clientY);
    e.preventDefault();
  }
}, { passive: false });

document.addEventListener('pointerup', () => {
  if (pressStart) cancelSort();
  // 只有「真的松手」才可能在没拖动的情况下按点击处理；滚动中断的不算
  if (sortState) endSort(true);
});
document.addEventListener('pointercancel', () => cancelSort());
// 注意：这里原来有个「列表一滚动就 endSort()」的监听。
// 拖动时列表本来就会自己滚（上面那条帧循环），那个监听会把拖动当场掐断，
// 也就是「拖到最上/最底时滑动条不动」的一半原因。滚动只关弹层，不动拖动。

// 行内菜单
el.itemMenu.addEventListener('click', async e => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const id = state.itemMenuId;
  hidePopMenus();
  if (!id) return;
  const n = getNote(id);
  if (!n) return;
  const act = btn.dataset.act;
  if (act === 'done') toggleDone(id);
  else if (act === 'pin') togglePin(id);
  else if (act === 'duplicate') {
    const copy = createNote({
      title: n.title + ' 副本',
      content: n.content,
      tags: (n.tags || []).slice(),
      todo: !!n.todo,
      due: n.due,
      pinned: false,
    });
    renderList(); renderTags();
    toast('已创建副本', 'ok', 1500);
  } else if (act === 'copy') {
    try { await navigator.clipboard.writeText(n.content); toast('正文已复制', 'ok', 1500); }
    catch { toast('复制失败，请手动选择', 'err'); }
  } else if (act === 'remove') removeNote(id);
});

// 文件导入
el.fileInput.addEventListener('change', e => {
  const f = e.target.files[0];
  if (f) importJson(f);
  e.target.value = '';
});

// 点击空白关闭弹层
document.addEventListener('click', e => {
  if (!e.target.closest('.pop-menu') && !e.target.closest('.ni-more')) {
    hidePopMenus();
  }
});
window.addEventListener('resize', hidePopMenus);
el.noteList.addEventListener('scroll', hidePopMenus, { passive: true });

// 弹窗
el.modalOk.addEventListener('click', () => closeModal(true));
el.modalCancel.addEventListener('click', () => closeModal(false));
el.modalLayer.addEventListener('click', e => { if (e.target === el.modalLayer) closeModal(false); });

/* ------------------------------------------------------------
   17. 弹层定位
   ------------------------------------------------------------ */
let openMenu = null;
function togglePopMenu(menu, anchor, { align = 'down' } = {}) {
  if (openMenu === menu) return hidePopMenus();
  hidePopMenus();
  const r = anchor.getBoundingClientRect();
  menu.hidden = false;
  menu.style.visibility = 'hidden';
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  let left = r.left, top = align === 'up' ? r.top - mh - 8 : r.bottom + 8;
  left = Math.min(left, window.innerWidth - mw - 12);
  left = Math.max(12, left);
  if (top + mh > window.innerHeight - 12) top = Math.max(12, r.top - mh - 8);
  if (top < 12) top = 12;
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
  menu.style.visibility = '';
  menu.style.animation = 'none';
  void menu.offsetWidth;
  menu.style.animation = 'menuIn .22s var(--ease-out) both';
  openMenu = menu;
  el.scrim.classList.toggle('show', window.innerWidth <= 820);
}

function openItemMenu(id, anchor, fromContext = false) {
  state.itemMenuId = id;
  const n = getNote(id);
  if (!n) return;
  $$('#itemMenu button').forEach(b => {
    if (b.dataset.act === 'pin') b.textContent = n.pinned ? '取消置顶' : '置顶';
    if (b.dataset.act === 'done') {
      b.textContent = n.done ? '取消完成' : '标记完成';
      b.disabled = !isTodo(n);      // 不是待办的没法勾完成
    }
  });
  hidePopMenus();
  const r = anchor.getBoundingClientRect();
  el.itemMenu.hidden = false;
  el.itemMenu.style.visibility = 'hidden';
  const mw = el.itemMenu.offsetWidth, mh = el.itemMenu.offsetHeight;
  let left = fromContext ? r.left : r.right - mw;
  let top = fromContext ? r.top : r.bottom + 6;
  left = Math.max(12, Math.min(left, window.innerWidth - mw - 12));
  if (top + mh > window.innerHeight - 12) top = Math.max(12, top - mh - (fromContext ? 0 : 42));
  el.itemMenu.style.left = left + 'px';
  el.itemMenu.style.top = top + 'px';
  el.itemMenu.style.visibility = '';
  el.itemMenu.style.animation = 'none';
  void el.itemMenu.offsetWidth;
  el.itemMenu.style.animation = 'menuIn .22s var(--ease-out) both';
  openMenu = el.itemMenu;
}

function hidePopMenus() {
  el.itemMenu.hidden = true;
  openMenu = null;
  if (!el.sidebar.classList.contains('open')) el.scrim.classList.remove('show');
}

/* ------------------------------------------------------------
   18. 置顶
   ------------------------------------------------------------ */
function togglePin(id) {
  const n = getNote(id);
  if (!n) return;
  n.pinned = !n.pinned;
  n.updatedAt = Date.now();
  commit();
  if (id === state.activeId) {
    el.btnPin.classList.toggle('is-on', n.pinned);
    renderMeta(n);
  }
  renderList();
  toast(n.pinned ? '已置顶' : '已取消置顶', 'ok', 1300);
}

document.addEventListener('keydown', e => {
  // ↑ / ↓ 在笔记之间切换（焦点不在输入框里时）
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') &&
      !e.ctrlKey && !e.metaKey && !e.altKey) {
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;
    if (!el.dashboard.hidden || settingsOpen || helpOpen() || !el.modalLayer.hidden) return;

    const list = visibleNotes();
    if (list.length < 2) return;
    const at = list.findIndex(n => n.id === state.activeId);
    const next = e.key === 'ArrowDown'
      ? Math.min(list.length - 1, at + 1)
      : Math.max(0, at - 1);
    if (next === at) return;
    e.preventDefault();
    selectNote(list[next].id);
  }
});

/* ------------------------------------------------------------
   19.1 全局快捷键
   ------------------------------------------------------------ */
document.addEventListener('keydown', e => {
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  const inEditor = e.target === el.bodyInput || e.target === el.titleInput;

  if (e.key === 'Escape') {
    if (helpOpen()) return closeHelp();
    if (!el.modalLayer.hidden) return closeModal(false);
    if (settingsOpen) return closeSettings();
    if (!el.duePanel.hidden) return closeDuePanel();
    if (openMenu) return hidePopMenus();
    if (el.sidebar.classList.contains('open')) return closeDrawer();
    if (el.search.value) {
      el.search.value = ''; state.query = ''; el.btnClearSearch.hidden = true; renderList();
    }
    return;
  }
  // F1 / Ctrl + / 打开帮助
  if (e.key === 'F1' || (mod && (e.key === '/' || e.key === '?'))) {
    e.preventDefault();
    if (helpOpen()) closeHelp(); else openHelp();
    return;
  }
  if (!mod) return;

  switch (key) {
    case 'n': e.preventDefault(); newNote(); break;
    case 's':
      e.preventDefault();
      doSave.flush();
      commit();
      setSaveState('saved');
      toast('已保存', 'ok', 1200);
      break;
    case 'e': e.preventDefault(); setPreview(!state.preview, { toast: true }); break;
    case 'p': e.preventDefault(); if (state.activeId) togglePin(state.activeId); break;
    case 'd': e.preventDefault(); if (state.activeId) toggleDone(state.activeId); break;
    case 'j': e.preventDefault(); applyTheme(state.theme === 'dark' ? 'light' : 'dark'); break;
    case ',': e.preventDefault(); settingsOpen ? closeSettings() : openSettings(); break;
    case 'delete':
      if (state.activeId) { e.preventDefault(); removeNote(state.activeId); }
      break;
    case 'b':
      if (inEditor) { e.preventDefault(); wrapSelection('**', '**'); }
      break;
    case 'i':
      if (inEditor) { e.preventDefault(); wrapSelection('*', '*'); }
      break;
    case 'k':
      if (inEditor) { e.preventDefault(); wrapSelection('[', '](url)'); }
      break;
    default: break;
  }
});

function wrapSelection(before, after) {
  const ta = el.bodyInput;
  if (document.activeElement !== ta) return;
  const s = ta.selectionStart, e2 = ta.selectionEnd;
  const val = ta.value;
  const sel = val.slice(s, e2) || '文本';
  ta.value = val.slice(0, s) + before + sel + after + val.slice(e2);
  ta.focus();
  ta.setSelectionRange(s + before.length, s + before.length + sel.length);
  onEdit();
}

/* ------------------------------------------------------------
   20. 启动
   ------------------------------------------------------------ */
function seedIfEmpty() {
  if (state.notes.length) return;
  const now = Date.now();

  const tonight = new Date();
  tonight.setHours(23, 59, 0, 0);

  state.notes = [
    normalizeNote({
      id: uid(),
      title: '欢迎使用备忘录 ✨',
      content: `这是一个轻量、零依赖的桌面笔记应用——所有数据都以 JSON 文件保存在你自己的电脑上。

## 你可以做什么

- **实时自动保存**：输入即保存，右上角会显示状态
- **Markdown 预览**：按 \`Ctrl + E\` 在编辑与预览间切换
- **标签**：点标题下方的「＋ 标签」手动添加，正文里写的 # 号不会被系统当成标签
- **待办与截止时间**：点标题下方的「标记为待办」，设了截止时间也会自动算作待办
- **已完成归类**：勾上完成后卡片先变暗，退出这条笔记时才收进「已完成」
- **快捷悬浮面板**：按 \`Ctrl + Shift + M\` 随时呼出，查看和复制笔记
- **全文搜索**：按 \`Ctrl + F\`

## 常用快捷键

| 快捷键 | 作用 |
| --- | --- |
| \`Ctrl + N\` | 新建笔记 |
| \`Ctrl + S\` | 立即保存 |
| \`Ctrl + E\` | 切换预览 |
| \`Ctrl + P\` | 置顶笔记 |
| \`Ctrl + D\` | 标记完成 |
| \`Ctrl + J\` | 切换主题 |
| \`Ctrl + Shift + M\` | 呼出悬浮面板 |

> 启动时的概览页会汇总「今日待办」「剩余待办」和「已过期」任务。

点击左侧的 **+** 按钮开始你的第一条笔记吧。`,
      pinned: true,
      tags: ['指南'],
      createdAt: now,
      updatedAt: now,
    }),

    normalizeNote({
      id: uid(),
      title: '试试待办功能',
      content: `给这条笔记设一个截止时间，它就会出现在启动概览页的「今日待办」里。

- [x] 打开概览页看看汇总
- [ ] 点标题下方的「截止日期」改个时间
- [ ] 按 \`Ctrl + Shift + M\` 呼出悬浮面板
- [ ] 在悬浮面板里直接勾选完成

\`\`\`js
// Markdown 代码块也能正常渲染
const note = { title: '你好', tags: ['待办'] };
console.log(note);
\`\`\``,
      tags: ['待办'],
      due: tonight.getTime(),
      createdAt: now - 3600000,
      updatedAt: now - 1800000,
    }),
  ];
  Store.save(state.notes);
}

/* ------------------------------------------------------------
   20. 启动概览页（伪登录）
   ------------------------------------------------------------ */
function greetWord() {
  const h = new Date().getHours();
  if (h < 5) return '夜深了';
  if (h < 11) return '早上好';
  if (h < 13) return '中午好';
  if (h < 18) return '下午好';
  return '晚上好';
}

/** 把待办分成 已过期 / 今日 / 剩余（未过期）三组 */
function dashBuckets() {
  const now = Date.now();
  const today = startOfDay(now);
  const tomorrow = today + DAY_MS;
  const open = state.notes.filter(n => isTodo(n) && !n.done);
  const isOverdue = n => n.due != null && n.due < now;

  return {
    overdue: sortByDue(open.filter(isOverdue)),
    today: sortByDue(open.filter(n => n.due != null && n.due >= now && n.due < tomorrow)),
    // 剩余待办：还没过期的（含今天、将来，以及没设截止时间的）
    upcoming: sortByDue(open.filter(n => !isOverdue(n))),
  };
}

function animateCount(node, target) {
  const t0 = performance.now();
  const dur = 640;
  function tick(t) {
    const p = Math.min(1, (t - t0) / dur);
    node.textContent = Math.round(target * (1 - Math.pow(1 - p, 3)));
    if (p < 1) requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

function dashListHtml(items, kind) {
  if (!items.length) {
    const msg = kind === 'overdue' ? '没有过期任务，很棒 ✨'
      : kind === 'today' ? '今天没有待办 🎉'
      : '暂无待办事项';
    return `<li class="dc-empty">${msg}</li>`;
  }
  return items.slice(0, 14).map((n, i) => {
    const ds = dueState(n);
    const overdue = ds && ds.cls === 'is-overdue';
    return `<li data-id="${n.id}" class="${overdue ? 'is-overdue' : ''}" style="animation-delay:${i * 28}ms">` +
      '<span class="dc-dot"></span>' +
      `<span class="dc-title">${escHtml(n.title.trim() || '无标题')}</span>` +
      `<span class="dc-when">${escHtml(ds ? ds.text : '无期限')}</span>` +
      '</li>';
  }).join('');
}

function renderDashboard() {
  const b = dashBuckets();

  el.dcToday.innerHTML = dashListHtml(b.today, 'today');
  el.dcTodo.innerHTML = dashListHtml(b.upcoming, 'upcoming');
  el.dcOverdue.innerHTML = dashListHtml(b.overdue, 'overdue');

  animateCount(el.dcTodayCount, b.today.length);
  animateCount(el.dcTodoCount, b.upcoming.length);
  animateCount(el.dcOverdueCount, b.overdue.length);

  el.dashGreeting.textContent = state.userName || state.customUser
    ? `${greetWord()}，${state.customUser || state.userName}`
    : `${greetWord()}，欢迎回来`;

  const d = new Date();
  const w = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][d.getDay()];
  el.dashDate.textContent =
    `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日　${w}`;
}

function showDashboard() {
  discardBlankDraft(state.activeId);   // 进概览页 = 离开当前备忘录，空稿销毁
  flushDoneMoves(false);
  el.dashboard.hidden = false;
  el.dashboard.classList.remove('closing');
  renderDashboard();
  document.body.classList.add('dash-open');
}

function hideDashboard() {
  if (el.dashboard.hidden || el.dashboard.classList.contains('closing')) return;
  el.dashboard.classList.add('closing');
  document.body.classList.remove('dash-open');
  setTimeout(() => {
    el.dashboard.hidden = true;
    el.dashboard.classList.remove('closing');
  }, 440);
}

const dashboardEnabled = () => Store.get(K_DASH) !== '0';

/** 切到某条笔记：清掉可能挡路的过滤条件 */
function focusNote(id) {
  const target = getNote(id);
  if (!target) return;
  if (state.activeId !== id) discardBlankDraft(state.activeId, { noRender: true });
  flushDoneMoves(false);
  doSave.flush();
  state.query = '';
  state.tag = null;
  // 已完成的那条在「全部」里看不到，直接落到对应的分类
  state.filter = target.done ? 'done' : 'all';
  el.search.value = '';
  el.btnClearSearch.hidden = true;
  $$('.chip').forEach(c => c.classList.toggle('is-active', c.dataset.filter === state.filter));

  state.activeId = id;
  renderList();
  renderTags();
  renderEditor();

  const li = el.noteList.querySelector(`.note-item[data-id="${id}"]`);
  if (li) li.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/* ------------------------------------------------------------
   21. 桌面宿主集成
   ------------------------------------------------------------ */
const scheduleDragRegion = debounce(() => reportDragRegion(), 50);

function reportDragRegion() {
  if (!Native.isDesktop || !el.tbDrag) return;
  const r = el.tbDrag.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  Native.post({
    type: 'dragRegion',
    rect: [
      Math.round(r.left * dpr), Math.round(r.top * dpr),
      Math.round(r.width * dpr), Math.round(r.height * dpr),
    ],
  });
}

function setupDesktop() {
  if (!Native.isDesktop) return;

  el.winMin.addEventListener('click', () => Native.post({ type: 'win', action: 'min' }));
  el.winMax.addEventListener('click', () => Native.post({ type: 'win', action: 'max' }));
  // 主窗口收进悬浮窗：收之前先把改动落盘，别丢字
  el.winFloat.addEventListener('click', () => {
    doSave.flush();
    commit();
    Native.post({ type: 'win', action: 'toFloat' });
  });
  el.winClose.addEventListener('click', () => {
    doSave.flush();
    Native.post({ type: 'win', action: 'close' });
  });

  Native.on(m => {
    if (m.type === 'saved') {
      if (m.ok === false) {
        lastSaveOk = false;
        toast('保存到文件失败：' + (m.error || '未知错误'), 'err', 4200);
      } else {
        lastSaveOk = true;
      }
    } else if (m.type === 'winstate') {
      const max = !!m.maximized;
      document.body.classList.toggle('maximized', max);
      el.maxRect.setAttribute('x', max ? '7.5' : '5.5');
      el.maxRect.setAttribute('y', max ? '7.5' : '5.5');
      el.maxRect.setAttribute('width', max ? '9' : '13');
      el.maxRect.setAttribute('height', max ? '9' : '13');
      el.winMax.title = max ? '还原' : '最大化';
      scheduleDragRegion();
    } else if (m.type === 'notes' && m.where) {
      dataLocation = m.where;
      if (el.setDataPath) el.setDataPath.textContent = m.where;
    } else if (m.type === 'settings') {
      syncHostSettings(m);
    } else if (m.type === 'provideFloatData') {
      pushFloatData();
    } else if (m.type === 'floatIntent') {
      handleFloatIntent(m);
    } else if (m.type === 'ballState') {
      // 宿主侧状态是权威，回到设置页时以它为准
      if (el.swBall) el.swBall.checked = !!m.enabled;
    }
  });

  window.addEventListener('resize', scheduleDragRegion);
  if (window.ResizeObserver) {
    try { new ResizeObserver(scheduleDragRegion).observe(el.tbDrag); } catch (e) {}
  }
  scheduleDragRegion();
  setTimeout(reportDragRegion, 120);

  // 标题栏拖动 + 双击最大化
  bindDragRegion(el.tbDrag, () => Native.post({ type: 'win', action: 'max' }));
  // 边缘拖拽改窗口大小
  bindResizeHandles();
}

/* ------------------------------------------------------------
   21.1 悬浮窗数据桥
   ------------------------------------------------------------ */
function pushFloatData() {
  if (!Native.isDesktop) return;
  Native.post({
    type: 'floatData',
    notes: state.notes,
    theme: state.theme,
    skin: state.skin,
    user: state.userName || '',
  });
}

function handleFloatIntent(m) {
  const n = m.id ? getNote(m.id) : null;

  switch (m.action) {
    case 'toggleDone':
      if (!n) return;
      doSave.cancel();
      markDone(n.id, !n.done);
      setSaveState('saved');
      break;

    case 'openNote':
      if (!n) return;
      focusNote(n.id);
      Native.post({ type: 'win', action: 'focus' });
      break;

    // 面板里离开了这条笔记（返回列表 / 换一条），空白草稿该销毁就销毁
    case 'leftNote':
      discardBlankDraft(m.id || (n && n.id));
      break;

    case 'create': {
      // 面板现在是只读的：新建直接在主窗口做，并把它叫到前面
      hideDashboard();
      newNote();
      Native.post({ type: 'win', action: 'focus' });
      // 主窗口可能还在托盘里，等它真的显示出来再把光标放到标题上
      setTimeout(() => { try { el.titleInput.focus(); } catch (e) {} }, 200);
      break;
    }
  }
}

/* ------------------------------------------------------------
   22. 启动
   ------------------------------------------------------------ */
async function loadNotes() {
  if (!Native.isDesktop) return Store.load();

  const reply = await Native.request('load', 'notes');
  if (!reply) return null;

  if (reply.user) state.userName = String(reply.user);

  if (Array.isArray(reply.data)) return reply.data;
  if (typeof reply.data === 'string') {
    try { const p = JSON.parse(reply.data); if (Array.isArray(p)) return p; } catch (e) {}
  }
  return [];
}

async function init() {
  // 主题：优先读取用户选择，否则跟随系统
  const saved = Store.get(K_THEME);
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  applyTheme(saved || (prefersDark ? 'dark' : 'light'), false);

  // 主题风格（配色 + 角色元素），与明暗模式独立
  applySkin(state.skin, false);

  setupDesktop();

  let notes = await loadNotes();
  if (notes === null) {
    // 读取数据文件失败时，退回浏览器缓存，尽量避免数据丢失
    try {
      const raw = localStorage.getItem(K_NOTES);
      notes = raw ? JSON.parse(raw) : [];
      if (notes.length) toast('未能读取数据文件，已载入本地缓存的数据', 'warn', 4200);
    } catch (e) { notes = []; }
  }
  state.notes = (Array.isArray(notes) ? notes : []).map(normalizeNote);
  migrateOrder();

  seedIfEmpty();

  // 打开时优先亮一条还没完成的，实在没有了再退回已完成的那条
  const ordered = sortNotes(state.notes);
  const first = ordered.find(n => !n.done) || ordered[0];
  state.activeId = first ? first.id : null;

  setPreview(state.preview, {});
  el.btnClearSearch.hidden = true;
  renderList();
  renderTags();
  renderEditor();
  syncSkinMenu();

  if (dashboardEnabled()) showDashboard();

  if (memFallback) {
    toast('浏览器禁用了本地存储，本次修改不会保留', 'err', 5000);
  }

  // 定时刷新相对时间
  setInterval(() => {
    if (document.hidden) return;
    $$('.note-item').forEach(li => {
      const n = getNote(li.dataset.id);
      if (n) li.querySelector('.ni-time').textContent = fmtTime(n.updatedAt);
    });
  }, 60000);

  // 关闭前落盘
  window.addEventListener('beforeunload', () => {
    doSave.cancel();
    leaveTimers.forEach(t => clearTimeout(t));
    pendingMove.clear();
    // 空白草稿本来就不在 persistableNotes() 里，关掉程序也不会留下「无标题」
    Store.save(persistableNotes());
  });

  // 程序失去焦点（切走 / 收到托盘）= 离开了这条备忘录，该搬的就搬
  window.addEventListener('blur', () => {
    if (document.hidden) return;
    setTimeout(() => { if (!document.hasFocus()) flushDoneMoves(); }, 140);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushDoneMoves();
  });
}

// 调试钩子（供截图 / 自动化验证调用）
window.__memoDebug = {
  hideDashboard, showDashboard, focusNote, toggleDone, toggleTodo, setDue,
  markDone, flushDoneMoves, settle: () => flushDoneMoves(false),
  renderDashboard, renderList, renderEditor,
  applySkin, applyTheme, openSettings, closeSettings,
  state, pendingMove,
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => { init(); });
} else {
  init();
}

})();
