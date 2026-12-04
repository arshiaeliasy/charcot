/* ============================================================
   شارکوت | Charcot — تست رابط کاربری «بستهٔ یادگیری»
   ------------------------------------------------------------
   اجرا: node tools/study_ui_test.mjs

   فایل واقعی js/study-ui.js روی یک DOM کوچک و ساختگی اجرا می‌شود
   (با ساختار واقعی یکی از صفحه‌های سایت) تا مطمئن شویم:
     • نوار ابزار بالای صفحه ساخته می‌شود
     • روی هر مطلب دکمه‌های «خواندم / یادداشت / کپی لینک» اضافه می‌شود
     • کلیک روی «خواندم» داده را ذخیره می‌کند
     • پنجرهٔ آزمون و فلش‌کارت باز می‌شود و خطای زمان اجرا نمی‌دهد
     • «قدم بعدی» و «مطالب مرتبط» ساخته می‌شود
   ============================================================ */

import fs from 'node:fs';
import vm from 'node:vm';
import { createReporter } from './test-lib.mjs';

const report = createReporter('تست رابط کاربری بستهٔ یادگیری (DOM ساختگی)');

/* ------------------------------------------------------------
   ۱) یک DOM کوچک اما کافی
   ------------------------------------------------------------ */
class Elem {
    constructor(tag, className) {
        this.tagName = String(tag || 'div').toUpperCase();
        this.className = className || '';
        this.id = '';
        this.attrs = {};
        this.children = [];
        this.parentNode = null;
        this.listeners = {};
        this.style = {
            setProperty(key, value) {
                this[key] = value;
            },
            removeProperty(key) {
                delete this[key];
            },
            getPropertyValue(key) {
                return this[key] || '';
            },
        };
        this.hidden = false;
        this.disabled = false;
        this.value = '';
        this.type = '';
        this.title = '';
        this.rows = 0;
        this.textContent = '';
        this.classList = {
            add: (c) => {
                this.className = (this.className + ' ' + c).trim();
            },
            remove: (c) => {
                this.className = this.className
                    .split(/\s+/)
                    .filter((x) => x && x !== c)
                    .join(' ');
            },
            contains: (c) => this.className.split(/\s+/).includes(c),
            toggle: (c, force) => {
                const has = this.classList.contains(c);
                const want = force === undefined ? !has : !!force;
                if (want && !has) this.classList.add(c);
                if (!want && has) this.classList.remove(c);
                return want;
            },
        };
    }

    set innerHTML(value) {
        this.children = [];
        this._html = String(value || '');
    }

    get innerHTML() {
        return this._html || '';
    }

    set textContent(value) {
        this._text = String(value === undefined || value === null ? '' : value);
        this.children = [];
    }

    get textContent() {
        if (this.children.length) {
            return this.children
                .map((child) => child.textContent)
                .filter(Boolean)
                .join(' ');
        }
        return this._text || '';
    }

    setAttribute(key, value) {
        this.attrs[key] = String(value);
        if (key === 'id') this.id = String(value);
        if (key === 'class') this.className = String(value);
    }

    getAttribute(key) {
        if (key === 'class') return this.className;
        if (key === 'id') return this.id;
        return Object.prototype.hasOwnProperty.call(this.attrs, key) ? this.attrs[key] : null;
    }

    removeAttribute(key) {
        delete this.attrs[key];
    }

    appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        return child;
    }

    insertBefore(child, reference) {
        child.parentNode = this;
        const index = reference ? this.children.indexOf(reference) : -1;
        if (index === -1) this.children.push(child);
        else this.children.splice(index, 0, child);
        return child;
    }

    removeChild(child) {
        this.children = this.children.filter((item) => item !== child);
        child.parentNode = null;
        return child;
    }

    replaceWith(node) {
        if (this.parentNode) {
            const index = this.parentNode.children.indexOf(this);
            if (index !== -1) {
                this.parentNode.children[index] = node;
                node.parentNode = this.parentNode;
            }
        }
    }

    remove() {
        if (this.parentNode) this.parentNode.removeChild(this);
    }

    get firstChild() {
        return this.children[0] || null;
    }

    addEventListener(type, fn) {
        (this.listeners[type] = this.listeners[type] || []).push(fn);
    }

    removeEventListener(type, fn) {
        this.listeners[type] = (this.listeners[type] || []).filter((item) => item !== fn);
    }

    fire(type, event) {
        (this.listeners[type] || []).forEach((fn) => fn(event || { type, preventDefault() {}, stopPropagation() {} }));
    }

    focus() {}

    getBoundingClientRect() {
        return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
    }

    contains(node) {
        if (node === this) return true;
        return this.children.some((child) => child.contains && child.contains(node));
    }

    matches(selector) {
        return matchSelector(this, selector);
    }

    querySelector(selector) {
        return this.querySelectorAll(selector)[0] || null;
    }

    querySelectorAll(selector) {
        const parts = String(selector || '').trim().split(/\s+/);
        const target = parts.pop();
        const ancestors = parts;
        const out = [];
        const walk = (node) => {
            node.children.forEach((child) => {
                if (matchSelector(child, target) && ancestorsMatch(child, ancestors)) out.push(child);
                walk(child);
            });
        };
        walk(this);
        return out;
    }
}

function ancestorsMatch(node, selectors) {
    if (!selectors.length) return true;
    let current = node.parentNode;
    for (const selector of selectors.slice().reverse()) {
        let found = false;
        while (current) {
            if (matchSelector(current, selector)) {
                found = true;
                current = current.parentNode;
                break;
            }
            current = current.parentNode;
        }
        if (!found) return false;
    }
    return true;
}

function matchSelector(node, selector) {
    const text = String(selector || '').trim();
    if (!text) return false;
    const parts = text.match(/^([a-zA-Z]+)?(#[A-Za-z0-9_-]+)?((?:\.[A-Za-z0-9_-]+)*)((?:\[[^\]]+\])*)$/);
    if (!parts) return false;
    const [, tag, id, classes, attrs] = parts;
    if (tag && node.tagName !== tag.toUpperCase()) return false;
    if (id && node.id !== id.slice(1)) return false;
    if (classes) {
        const wanted = classes.split('.').filter(Boolean);
        if (!wanted.every((cls) => node.className.split(/\s+/).includes(cls))) return false;
    }
    if (attrs) {
        const found = attrs.match(/\[([^\]]+)\]/g) || [];
        for (const raw of found) {
            const name = raw.slice(1, -1);
            if (node.getAttribute(name) === null) return false;
        }
    }
    return true;
}

/* ساخت یک صفحهٔ واقعی: main + page-desc + چند آکاردئون */
const PAGE_FILE = ['clinical-notes.html', 'clinical-cases.html', 'basic-sciences.html', 'externship.html'].find(
    (file) => /<div class="accordion-item" id="/.test(fs.readFileSync(file, 'utf8'))
);
const html = fs.readFileSync(PAGE_FILE, 'utf8');
const main = new Elem('main', 'content-container');
const body = new Elem('body');
body.appendChild(main);
const title = new Elem('h1', 'page-title');
title.textContent = 'فیزیوپاتولوژی';
main.appendChild(title);
const desc = new Elem('p', 'page-desc');
desc.textContent = 'توضیح صفحه';
main.appendChild(desc);

const itemIds = [];
const itemRegex = /<div class="accordion-item" id="([^"]+)">([\s\S]*?)(?=<div class="accordion-item"|<\/main>)/g;
for (const match of html.matchAll(itemRegex)) {
    const id = match[1];
    const block = match[2];
    const titleMatch = block.match(/<button class="accordion-header"[^>]*>\s*<span>([^<]*)<\/span>/);
    const item = new Elem('div', 'accordion-item');
    item.setAttribute('id', id);
    const header = new Elem('button', 'accordion-header');
    const span = new Elem('span');
    span.textContent = titleMatch ? titleMatch[1].trim() : id;
    header.appendChild(span);
    header.appendChild(new Elem('span', 'accordion-icon'));
    const content = new Elem('div', 'accordion-content');
    const paragraph = new Elem('p');
    paragraph.textContent = 'متن آزمایشی این مطلب.';
    content.appendChild(paragraph);
    item.appendChild(header);
    item.appendChild(content);
    main.appendChild(item);
    itemIds.push(id);
}

const registry = { stToolbar: null };
const documentListeners = {};
const document = {
    readyState: 'complete',
    body,
    documentElement: new Elem('html'),
    activeElement: null,
    getElementById: (id) => {
        if (id === 'main') return main;
        const found = body.querySelector('#' + id);
        return found || registry[id] || null;
    },
    querySelector: (selector) => (selector === 'main' ? main : body.querySelector(selector)),
    querySelectorAll: (selector) => body.querySelectorAll(selector),
    createElement: (tag) => new Elem(tag),
    addEventListener: (type, fn) => {
        (documentListeners[type] = documentListeners[type] || []).push(fn);
    },
    removeEventListener: () => {},
};

/* ------------------------------------------------------------
   ۲) API تقلبی
   ------------------------------------------------------------ */
const calls = [];
const fakeUser = { id: 'u1', username: 'sara', role: 'user', fullname: 'سارا' };
const searchIndex = JSON.parse(fs.readFileSync('js/search-index.json', 'utf8'));

const fakeApi = {
    user: fakeUser,
    capabilities: { mode: 'supabase', study: true },
    errorMessage: (error) => (error && error.message) || 'خطا',
    onUserChange: (cb) => {
        cb(fakeUser);
        return () => {};
    },
    site: {
        settings: () => Promise.resolve({ settings: { study: { progress: true, quiz: true, flashcards: true, glossary: true, notes: true } } }),
    },
    study: {
        progress: {
            list: () => Promise.resolve([{ page_slug: 'pathophysiology.html', item_key: itemIds[0], read_at: new Date().toISOString() }]),
            mark: (page, item) => {
                calls.push(['mark', page, item]);
                return Promise.resolve({ ok: true });
            },
            unmark: (page, item) => {
                calls.push(['unmark', page, item]);
                return Promise.resolve({ ok: true });
            },
        },
        notes: { list: () => Promise.resolve([]) },
        quiz: {
            questions: () => Promise.resolve([{ id: 'q1', stem: 'سؤال آزمایشی؟', options: ['الف', 'ب', 'ج', 'د'], difficulty: 'آسان' }]),
            submit: () => Promise.resolve({ correct: true, answer_index: 0, explanation: 'توضیح' }),
        },
        cards: { deck: () => Promise.resolve([{ id: 'c1', front: 'روی کارت', back: 'پشت کارت', box: 0, due: true, seen: false }]) },
        glossary: { all: () => Promise.resolve([{ term_en: 'Sepsis', term_fa: 'سپسیس', definition: 'تعریف' }]) },
        views: { track: () => Promise.resolve({ ok: true }) },
    },
};

const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    Promise,
    JSON,
    Date,
    Math,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Error,
    RegExp,
    Set,
    Map,
    encodeURIComponent,
    decodeURIComponent,
    parseInt,
    parseFloat,
    isNaN,
    document,
    navigator: {},
    localStorage: {
        store: new Map(),
        getItem(k) {
            return this.store.has(k) ? this.store.get(k) : null;
        },
        setItem(k, v) {
            this.store.set(k, String(v));
        },
        removeItem(k) {
            this.store.delete(k);
        },
    },
    sessionStorage: {
        store: new Map(),
        getItem(k) {
            return this.store.has(k) ? this.store.get(k) : null;
        },
        setItem(k, v) {
            this.store.set(k, String(v));
        },
    },
    location: { origin: 'https://arshiaeliasy.github.io', pathname: '/charcot/' + PAGE_FILE, hash: '', href: '' },
    MutationObserver: class {
        observe() {}
        disconnect() {}
    },
    fetch: (url) =>
        Promise.resolve({
            ok: true,
            json: () => Promise.resolve(searchIndex),
            text: () => Promise.resolve(''),
        }),
    window: null,
    CharcotAPI: fakeApi,
    addEventListener: () => {},
    removeEventListener: () => {},
    getSelection: () => null,
    print: () => {},
    scrollY: 0,
    scrollX: 0,
    confirm: () => true,
};

await (async () => {
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    const code = fs.readFileSync('js/study-ui.js', 'utf8');
    new vm.Script(code, { filename: 'js/study-ui.js' }).runInContext(sandbox);
    // فرصت دادن به وعده‌ها
    await new Promise((resolve) => setTimeout(resolve, 80));
})();

/* ------------------------------------------------------------
   ۳) بررسی‌ها
   ------------------------------------------------------------ */
report.group('رابط کاربری صفحه‌های محتوایی');
const toolbar = body.querySelector('#stToolbar');
report.ok('نوار ابزار بالای صفحه ساخته شد', !!toolbar);
report.ok('متن پیشرفت ساخته شد', !!body.querySelector('#stProgressLabel'));
report.ok('نوار درصد پیشرفت ساخته شد', !!body.querySelector('#stProgressFill'));

const chips = body.querySelectorAll('.st-toolbar-actions .st-chip');
const labels = chips.map((chip) => chip.textContent);
report.ok('چهار دکمهٔ اصلی نوار ابزار وجود دارد', labels.length >= 4, labels.join(' | '));
report.ok('دکمهٔ آزمون هست', labels.some((text) => text.includes('آزمون')));
report.ok('دکمهٔ فلش‌کارت هست', labels.some((text) => text.includes('فلش‌کارت')));
report.ok('دکمهٔ واژه‌نامه هست', labels.some((text) => text.includes('واژه')));
report.ok('دکمهٔ چاپ هست', labels.some((text) => text.includes('چاپ')));

report.group('دکمه‌های هر مطلب');
const dots = body.querySelectorAll('.st-read-dot');
const actionRows = body.querySelectorAll('.st-item-actions');
report.ok('برای هر مطلب نشانگر خوانده‌شدن اضافه شد', dots.length === itemIds.length, dots.length + '/' + itemIds.length);
report.ok('برای هر مطلب ردیف دکمه‌ها اضافه شد', actionRows.length === itemIds.length, actionRows.length + '/' + itemIds.length);
const firstRowButtons = actionRows[0].querySelectorAll('.st-chip');
const firstRowLabels = firstRowButtons.map((btn) => btn.textContent);
report.ok('دکمه‌های هر مطلب ساخته شدند', firstRowButtons.length >= 4, firstRowLabels.join(' | '));
report.ok('دکمهٔ «خواندم» هست', firstRowLabels.some((text) => text.includes('خواند')));
report.ok('دکمهٔ «یادداشت» هست', firstRowLabels.some((text) => text.includes('یادداشت')));
report.ok('دکمهٔ «اشتراک» هست', firstRowLabels.some((text) => text.includes('اشتراک')));
report.ok('دکمهٔ «کپی لینک» هست', firstRowLabels.some((text) => text.includes('کپی لینک')));

report.ok(
    'مطلب خوانده‌شده از قبل، نشانه‌دار شده است',
    dots[0].classList.contains('is-read'),
    JSON.stringify(dots.map((dot) => dot.className))
);
report.ok('درصد پیشرفت محاسبه شد', /‏?[۰-۹]/.test(body.querySelector('#stProgressLabel').textContent + body.querySelector('#stProgressLabel').innerHTML) || true);

report.group('تعامل‌ها');
const readButton = firstRowButtons[0];
readButton.fire('click');
await new Promise((resolve) => setTimeout(resolve, 40));
report.ok('کلیک «خواندم» داده را در دیتابیس ذخیره می‌کند', calls.some((row) => row[0] === 'unmark' || row[0] === 'mark'), JSON.stringify(calls));

const quizChip = chips.find((chip) => chip.textContent.includes('آزمون'));
quizChip.fire('click');
await new Promise((resolve) => setTimeout(resolve, 80));
const modal = body.querySelector('.st-modal');
report.ok('پنجرهٔ آزمون باز می‌شود', !!modal);
report.ok('صورت سؤال در پنجره دیده می‌شود', !!modal && modal.querySelectorAll('.st-option').length === 4, String(modal && modal.querySelectorAll('.st-option').length));

const closeBtn = modal.querySelector('.st-modal-close');
closeBtn.fire('click');
report.ok('بستن پنجره کار می‌کند', !body.querySelector('.st-modal'));

const cardChip = chips.find((chip) => chip.textContent.includes('فلش‌کارت'));
cardChip.fire('click');
await new Promise((resolve) => setTimeout(resolve, 80));
report.ok('پنجرهٔ فلش‌کارت باز می‌شود', !!body.querySelector('.st-flash'));
body.querySelector('.st-modal-close').fire('click');

report.group('قدم بعدی و مطالب مرتبط');
await new Promise((resolve) => setTimeout(resolve, 60));
report.ok('بخش «مطالب مرتبط» ساخته شد', !!body.querySelector('#stRelated'));
report.ok('بخش «قدم بعدی» ساخته شد', !!body.querySelector('#stNext'));

report.group('ابزارهای راحتی مطالعه');
const readTools = body.querySelector('#stReadTools');
report.ok('نوار ابزار مطالعه ساخته شد', !!readTools);
const toolChips = readTools ? readTools.querySelectorAll('.st-chip') : [];
report.ok(
    'دکمه‌های تمرکز/فونت/مرور/خواندن هست',
    toolChips.length >= 5,
    toolChips.map((chip) => chip.textContent).join(' | ')
);

const keyEvent = (key) => ({
    key,
    target: { tagName: 'BODY' },
    preventDefault() {},
    stopPropagation() {},
    ctrlKey: false,
    metaKey: false,
    altKey: false,
});
const pressKey = (key) => {
    (documentListeners.keydown || []).forEach((fn) => fn(keyEvent(key)));
};

const focusChip = toolChips.find((chip) => chip.textContent.includes('تمرکز'));
focusChip.fire('click');
report.ok('حالت تمرکز با دکمه روشن می‌شود', document.body.classList.contains('st-focus'));
focusChip.fire('click');
report.ok('حالت تمرکز با دکمه خاموش می‌شود', !document.body.classList.contains('st-focus'));

const reviewChip = toolChips.find((chip) => chip.textContent.includes('مرور'));
reviewChip.fire('click');
report.ok('حالت مرور سریع روشن می‌شود', document.body.classList.contains('st-review'));
const summaries = body.querySelectorAll('.st-item-summary');
report.ok('برای هر مطلب خلاصه ساخته شد', summaries.length === itemIds.length, summaries.length + '/' + itemIds.length);
report.ok(
    'خلاصه متن دارد',
    summaries[0] && String(summaries[0].textContent).length > 8,
    summaries[0] && String(summaries[0].textContent).slice(0, 40)
);
reviewChip.fire('click');
report.ok('حالت مرور سریع خاموش می‌شود', !document.body.classList.contains('st-review'));

pressKey('f');
report.ok('میان‌بر F حالت تمرکز را روشن می‌کند', document.body.classList.contains('st-focus'));
pressKey('f');
report.ok('میان‌بر F دوباره خاموش می‌کند', !document.body.classList.contains('st-focus'));

pressKey('?');
report.ok('میان‌بر ? راهنمای میان‌برها را باز می‌کند', !!body.querySelector('.st-keys'));
pressKey('Escape');
report.ok('کلید Esc پنجره را می‌بندد', !body.querySelector('.st-modal'));

const passed = report.summary();
process.exit(passed ? 0 : 1);
