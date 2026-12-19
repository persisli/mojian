/**
 * ui/archive.js - 故纸堆（左下角悬浮入口）
 *
 * 首页左下角一个悬浮按钮，点开是一个向上的圆角小面板，两页签：
 *   链接 —— 所有「导入解析成功过」的链接（标题 + 地址），点击可重新导入阅读
 *   文档 —— 所有「创建或编辑过」的文档，点击重新打开继续编辑
 *
 * 显隐规则：
 *   · 主页（欢迎页）默认常显；
 *   · 非主页（阅读 / 编辑）默认隐藏，鼠标移到左下角区域、或双击左下角区域才显示；
 *   · 鼠标离开左下角区域后自动收起；右键菜单里「隐藏按钮」可彻底隐藏（悬停 / 双击仍能唤出）。
 *
 * 右键菜单：清空链接 / 清空文档 / 隐藏按钮。
 *
 * 存储：localStorage（与项目其它存档一致）
 *   mojian.archive.links   [{ url, title, updatedAt }]
 *   mojian.archive.docs    [{ id, title, content, words, updatedAt }]
 *   mojian.archive.hidden  '1' = 用户手动隐藏
 *   mojian.archive.hintShown '1' = 隐藏提示已展示过（只提示一次）
 */
(function () {
    'use strict';

    var LINKS_KEY = 'mojian.archive.links';
    var DOCS_KEY = 'mojian.archive.docs';
    var HIDDEN_KEY = 'mojian.archive.hidden';
    var HINT_KEY = 'mojian.archive.hintShown';
    var PINNED_KEY = 'mojian.archive.pinned';

    var MAX_LINKS = 100;
    var MAX_DOCS = 40;
    // 文档带正文，localStorage 约 5MB：这里按字符数设一个保守上限，超出丢弃最早的
    var MAX_DOCS_CHARS = 900 * 1024;

    // 左下角触发区（正方形边长，单位 px）
    var HOTSPOT = 180;
    // 鼠标离开后延迟收起（避免手抖 + 方便移到面板上）
    var HIDE_DELAY = 5000;

    var els = {};
    var activeTab = 'links';
    var panelOpen = false;
    var pointerInside = false;
    var userHidden = false;
    // 固定后：按钮常显，展开的面板也不自动收起
    var pinned = false;
    var hideTimer = null;
    var pointerRafPending = false;
    var pointerXY = { x: 0, y: 0 };
    var inited = false;

    function t(key, params) {
        if (typeof i18n !== 'undefined' && i18n.t) return i18n.t(key, params || {});
        return key;
    }

    function log(msg, err) {
        console.warn('[archive] ' + msg, err || '');
    }

    /* ---------------- 存储 ---------------- */

    function readList(key) {
        try {
            var raw = localStorage.getItem(key);
            if (!raw) return [];
            var arr = JSON.parse(raw);
            return Array.isArray(arr) ? arr : [];
        } catch (e) {
            log('读取失败: ' + key, e);
            return [];
        }
    }

    function writeList(key, list) {
        try {
            localStorage.setItem(key, JSON.stringify(list));
            return true;
        } catch (e) {
            log('写入失败: ' + key, e);
            if (window.Mojian.showToast) {
                window.Mojian.showToast(t('archive.storageFull'), 'error');
            }
            return false;
        }
    }

    function uid() {
        return 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    }

    function normalizeUrl(url) {
        return String(url || '').trim().replace(/\/+$/, '');
    }

    function countWords(markdown) {
        var text = String(markdown || '');
        var chinese = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
        var english = (text.match(/[a-zA-Z]+/g) || []).length;
        return chinese + english;
    }

    function byUpdatedDesc(a, b) {
        return (b.updatedAt || 0) - (a.updatedAt || 0);
    }

    /* ---------------- 记录：链接 / 文档 ---------------- */

    /**
     * 记录一条解析成功的链接（由 url-importer 在导入成功后调用）
     * @param {string} url
     * @param {string} title
     */
    function recordLink(url, title) {
        if (!url) return;
        var key = normalizeUrl(url);
        if (!key) return;

        var list = readList(LINKS_KEY);
        for (var i = list.length - 1; i >= 0; i--) {
            if (normalizeUrl(list[i].url) === key) list.splice(i, 1);
        }
        list.unshift({
            url: String(url).trim(),
            title: String(title || url).trim() || url,
            updatedAt: Date.now()
        });
        if (list.length > MAX_LINKS) list.length = MAX_LINKS;
        writeList(LINKS_KEY, list);

        if (panelOpen && activeTab === 'links') renderList();
    }

    /**
     * 记录 / 更新当前文档（编辑模式下标题或内容变化时调用）
     * @param {boolean} force 仅改标题也要建条目（重命名路径传 true）
     */
    function recordDoc(force) {
        var M = window.Mojian;
        if (!M || !M.state) return;
        var state = M.state;
        var file = state.currentFile;
        if (!file) return;

        var title = String(file.name || '').trim();
        var content = String(state.content || '');
        var hasContent = content.replace(/\s+/g, '') !== '';

        var list = readList(DOCS_KEY);
        var idx = -1;

        // 1) 有 docId：按 id 认领
        if (file.docId) {
            for (var i = 0; i < list.length; i++) {
                if (list[i].id === file.docId) { idx = i; break; }
            }
        }
        // 2) 刷新后 docId 丢了：按标题认领最近一条同名文档
        if (idx === -1 && title) {
            var best = -1;
            for (var j = 0; j < list.length; j++) {
                if (list[j].title === title && (best === -1 || (list[j].updatedAt || 0) > (list[best].updatedAt || 0))) {
                    best = j;
                }
            }
            idx = best;
        }

        // 3) 新文档：内容为空且不是「仅在改标题」→ 不建条目（空文档不入堆）
        if (idx === -1) {
            if (!hasContent && !force) return;
            if (!title) title = t('file.untitled');
            var doc = {
                id: uid(),
                title: title,
                content: content,
                words: countWords(content),
                updatedAt: Date.now()
            };
            file.docId = doc.id;
            list.unshift(doc);
        } else {
            var hit = list[idx];
            // 内容为空且标题没变（例如只是点进编辑器又退出）→ 不刷新时间戳
            if (!hasContent && hit.title === title) return;
            hit.title = title || hit.title;
            hit.content = content;
            hit.words = countWords(content);
            hit.updatedAt = Date.now();
            file.docId = hit.id;
        }

        trimDocs(list);
        writeList(DOCS_KEY, list);

        if (panelOpen && activeTab === 'docs') renderList();
    }

    function trimDocs(list) {
        list.sort(byUpdatedDesc);
        if (list.length > MAX_DOCS) list.length = MAX_DOCS;
        // 按正文字符总量估算占用（比每次 JSON.stringify 全量再比较便宜得多）
        var total = 0;
        for (var i = 0; i < list.length; i++) {
            total += (list[i].content || '').length;
        }
        var guard = 0;
        while (list.length > 1 && total > MAX_DOCS_CHARS && guard++ < MAX_DOCS) {
            total -= (list.pop().content || '').length;
        }
    }

    /* ---------------- 渲染 ---------------- */

    function makeEmpty(text) {
        var div = document.createElement('div');
        div.className = 'archive-empty';
        div.textContent = text;
        return div;
    }

    function formatTime(ts) {
        var d = new Date(ts || 0);
        if (isNaN(d.getTime())) return '';
        var pad = function (n) { return n < 10 ? '0' + n : String(n); };
        var now = new Date();
        var hm = pad(d.getHours()) + ':' + pad(d.getMinutes());
        if (d.toDateString() === now.toDateString()) return hm;
        return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm;
    }

    function renderList() {
        if (!els.list) return;
        var list = readList(activeTab === 'links' ? LINKS_KEY : DOCS_KEY);
        els.list.innerHTML = '';

        if (!list.length) {
            els.list.appendChild(makeEmpty(activeTab === 'links'
                ? t('archive.empty.links')
                : t('archive.empty.docs')));
            return;
        }

        var frag = document.createDocumentFragment();
        if (activeTab === 'links') {
            list.sort(byUpdatedDesc);
            list.forEach(function (item) {
                var btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'archive-item';
                btn.dataset.kind = 'link';
                btn.dataset.url = item.url || '';
                btn.title = item.url || '';

                var title = document.createElement('span');
                title.className = 'archive-item-title';
                title.textContent = item.title || item.url || '';

                var meta = document.createElement('span');
                meta.className = 'archive-item-meta';
                meta.textContent = item.url || '';

                btn.appendChild(title);
                btn.appendChild(meta);
                frag.appendChild(btn);
            });
        } else {
            list.sort(byUpdatedDesc);
            list.forEach(function (item) {
                var btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'archive-item';
                btn.dataset.kind = 'doc';
                btn.dataset.id = item.id || '';
                btn.title = item.title || '';

                var title = document.createElement('span');
                title.className = 'archive-item-title';
                title.textContent = item.title || t('file.untitled');

                var meta = document.createElement('span');
                meta.className = 'archive-item-meta';
                meta.textContent = t('archive.docMeta', {
                    time: formatTime(item.updatedAt),
                    words: window.Mojian.formatNumber ? window.Mojian.formatNumber(item.words || 0) : (item.words || 0)
                });

                btn.appendChild(title);
                btn.appendChild(meta);
                frag.appendChild(btn);
            });
        }

        els.list.appendChild(frag);
    }

    function setTab(tab) {
        activeTab = tab === 'docs' ? 'docs' : 'links';
        if (!els.tabs) return;
        Array.prototype.forEach.call(els.tabs, function (btn) {
            btn.classList.toggle('active', btn.dataset.tab === activeTab);
        });
        renderList();
    }

    /* ---------------- 打开条目 ---------------- */

    function openLink(url) {
        if (!url) return;
        closePanel();
        var M = window.Mojian;
        var run = function () {
            if (M.importFromUrl) M.importFromUrl(url);
        };
        if (M.ensureFeature) {
            M.ensureFeature('urlImporter').then(run).catch(run);
        } else {
            run();
        }
    }

    function openDoc(id) {
        var list = readList(DOCS_KEY);
        var doc = null;
        for (var i = 0; i < list.length; i++) {
            if (list[i].id === id) { doc = list[i]; break; }
        }
        if (!doc) return;

        closePanel();
        var M = window.Mojian;
        var run = function () {
            var state = M.state;
            if (state.isEditMode && M.exitEditMode) M.exitEditMode();

            state.currentFile = { name: doc.title || t('file.untitled'), docId: doc.id };
            state.content = doc.content || '';
            if (M.setCurrentHost) M.setCurrentHost('');

            M.showReadingMode(state.currentFile.name);
            M.renderContent(state.content);
            // 同步存档，刷新页面后仍是这篇
            if (M.saveContent) M.saveContent(state.currentFile.name, state.content);
            if (M.updateReadingStats) M.updateReadingStats(state.wordCount);
            if (M.updateStatusBarDisplay) M.updateStatusBarDisplay();

            if (M.enterEditMode) M.enterEditMode();
        };

        if (M.ensureFeature) {
            M.ensureFeature('editor').then(run).catch(function (e) {
                log('编辑器加载失败', e);
            });
        } else {
            run();
        }
    }

    /* ---------------- 面板 / 菜单 ---------------- */

    function openPanel() {
        if (!els.panel) return;
        panelOpen = true;
        renderList();
        els.panel.classList.add('active');
        if (els.btn) els.btn.classList.add('active');
        showDock(true);
        cancelHide();
    }

    function closePanel() {
        panelOpen = false;
        if (els.panel) els.panel.classList.remove('active');
        if (els.btn) els.btn.classList.remove('active');
    }

    function togglePanel() {
        if (panelOpen) closePanel();
        else openPanel();
    }

    function openMenu(x, y) {
        if (!els.menu) return;
        refreshMenuState();
        closePanel();
        els.menu.classList.add('active');
        // 先显示再量尺寸，避免超出视口
        var rect = els.menu.getBoundingClientRect();
        var left = Math.min(x, window.innerWidth - rect.width - 8);
        var top = Math.min(y, window.innerHeight - rect.height - 8);
        els.menu.style.left = Math.max(8, left) + 'px';
        els.menu.style.top = Math.max(8, top) + 'px';
    }

    function closeMenu() {
        if (els.menu) els.menu.classList.remove('active');
    }

    function clearLinks() {
        writeList(LINKS_KEY, []);
        if (panelOpen) renderList();
        if (window.Mojian.showToast) window.Mojian.showToast(t('archive.cleared.links'));
    }

    function clearDocs() {
        writeList(DOCS_KEY, []);
        if (panelOpen) renderList();
        if (window.Mojian.showToast) window.Mojian.showToast(t('archive.cleared.docs'));
    }

    /** 右键菜单里「固定按钮」的勾选态 / 文案 */
    function refreshMenuState() {
        if (els.btn) els.btn.classList.toggle('is-pinned', !!pinned);
        if (!els.menu) return;
        var item = els.menu.querySelector('[data-action="pin"]');
        if (!item) return;
        item.classList.toggle('is-active', pinned);
        var label = item.querySelector('span');
        if (label) label.textContent = t(pinned ? 'archive.menu.unpin' : 'archive.menu.pin');
    }

    /** 固定 / 取消固定：固定后按钮常显，展开的面板也不再自动收起 */
    function togglePin() {
        pinned = !pinned;
        try {
            localStorage.setItem(PINNED_KEY, pinned ? '1' : '0');
        } catch (e) { /* 忽略：仅影响本次会话 */ }

        if (pinned) {
            // 固定优先于「手动隐藏」：解除隐藏并立即显示
            userHidden = false;
            try {
                localStorage.removeItem(HIDDEN_KEY);
            } catch (e) { /* 忽略 */ }
            cancelHide();
            showDock(true);
        } else {
            refreshVisibility();
            scheduleHide();
        }
        refreshMenuState();
    }

    function hideDock() {
        userHidden = true;
        pinned = false;
        try {
            localStorage.setItem(HIDDEN_KEY, '1');
            localStorage.setItem(PINNED_KEY, '0');
        } catch (e) { /* 忽略：仅影响本次会话 */ }
        closePanel();
        showDock(false);
        refreshMenuState();

        var hinted = false;
        try {
            hinted = localStorage.getItem(HINT_KEY) === '1';
        } catch (e) { /* 忽略 */ }
        if (!hinted) {
            if (window.Mojian.showToast) window.Mojian.showToast(t('archive.hideHint'), 'info', 'archive-hint');
            try {
                localStorage.setItem(HINT_KEY, '1');
            } catch (e) { /* 忽略 */ }
        }
    }

    /* ---------------- 显隐 ---------------- */

    function isHome() {
        var M = window.Mojian;
        return !M || !M.state || !M.state.currentFile;
    }

    function showDock(show) {
        if (!els.dock) return;
        els.dock.classList.toggle('is-visible', !!show);
    }

    function cancelHide() {
        if (hideTimer) {
            clearTimeout(hideTimer);
            hideTimer = null;
        }
    }

    function scheduleHide() {
        cancelHide();
        if (pinned) return;                      // 已固定：不自动收起
        hideTimer = setTimeout(function () {
            hideTimer = null;
            if (pointerInside) {
                // 计时结束时指针还在热区：重新排一轮，指针离开后自然收起
                scheduleHide();
                return;
            }
            showDock(false);
            closePanel();
            closeMenu();
        }, HIDE_DELAY);
    }

    function refreshVisibility() {
        if (!els.dock) return;
        if (!userHidden && (pinned || isHome())) {
            showDock(true);
            return;
        }
        showDock(pointerInside);
        if (!pointerInside) {
            closePanel();
        }
    }

    /** 鼠标是否在「左下角触发区」内：热区本身 ∪ 已展开的 dock 实际区域 */
    function inZone(x, y) {
        if (els.dock) {
            var r = els.dock.getBoundingClientRect();
            if (x >= r.left - 8 && x <= r.right + 8 && y >= r.top - 8 && y <= r.bottom + 8) return true;
        }
        return x <= HOTSPOT && y >= window.innerHeight - HOTSPOT;
    }

    function onPointerMove(e) {
        pointerXY.x = e.clientX;
        pointerXY.y = e.clientY;
        if (pointerRafPending) return;
        pointerRafPending = true;
        requestAnimationFrame(function () {
            pointerRafPending = false;
            var inside = inZone(pointerXY.x, pointerXY.y);
            if (inside === pointerInside) return;
            pointerInside = inside;
            if (inside) {
                cancelHide();
                showDock(true);
            } else if (!pinned) {
                scheduleHide();
            }
        });
    }

    function onCornerDblClick(e) {
        if (!inZone(e.clientX, e.clientY)) return;
        // 双击左下角：只唤出按钮（不展开面板）
        e.preventDefault();
        var sel = window.getSelection && window.getSelection();
        if (sel) sel.removeAllRanges();
        pointerInside = true;
        cancelHide();
        showDock(true);
    }

    /**
     * 左下角热区兼作「双击唤出」区：按在这里时阻止拖选 / 双击选词，
     * 否则在欢迎页双击会连带把卡片的标语整段选中。
     */
    function onCornerMouseDown(e) {
        if (e.button !== 0) return;
        if (els.dock && els.dock.contains(e.target)) return;
        var target = e.target;
        if (target && target.closest && target.closest('input, textarea, select, [contenteditable="true"]')) return;
        if (!inZone(e.clientX, e.clientY)) return;

        e.preventDefault();
        var sel = window.getSelection && window.getSelection();
        if (sel && sel.rangeCount) sel.removeAllRanges();
    }

    /* ---------------- 初始化 ---------------- */

    function bindEvents() {
        els.btn.addEventListener('click', function (e) {
            e.stopPropagation();
            closeMenu();
            togglePanel();
        });

        els.btn.addEventListener('contextmenu', function (e) {
            e.preventDefault();
            e.stopPropagation();
            openMenu(e.clientX, e.clientY);
        });

        els.tabs.forEach(function (btn) {
            btn.addEventListener('click', function (e) {
                e.stopPropagation();
                setTab(btn.dataset.tab);
            });
        });

        els.list.addEventListener('click', function (e) {
            var item = e.target.closest ? e.target.closest('.archive-item') : null;
            if (!item) return;
            if (item.dataset.kind === 'link') openLink(item.dataset.url);
            else if (item.dataset.kind === 'doc') openDoc(item.dataset.id);
        });

        els.menu.addEventListener('click', function (e) {
            var item = e.target.closest ? e.target.closest('.archive-menu-item') : null;
            if (!item) return;
            e.stopPropagation();
            closeMenu();
            var action = item.dataset.action;
            if (action === 'clear-links') clearLinks();
            else if (action === 'clear-docs') clearDocs();
            else if (action === 'pin') togglePin();
            else if (action === 'hide') hideDock();
        });

        document.addEventListener('mousemove', onPointerMove, { passive: true });
        document.addEventListener('mousedown', onCornerMouseDown);
        document.addEventListener('dblclick', onCornerDblClick);
        document.addEventListener('click', function (e) {
            if (els.menu && els.menu.classList.contains('active') && !els.menu.contains(e.target)) {
                closeMenu();
            }
            if (panelOpen && els.dock && !els.dock.contains(e.target)) {
                closePanel();
            }
        });
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') {
                closeMenu();
                closePanel();
            }
        });
        window.addEventListener('resize', function () {
            closeMenu();
        });
        window.addEventListener('languageChanged', function () {
            refreshMenuState();
            if (panelOpen) renderList();
        });
        // 主页 ↔ 阅读页切换后重新判定显隐
        window.addEventListener('mojian:modechange', refreshVisibility);
    }

    function init() {
        if (inited) return;
        els.dock = document.getElementById('archiveDock');
        els.btn = document.getElementById('archiveBtn');
        els.panel = document.getElementById('archivePanel');
        els.list = document.getElementById('archiveList');
        els.menu = document.getElementById('archiveMenu');
        if (!els.dock || !els.btn || !els.panel || !els.list) return;

        els.tabs = Array.prototype.slice.call(els.panel.querySelectorAll('.archive-tab'));

        inited = true;
        try {
            userHidden = localStorage.getItem(HIDDEN_KEY) === '1';
            pinned = localStorage.getItem(PINNED_KEY) === '1';
        } catch (e) {
            userHidden = false;
            pinned = false;
        }

        bindEvents();
        setTab('links');
        refreshMenuState();
        refreshVisibility();
    }

    window.Mojian = window.Mojian || {};
    Mojian.initArchive = init;
    Mojian.archiveRecordLink = recordLink;
    Mojian.archiveRecordDoc = recordDoc;
    Mojian.refreshArchiveDock = refreshVisibility;

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
