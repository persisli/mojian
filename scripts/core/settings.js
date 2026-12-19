/**
 * core/settings.js - 设置管理 (load/save/apply)
 */

function loadSettings() {
    const { state } = window.Mojian;
    const savedSettings = localStorage.getItem('readerSettings');
    if (savedSettings) {
        try {
            const parsed = JSON.parse(savedSettings);
            state.settings = { ...state.settings, ...parsed };
            migrateLegacyBackgroundPattern(state.settings);
        } catch (e) {
            console.warn('Failed to load settings:', e);
        }
    }
}

// 国风 / 信笺背景图案已整体重做，把旧存档里的图案名迁移到新款，避免老用户打开后图案丢失。
// 映射按语义就近对应（山水→云山、花鸟→绢荷、书法→雾竹、窗棂→祥云洒金；
// 复古信纸→回纹朱日、牛皮纸→桂花旧纸、水彩纸→水彩荷塘、素描纸→鹤影青绿）。
function migrateLegacyBackgroundPattern(settings) {
    const alias = {
        chinese: {
            'landscape': 'cloud-mountains',
            'flowers': 'silk-lotus',
            'calligraphy': 'mist-bamboo',
            'lattice': 'auspicious-gold'
        },
        stationery: {
            'vintage': 'meander-sun',
            'kraft': 'osmanthus-kraft',
            'watercolor': 'watercolor-pond',
            'sketch': 'crane-hills'
        }
    };
    const type = settings.backgroundType;
    if ((type === 'chinese' || type === 'stationery') && settings.backgroundPattern) {
        const map = alias[type];
        if (map[settings.backgroundPattern]) {
            settings.backgroundPattern = map[settings.backgroundPattern];
        } else if (!Object.values(map).includes(settings.backgroundPattern)) {
            // 既不是旧名也不是有效新名：回退到该类型第一款，保证一定有图案
            settings.backgroundPattern = Object.values(map)[0];
        }
    }
}

function saveSettings() {
    const { state } = window.Mojian;
    try {
        localStorage.setItem('readerSettings', JSON.stringify(state.settings));
    } catch (e) {
        console.warn('Failed to save settings:', e);
    }
}

function applySettings() {
    applyOtherSettings();
    const { state } = window.Mojian;
    if (state.isDarkMode) {
        window.Mojian.applyTheme();
    } else {
        window.Mojian.applyBackground();
    }
    window.Mojian.updateBackgroundSelection();
    window.Mojian.updateBackgroundUIState();
    window.Mojian.applyStatusBarToggleStates();
    window.Mojian.updateStatusBarDisplay();
}

function setCustomSelectValue(selectId, value) {
    const select = document.getElementById(selectId);
    if (!select) return;
    const trigger = select.querySelector('.custom-select-trigger');
    const options = select.querySelectorAll('.custom-select-option');
    if (!trigger) return;

    let matched = false;
    options.forEach(option => {
        option.classList.remove('selected');
        if (option.dataset.value === value) {
            matched = true;
            option.classList.add('selected');
            const text = option.textContent;
            trigger.dataset.value = value;
            const span = trigger.querySelector('span');
            if (span) {
                span.textContent = text;
            } else {
                trigger.textContent = text;
            }
        }
    });
}

function applyOtherSettings() {
    const { elements, state } = window.Mojian;
    elements.widthSlider.value = state.settings.width;
    elements.widthValue.textContent = state.settings.width + 'px';
    document.documentElement.style.setProperty('--content-max-width', state.settings.width + 'px');

    setCustomSelectValue('fontSelect', state.settings.fontFamily);
    elements.markdownContent.style.fontFamily = state.settings.fontFamily;
    // 思源宋体以 ExtraLight（200）为正文字重：本地静态版本身即细体；
    // webfont 是 200..700 可变字体，200 实例即 ExtraLight。其余字体用 400。
    if (/^Noto Serif SC/i.test(String(state.settings.fontFamily))) {
        elements.markdownContent.style.fontWeight = '200';
    } else {
        elements.markdownContent.style.fontWeight = '';
    }
    // 字体就绪保障：系统已装则立即生效，未装则后台下载（首屏默认字体已由
    // index.html 预载，这里通常直接命中系统/已下载，不会再发请求）
    if (window.Mojian.ensureFontLoaded) {
        window.Mojian.ensureFontLoaded(state.settings.fontFamily);
    }

    elements.fontSizeValue.textContent = state.settings.fontSize + 'px';
    elements.markdownContent.style.fontSize = state.settings.fontSize + 'px';

    elements.lineHeightSlider.value = state.settings.lineHeight;
    elements.lineHeightValue.textContent = state.settings.lineHeight;
    elements.markdownContent.style.lineHeight = state.settings.lineHeight;

    // 段落间距：滑块值 1.9（默认）≈ 原来的 7px，区间 1.0→0 / 2.5≈13.5px
    const spacing = state.settings.paragraphSpacing || 1.9;
    if (elements.paragraphSpacingSlider) elements.paragraphSpacingSlider.value = spacing;
    if (elements.paragraphSpacingValue) elements.paragraphSpacingValue.textContent = Number(spacing).toFixed(1);
    elements.markdownContent.style.setProperty('--paragraph-spacing', spacing);

    // 段前缩进（用段首空格实现，只同步设置项 UI，不在这里改正文）
    const indent = window.Mojian.clampIndentValue
        ? window.Mojian.clampIndentValue(state.settings.paragraphIndent)
        : state.settings.paragraphIndent;
    if (elements.paragraphIndentSlider) elements.paragraphIndentSlider.value = indent;
    if (elements.paragraphIndentValue) {
        elements.paragraphIndentValue.textContent = window.Mojian.formatParagraphIndentValue
            ? window.Mojian.formatParagraphIndentValue(indent)
            : String(indent);
    }

    elements.bgOpacitySlider.value = state.settings.bgOpacity;
    elements.bgOpacityValue.textContent = state.settings.bgOpacity + '%';

    // 图片显示（有图 / 无图）
    if (window.Mojian.applyImageDisplay) {
        window.Mojian.applyImageDisplay();
    }
}

/**
 * 根据设置状态更新状态栏切换按钮的视觉状态
 */
function applyStatusBarToggleStates() {
    const { state } = window.Mojian;
    const { statusBarItems } = state.settings;

    document.querySelectorAll('.status-toggle-btn').forEach(btn => {
        const item = btn.dataset.statusItem;
        if (statusBarItems[item]) {
            btn.classList.add('active');
        } else {
            btn.classList.remove('active');
        }
    });
}

/**
 * 根据设置显示/隐藏状态栏的各个项目。
 * 这是状态栏可见性的唯一裁决入口：任何场景（进入阅读、刷新恢复、退出编辑等）
 * 需要重算状态栏时都必须走这里，禁止在别处直接写 statusBar.style.display。
 * 规则：三个状态项（time/wordCount/progress）全部未启用 => 状态栏整体隐藏。
 * 另：编辑模式下状态栏始终隐藏（由本函数一并裁决）。
 */
function updateStatusBarDisplay() {
    const { state } = window.Mojian;
    const { statusBarItems } = state.settings;
    const { statusBar } = window.Mojian.elements;

    const timeItem = document.querySelector('.status-item:has(#readingTime)');
    const wordCountItem = document.querySelector('.status-item:has(#wordCount)');
    const progressItem = document.querySelector('.status-item.progress-text');

    const hasAnyVisible = !!(statusBarItems.time || statusBarItems.wordCount || statusBarItems.progress);

    if (!hasAnyVisible || state.isEditMode) {
        statusBar.style.display = 'none';
    } else {
        statusBar.style.display = 'block';

        if (timeItem) {
            timeItem.style.display = statusBarItems.time ? '' : 'none';
        }
        if (wordCountItem) {
            wordCountItem.style.display = statusBarItems.wordCount ? '' : 'none';
        }
        if (progressItem) {
            progressItem.style.display = statusBarItems.progress ? '' : 'none';
        }
    }

    // 供样式层（如左下角故纸堆）避让状态栏
    document.body.classList.toggle('status-bar-visible', statusBar.style.display !== 'none');
}

window.Mojian = window.Mojian || {};
Mojian.loadSettings = loadSettings;
Mojian.saveSettings = saveSettings;
Mojian.applySettings = applySettings;
Mojian.applyOtherSettings = applyOtherSettings;
Mojian.applyStatusBarToggleStates = applyStatusBarToggleStates;
Mojian.updateStatusBarDisplay = updateStatusBarDisplay;

// 全局暴露，供 i18n.js 使用
window.setCustomSelectValue = setCustomSelectValue;
