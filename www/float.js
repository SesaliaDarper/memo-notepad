/* ============================================================
   备忘录 · 快捷悬浮面板逻辑
   ============================================================ */
(() => {
'use strict';

const ICON_CHECK_SM = '<svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7"/></svg>';
const ICON_COPY = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M15 9V6.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 6.5 15H9"/></svg>';

const el = {
  list: $('#flList'), search: $('#flSearch'), clear: $('#flClear'),
  ink: $('#flInk'), detail: $('#flDetail'), back: $('#flBack'),
  fdTitle: $('#fdTitle'), fdMeta: $('#fdMeta'), fdBody: $('#fdBody'),
  fdCheck: $('#fdCheck'), fdCheckLabel: $('#fdCheckLabel'),
  help: $('#flHelp'), helpClose: $('#flHelpClose'),
  helpKeys: $('#flHelpKeys'), helpMd: $('#flHelpMd'), deco: $('#flDeco'),
  fdCopyAll: $('#fdCopyAll'), fdCopyBody: $('#fdCopyBody'), fdOpen: $('#fdOpen'),
  count: $('#flCount'), footTip: $('#flFootTip'), toast: $('#flToast'), drag: $('#flDrag'),
  close: $('#flClose'), newBtn: $('#flNew'), more: $('#flMore'), menu: $('#flMenu'),
  pinItem: $('#flPinItem'), collapseBtn: $('#flCollapse'),
};

const state = {
  notes: [],
  tab: 'all',
  query: '',
  detailId: null,
  pinned: true,
  skin: 'simple',
};

/* ------------------------------------------------------------
   主题
   ------------------------------------------------------------ */
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme === 'dark' ? 'dark' : 'light';
}

function applySkin(skin) {
  state.skin = (skin === 'whale' || skin === 'gemini') ? skin : 'simple';
  document.documentElement.dataset.skin = state.skin;
  const assets = SKIN_ASSETS[state.skin] || SKIN_ASSETS.whale;
  const av = $('.fl-avatar');
  if (av) av.setAttribute('src', assets.logo);
  const dk = $('#flDeco img');
  if (dk) dk.setAttribute('src', assets.peek);
  const em = $('.fl-empty-mascot');
  if (em) em.setAttribute('src', assets.sit);
}

/* ------------------------------------------------------------
   轻提示
   ------------------------------------------------------------ */
let toastTimer = null;
function toast(msg) {
  el.toast.textContent = msg;
  el.toast.hidden = false;
  el.toast.classList.remove('out');
  el.toast.style.animation = 'none';
  void el.toast.offsetWidth;
  el.toast.style.animation = 'toastIn .34s var(--sp) both';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.toast.classList.add('out');
    setTimeout(() => { el.toast.hidden = true; }, 260);
  }, 1500);
}

/* ------------------------------------------------------------
   过滤与渲染
   ------------------------------------------------------------ */
function filtered() {
  const q = state.query.trim().toLowerCase();
  const inDone = state.tab === 'done';
  const list = state.notes.filter(n => {
    // 已完成的只出现在「已完成」，别的分类里不再露头
    if (inDone ? !n.done : !!n.done) return false;
    if (state.tab === 'todo' && !isTodo(n)) return false;
    if (state.tab === 'recent' && Date.now() - n.updatedAt > 7 * 86400000) return false;
    if (!q) return true;
    return (n.title + '\n' + n.content + '\n' + allTagsOf(n).join(' ')).toLowerCase().includes(q);
  });
  return inDone ? sortCompleted(list) : sortNotes(list);
}

function itemHtml(n, i) {
  const ds = dueState(n);
  const tags = allTagsOf(n).slice(0, 3);
  const excerpt = plainText(n.content).slice(0, 96) || '暂无内容';
  const isT = isTodo(n);
  const overdue = !!(isT && !n.done && n.due != null && n.due < Date.now());

  const cls = 'fl-item'
    + (isT ? ' is-todo' : '')
    + (n.done ? ' is-done' : '')
    + (overdue ? ' is-overdue' : '');

  const check = isT
    ? `<button class="fi-check${n.done ? ' is-on' : ''}" data-check="${n.id}" title="${n.done ? '标记未完成' : '标记完成'}">${ICON_CHECK_SM}</button>`
    : '<span class="fi-check" style="visibility:hidden"></span>';

  return `<li class="${cls}" data-id="${n.id}" style="--i:${Math.min(i, 12)}">
    <div class="fi-row">
      ${check}
      <span class="fi-title">${escHtml(n.title.trim() || '无标题')}</span>
      <button class="fi-copy" data-copy="${n.id}" title="复制正文">${ICON_COPY}</button>
    </div>
    <p class="fi-excerpt">${escHtml(excerpt)}</p>
    <div class="fi-foot">
      ${ds ? `<span class="fi-due ${ds.cls}">${escHtml(ds.text)}</span>`
           : (isT ? '<span class="fi-due is-plain">待办</span>' : '')}
      ${tags.length ? `<span class="fi-tags">${tags.map(t => `<span class="fi-tag">#${escHtml(t)}</span>`).join('')}</span>` : ''}
      <span class="fi-time">${fmtTime(n.updatedAt)}</span>
    </div>
  </li>`;
}

function render() {
  if (state.detailId) return renderDetail();

  el.detail.hidden = true;
  el.list.hidden = false;
  document.body.classList.remove('fl-detail-open');

  const list = filtered();
  el.count.textContent = list.length + (state.tab === 'done' ? ' 条已完成' : ' 条笔记');
  if (el.footTip) el.footTip.textContent = 'Ctrl + N 新建';

  // 卡片顺序没变就不重建 DOM，只把可能改过的文字刷一遍（否则每次数据推送都闪）
  const domIds = $$('.fl-item', el.list).map(x => x.dataset.id);
  if (list.length && domIds.length === list.length && list.every((n, i) => n.id === domIds[i])) {
    list.forEach(patchFloatItem);
    return;
  }

  if (!list.length) {
    const msg = state.query ? '没有匹配的笔记'
      : state.tab === 'todo' ? '没有进行中的待办'
      : state.tab === 'recent' ? '最近一周没有更新'
      : state.tab === 'done' ? '还没有完成的备忘录'
      : '点右上角的 ＋ 写一条';
    const assets = SKIN_ASSETS[state.skin] || SKIN_ASSETS.whale;
    el.list.innerHTML = `<li class="fl-empty">
      <img class="fl-empty-mascot skin-only" src="${assets.sit}" alt="">
      <span>${msg}</span>
      <button class="fl-empty-add" id="flNewEmpty">新建备忘录</button>
    </li>`;
    return;
  }

  el.list.innerHTML = list.map(itemHtml).join('');
  el.list.scrollTop = 0;
}

/**
 * 顺序没变时的就地刷新。
 * 主窗口每次 commit 都会推一份数据过来，以前这里整列 innerHTML 重建，
 * 每敲几个字面板就闪一下（卡片上还挂着入场动画）。现在只改文字。
 */
function patchFloatItem(n) {
  const li = el.list.querySelector('.fl-item[data-id="' + n.id + '"]');
  if (!li) return;
  const isT = isTodo(n);

  li.classList.toggle('is-todo', isT);
  li.classList.toggle('is-done', !!n.done);
  li.classList.toggle('is-overdue', !!(isT && !n.done && n.due != null && n.due < Date.now()));

  const title = li.querySelector('.fi-title');
  const t = n.title.trim() || '无标题';
  if (title.textContent !== t) title.textContent = t;

  const ex = li.querySelector('.fi-excerpt');
  const e = plainText(n.content).slice(0, 96) || '暂无内容';
  if (ex.textContent !== e) ex.textContent = e;

  const tm = li.querySelector('.fi-time');
  const tt = fmtTime(n.updatedAt);
  if (tm.textContent !== tt) tm.textContent = tt;

  const chk = li.querySelector('.fi-check');
  if (chk && isT) {
    chk.classList.toggle('is-on', !!n.done);
    chk.title = n.done ? '标记未完成' : '标记完成';
  }
}

/* ------------------------------------------------------------
   详情：只读预览
   ------------------------------------------------------------
   面板里不再提供编辑（不写文件、也不同步回主窗口），
   只做三件事：看、勾完成、复制。改内容请回主窗口。
   ------------------------------------------------------------ */
function renderDetail() {
  const n = state.notes.find(x => x.id === state.detailId);
  if (!n) { state.detailId = null; render(); return; }

  el.list.hidden = true;
  el.detail.hidden = false;
  document.body.classList.add('fl-detail-open');

  el.fdTitle.textContent = n.title.trim() || '无标题';

  // 待办勾选：一眼能看懂的复选框
  const isT = isTodo(n);
  el.fdCheck.hidden = !isT;
  if (isT) {
    el.fdCheck.classList.toggle('is-on', !!n.done);
    el.fdCheckLabel.textContent = n.done ? '已完成（点击取消）' : '标记为完成';
  }

  // 元信息
  const ds = dueState(n);
  const tags = allTagsOf(n);
  el.fdMeta.innerHTML =
    (ds ? `<span class="m-due ${ds.cls}">${escHtml(ds.text)}</span>`
        : (isT ? '<span class="m-due">无期限</span>' : '')) +
    tags.map(t => `<span class="m-tag">#${escHtml(t)}</span>`).join('') +
    `<span>更新于 ${fmtFull(n.updatedAt)}</span>`;

  // 只读预览
  el.fdBody.innerHTML = renderMarkdown(n.content);

  el.detail.scrollTop = 0;
  el.count.textContent = '查看内容';
  if (el.footTip) el.footTip.textContent = '只读 · 可复制';
}

/**
 * 离开详情页（返回列表 / 换标签 / 搜索 / Esc）。
 * 告诉主窗口「我离开这条了」——主窗口据此判断：这条要是新建后一个字都没写，
 * 就把它销毁。
 */
function leaveDetail(noRender) {
  const id = state.detailId;
  if (!id) return;
  state.detailId = null;
  if (Native.isDesktop) Native.post({ type: 'floatIntent', action: 'leftNote', id });
  if (!noRender) render();
}

/* ------------------------------------------------------------
   操作
   ------------------------------------------------------------ */
async function copyText(text, label) {
  if (!text) { toast('没有可复制的内容'); return; }
  try {
    await navigator.clipboard.writeText(text);
    toast(label + ' 已复制');
  } catch (e) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); toast(label + ' 已复制'); }
    catch (err) { toast('复制失败'); }
    ta.remove();
  }
}

function toggleDone(id) {
  const n = state.notes.find(x => x.id === id);
  if (!n || !isTodo(n)) return;
  n.done = !n.done;
  n.updatedAt = Date.now();
  Native.post({ type: 'floatIntent', action: 'toggleDone', id });
  toast(n.done ? '已完成 🎉' : '已恢复为待办');
  render();
}

/* ------------------------------------------------------------
   标签页指示器
   ------------------------------------------------------------ */
function moveInk() {
  const active = document.querySelector('.fl-tab.is-active');
  if (!active || !el.ink) return;
  const pr = active.parentElement.getBoundingClientRect();
  const ar = active.getBoundingClientRect();
  el.ink.style.width = ar.width + 'px';
  el.ink.style.transform = `translateX(${ar.left - pr.left}px)`;
}

/* ------------------------------------------------------------
   小抄：快捷键 + Markdown 语法
   ------------------------------------------------------------ */
function renderHelp() {
  if (el.helpKeys) el.helpKeys.innerHTML = helpKeysHtml();
  if (el.helpMd) el.helpMd.innerHTML = helpMdHtml();
}

function toggleHelp(force) {
  const show = force === undefined ? el.help.hidden : force;
  el.help.hidden = !show;
  if (show) {
    renderHelp();
    el.help.scrollTop = 0;
    el.help.style.animation = 'none';
    void el.help.offsetWidth;
    el.help.style.animation = 'menuIn .24s var(--ease-out) both';
  }
}

/* ------------------------------------------------------------
   顶部「更多」菜单
   ------------------------------------------------------------ */
function toggleMenu(force) {
  const show = force === undefined ? el.menu.hidden : force;
  el.menu.hidden = !show;
  el.more.classList.toggle('is-on', show);
  if (show) {
    el.menu.style.animation = 'none';
    void el.menu.offsetWidth;
    el.menu.style.animation = 'menuIn .2s var(--ease-out) both';
  }
}

/** 置顶开关：状态只在这里维护，菜单里用勾表示 */
function setPinned(on) {
  state.pinned = !!on;
  el.pinItem.classList.toggle('is-on', state.pinned);
  try { localStorage.setItem('memo.floatPinned', state.pinned ? '1' : '0'); } catch (e) {}
  Native.post({ type: 'pin', value: state.pinned });
  toast(state.pinned ? '窗口已置顶' : '已取消置顶');
}

/* ------------------------------------------------------------
   新建备忘录
   ------------------------------------------------------------
   面板现在是只读的，没法在这儿敲字，所以「新建」直接交给主窗口：
   让它建好一条、把主窗口叫到前面，用户在那儿开始写。
   ------------------------------------------------------------ */
function createNote() {
  toggleMenu(false);
  Native.post({ type: 'floatIntent', action: 'create' });
  Native.post({ type: 'openMain' });   // 宿主会把主窗口显示出来，面板自己收起
}

/* ------------------------------------------------------------
   展开 / 收起动画
   ------------------------------------------------------------ */
/** 从悬浮球的位置「长」出来 */
function playExpand(ox, oy) {
  const app = document.querySelector('.float-app');
  if (!app || !app.animate) return;
  try {
    app.style.transformOrigin = ox + '% ' + oy + '%';
    const anim = app.animate(
      [{ transform: 'scale(.12)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }],
      { duration: 290, easing: 'cubic-bezier(.34,1.32,.64,1)' }
    );
    anim.onfinish = () => { app.style.transformOrigin = 'center center'; };
  } catch (e) {}
}

/** 收回成悬浮球 */
function collapseToBall() {
  const app = document.querySelector('.float-app');
  try {
    if (app && app.animate) {
      app.animate(
        [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(.14)', opacity: 0 }],
        { duration: 190, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' }
      );
    }
  } catch (e) {}

  setTimeout(() => {
    Native.post({ type: 'collapse' });
    try {
      if (app && app.getAnimations) app.getAnimations().forEach(a => a.cancel());
      if (app) app.style.opacity = '';
    } catch (e) {}
  }, 175);
}

/* ------------------------------------------------------------
   拖动区域上报
   ------------------------------------------------------------ */
const reportDrag = debounce(() => {
  if (!Native.isDesktop || !el.drag) return;
  const r = el.drag.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  Native.post({
    type: 'dragRegion',
    rect: [r.left, r.top, r.width, r.height].map(v => Math.round(v * dpr)),
  });
}, 60);

/* ------------------------------------------------------------
   事件绑定
   ------------------------------------------------------------ */
function bind() {
  // 列表交互
  el.list.addEventListener('click', e => {
    const chk = e.target.closest('[data-check]');
    if (chk) { e.stopPropagation(); toggleDone(chk.dataset.check); return; }

    const cp = e.target.closest('[data-copy]');
    if (cp) {
      e.stopPropagation();
      const n = state.notes.find(x => x.id === cp.dataset.copy);
      if (n) {
        copyText(n.content, '正文');
        cp.classList.add('is-done');
        setTimeout(() => cp.classList.remove('is-done'), 900);
      }
      return;
    }

    const li = e.target.closest('.fl-item[data-id]');
    if (li) { state.detailId = li.dataset.id; render(); return; }

    if (e.target.closest('#flNewEmpty')) createNote();
  });

  // 详情
  el.back.addEventListener('click', () => leaveDetail());

  el.fdCheck.addEventListener('click', () => {
    if (state.detailId) toggleDone(state.detailId);
  });

  el.fdCopyAll.addEventListener('click', () => {
    const n = state.notes.find(x => x.id === state.detailId);
    if (!n) return;
    copyText((n.title.trim() || '无标题') + '\n\n' + n.content, '全部内容');
  });
  el.fdCopyBody.addEventListener('click', () => {
    const n = state.notes.find(x => x.id === state.detailId);
    if (n) copyText(n.content, '正文');
  });
  el.fdOpen.addEventListener('click', () => {
    if (state.detailId) Native.post({ type: 'floatIntent', action: 'openNote', id: state.detailId });
    else Native.post({ type: 'openMain' });
  });

  // 搜索
  el.search.addEventListener('input', () => {
    state.query = el.search.value;
    el.clear.hidden = !el.search.value;
    if (state.detailId) leaveDetail(true);
    render();
  });
  el.clear.addEventListener('click', () => {
    el.search.value = '';
    state.query = '';
    el.clear.hidden = true;
    render();
    el.search.focus();
  });

  // 标签页
  document.querySelectorAll('.fl-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.fl-tab').forEach(t => t.classList.toggle('is-active', t === tab));
      state.tab = tab.dataset.tab;
      if (state.detailId) leaveDetail(true);
      moveInk();
      render();
    });
  });

  // 窗口按钮
  el.newBtn.addEventListener('click', () => createNote());
  el.close.addEventListener('click', () => Native.post({ type: 'hide' }));
  el.collapseBtn.addEventListener('click', () => collapseToBall());

  // 「更多」菜单：以前挤在标题栏的四个图标都收进来了
  el.more.addEventListener('click', e => {
    e.stopPropagation();
    toggleMenu();
  });
  el.menu.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const act = b.dataset.act;
    toggleMenu(false);
    if (act === 'main') Native.post({ type: 'openMain' });
    else if (act === 'pin') setPinned(!state.pinned);
    else if (act === 'help') toggleHelp(true);
  });
  document.addEventListener('pointerdown', e => {
    if (el.menu.hidden) return;
    if (e.target.closest('#flMenu') || e.target.closest('#flMore')) return;
    toggleMenu(false);
  });

  // 小抄（快捷键 + Markdown 语法）
  el.helpClose.addEventListener('click', () => toggleHelp(false));
  document.addEventListener('pointerdown', e => {
    if (el.help.hidden) return;
    if (e.target.closest('#flHelp')) return;
    toggleHelp(false);
  });

  // 顶部拖动
  bindDragRegion(el.drag, null);
  // 边缘拖拽改面板大小
  bindResizeHandles();

  // 快捷键
  document.addEventListener('keydown', e => {
    if (e.key === 'F1') {
      e.preventDefault();
      toggleHelp();
      return;
    }
    if (e.key === 'Escape') {
      if (!el.menu.hidden) { toggleMenu(false); return; }
      if (!el.help.hidden) { toggleHelp(false); return; }
      if (state.detailId) { leaveDetail(); return; }
      Native.post({ type: 'hide' });
      return;
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      el.search.focus();
      el.search.select();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
      // 面板里新建 = 交给主窗口新建并切过去
      e.preventDefault();
      createNote();
    }
  });

  window.addEventListener('resize', () => { moveInk(); reportDrag(); });
}

/* ------------------------------------------------------------
   启动
   ------------------------------------------------------------ */
function onMessage(m) {
  if (m.type === 'floatData') {
    // 面板只读，没有本地改动要保护：来什么就收什么
    state.notes = (Array.isArray(m.notes) ? m.notes : []).map(normalizeNote);

    if (m.theme) applyTheme(m.theme);
    if (m.skin) applySkin(m.skin);
    render();
  } else if (m.type === 'setTheme') {
    applyTheme(m.value);
  } else if (m.type === 'skin') {
    applySkin(m.value);
  } else if (m.type === 'expandFrom') {
    playExpand(Number(m.x) || 50, Number(m.y) || 50);
  } else if (m.type === 'requestFocus') {
    el.list.style.animation = 'none';
    void el.list.offsetWidth;
    el.list.style.animation = 'fadeSwitch .3s var(--ease-out) both';
  }
}

function init() {
  const saved = localStorage.getItem('memo.theme');
  if (saved) applyTheme(saved);

  const savedSkin = localStorage.getItem('memo.skin');
  if (savedSkin) applySkin(savedSkin);

  const pinSaved = localStorage.getItem('memo.floatPinned');
  state.pinned = pinSaved !== '0';
  el.pinItem.classList.toggle('is-on', state.pinned);
  Native.post({ type: 'pin', value: state.pinned });

  bind();
  moveInk();
  render();

  if (Native.isDesktop) {
    Native.on(onMessage);
    Native.post({ type: 'load' });
    reportDrag();
  }
}

// 调试钩子（供截图 / 自动化验证调用）
window.__floatDebug = {
  openDetail(id) { state.detailId = id; render(); },
  back() { leaveDetail(); },
  toggleHelp: function (v) { toggleHelp(v); },
  toggleMenu: function (v) { toggleMenu(v); },
  setPinned: function (v) { setPinned(v); },
  create: function () { createNote(); },
  setTab(t) {
    state.tab = t;
    document.querySelectorAll('.fl-tab').forEach(x => x.classList.toggle('is-active', x.dataset.tab === t));
    moveInk();
    render();
  },
  state,
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}

})();
