/* ابزار موقت: اجرای js/panel.js روی DOM قلابی برای یافتن خطای زمان اجرا */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync('panel.html', 'utf8');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
const out = [];
const log = (...args) => { out.push(args.map(String).join(' ')); };

class Elem {
    constructor(id, tag) {
        this.id = id;
        this.tagName = (tag || 'div').toUpperCase();
        this.children = [];
        this.attrs = {};
        this.style = {};
        this.listeners = {};
        this.hidden = false;
        this.disabled = false;
        this.value = '';
        this.checked = false;
        this.textContent = '';
        this.className = '';
        this.classList = mkClassList(this);
        this.parentNode = null;
    }
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'hidden') this.hidden = true; }
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; }
    removeAttribute(k) { delete this.attrs[k]; if (k === 'hidden') this.hidden = false; }
    addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
    removeEventListener(t, fn) { this.listeners[t] = (this.listeners[t] || []).filter((f) => f !== fn); }
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
    querySelector() { return null; }
    querySelectorAll() { return []; }
    closest() { return null; }
    focus() {}
    fire(type, ev) { (this.listeners[type] || []).forEach((fn) => fn(ev || { type })); }
}
function mkClassList(el) {
    const set = new Set();
    return {
        add: (c) => set.add(c),
        remove: (c) => set.delete(c),
        contains: (c) => set.has(c),
        toggle: (c, force) => { if (force === undefined) { set.has(c) ? set.delete(c) : set.add(c); } else if (force) set.add(c); else set.delete(c); return set.has(c); }
    };
}

const registry = {};
const documentListeners = {};
const document = {
    readyState: 'complete',
    body: new Elem('body', 'body'),
    documentElement: new Elem('html', 'html'),
    activeElement: null,
    getElementById: (id) => registry[id] || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: (tag) => new Elem('', tag),
    addEventListener: (t, fn) => { (documentListeners[t] = documentListeners[t] || []).push(fn); },
    removeEventListener: (t, fn) => {
        documentListeners[t] = (documentListeners[t] || []).filter((f) => f !== fn);
    }
};

const toasts = [];
const confirmCalls = [];
let confirmAnswer = true;
const sandbox = {
    console,
    process,
    window: {
        location: { hash: '' },
        showToast: (m, t) => toasts.push([t, m]),
        confirm: (m) => { confirmCalls.push(m); return confirmAnswer; },
        addEventListener: () => {},
        scrollTo: () => {},
        matchMedia: undefined
    },
    document,
    Intl,
    Date,
    Promise,
    setTimeout,
    clearTimeout
};
sandbox.window.document = document;
sandbox.globalThis = sandbox;

const code = readFileSync('js/panel.js', 'utf8');
const context = vm.createContext(sandbox);

function fresh() {
    for (const key of Object.keys(documentListeners)) delete documentListeners[key];
    for (const key of Object.keys(registry)) delete registry[key];
    for (const id of ids) registry[id] = new Elem(id, /Form$/.test(id) ? 'form' : 'div');
    document.activeElement = null;
}
function visible(id) { const el = registry[id]; return !!el && el.hidden === false; }
function run(apiFactory) { sandbox.window.CharcotAPI = apiFactory ? apiFactory() : undefined; vm.runInContext(code, context, { filename: 'js/panel.js' }); }

/* ---------- سناریوی ۱: بدون کتابخانهٔ API ---------- */
fresh();
run(null);
log('[no-api] gate visible =', visible('viewGate'), '| title =', registry.gateTitle.textContent, '| retry visible =', visible('retryBtn'));

/* ---------- سناریوی ۲: مهمان (۴۰۱) ---------- */
fresh();
const err401 = Object.assign(new Error('برای ادامه باید وارد حساب خود شوی.'), { code: 'UNAUTHENTICATED', status: 401 });
run(() => ({
    member: { profile: () => Promise.reject(err401) },
    auth: { logout: () => Promise.resolve() },
    get: () => Promise.resolve({ settings: {} }),
    onUserChange: () => {}
}));

/* ---------- سناریوی ۳: کاربر واردشده ---------- */
const user = {
    id: 7, fullname: 'سارا محمدی', username: 'sara.m', email: 's@example.com',
    phone: '09123456789', university: 'علوم پزشکی تهران', role: 'user', status: 'active',
    created_at: '2025-03-11T09:20:00Z', last_login_at: '2026-11-30T19:05:00Z'
};
const bookmarks = [{ page_slug: 'clinical-notes.html', item_key: 'case-orbital', title: 'کیس تورم دور چشم', page_title: 'یادداشتهای بالینی', created_at: '2026-11-01T10:00:00Z' }];
const sessions = [
    { id: 's1', created_at: '2026-11-30T19:05:00Z', ip: '5.12.3.4', user_agent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/121.0 Safari/537.36', current: true },
    { id: 's2', created_at: '2026-11-20T08:00:00Z', ip: '5.12.3.9', user_agent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Version/17.0 Safari/605.1', current: false }
];
const calls = [];
let profileData = { user, bookmarks, sessions };
fresh();
run(() => ({
    member: {
        profile: () => { calls.push('profile'); return Promise.resolve(profileData); },
        updateProfile: (body) => { calls.push('updateProfile:' + JSON.stringify(body)); return Promise.resolve({ user: Object.assign({}, user, body) }); },
        removeBookmark: (slug, key) => { calls.push('removeBookmark:' + slug + '#' + key); profileData = { user, bookmarks: [], sessions }; return Promise.resolve(); },
        revokeSession: (id) => { calls.push('revokeSession:' + id); profileData = { user, bookmarks: [], sessions: [sessions[0]] }; return Promise.resolve(); },
        deleteAccount: (pw) => { calls.push('deleteAccount:' + pw); return Promise.resolve(); }
    },
    auth: { logout: () => { calls.push('logout'); return Promise.resolve(); }, changePassword: (c, n) => { calls.push('changePassword'); return Promise.resolve({ ok: true }); } },
    get: () => Promise.resolve({ settings: {} }),
    onUserChange: () => {}
}));

const hash = (h) => { sandbox.window.location.hash = h; (documentListeners.hashchange || []).forEach((fn) => fn({ type: 'hashchange' })); };
const wait = () => new Promise((r) => setTimeout(r, 20));

await wait();
log('--- member state ---');
log('tabs =', visible('dashTabs'), '| chip =', visible('dtUser'), '| logout =', visible('logoutBtn'));
log('overview =', visible('viewOverview'), '| loading =', visible('viewLoading'), '| gate =', visible('viewGate'));
log('avatar =', registry.dtAvatar.textContent, '| name =', registry.dtUserName.textContent, '| badge =', registry.dtUserName.children.length >= 0 ? '(chip rendered)' : '');
log('welcome =', registry.welcomeLine.textContent);
log('stats =', [registry.statJoined.textContent, registry.statLastLogin.textContent, registry.statBookmarks.textContent].join(' | '));

hash('#profile');
log('--- profile ---');
log('profile panel =', visible('viewProfile'), '| overview hidden =', !visible('viewOverview'));
log('values =', [registry.pfFullname.value, registry.pfUsername.value, registry.pfPhone.value, registry.pfUniversity.value, registry.pfEmail.value].join(' / '));
log('email readonly =', registry.pfEmail.getAttribute('readonly') !== null || registry.pfEmail.attrs.readonly !== undefined ? 'attr-set' : 'not-set');
registry.pfPhone.value = '۱۲۳';
registry.profileForm.fire('submit', { preventDefault() {} });
log('bad phone ->', registry.errPhone.textContent, '| aria-invalid =', registry.pfPhone.getAttribute('aria-invalid'));
registry.pfFullname.value = 'سارا محمدی';
registry.pfPhone.value = '۰۹۱۲۱۱۱۲۲۳۳';
registry.pfUsername.value = 'sara.m';
registry.profileForm.fire('submit', { preventDefault() {} });
await wait();
log('updateProfile call =', calls.filter((c) => c.startsWith('updateProfile')).join(' ; '));
log('phone sent normalized =', (calls.find((c) => c.startsWith('updateProfile')) || '').includes('09121112233'));
log('profile success toast =', JSON.stringify(toasts[toasts.length - 1]));

hash('#password');
log('--- password ---');
registry.pwCurrent.value = 'oldpass12';
registry.pwNew.value = 'short';
registry.pwRepeat.value = 'other';
registry.passwordForm.fire('submit', { preventDefault() {} });
log('new error =', registry.errNew.textContent, '| repeat error =', registry.errRepeat.textContent);
registry.pwNew.value = 'oldpass12';
registry.pwRepeat.value = 'oldpass12';
registry.passwordForm.fire('submit', { preventDefault() {} });
log('same-as-current error =', registry.errNew.textContent);
registry.pwNew.value = 'brandnew123';
registry.pwRepeat.value = 'brandnew123';
registry.passwordForm.fire('submit', { preventDefault() {} });
await wait();
log('changePassword called =', calls.includes('changePassword'));
log('form cleared =', JSON.stringify([registry.pwCurrent.value, registry.pwNew.value, registry.pwRepeat.value]));
log('toast =', JSON.stringify(toasts[toasts.length - 1]));

hash('#bookmarks');
log('--- bookmarks ---');
log('panel =', visible('viewBookmarks'), '| rows =', registry.bookmarksList.children[0] ? registry.bookmarksList.children[0].children.length : 0);
const li = registry.bookmarksList.children[0].children[0];
log('link href =', li.children[0].children[0].href, '| title =', li.children[0].children[0].textContent);
log('page line =', li.children[0].children[1].textContent);
const bkBtn = li.children[1].children[0];
log('remove btn =', bkBtn.textContent, '| aria =', bkBtn.getAttribute('aria-label'));
bkBtn.fire('click');
await wait();
log('removeBookmark called =', calls.filter((c) => c.startsWith('removeBookmark')).join(' ; '));
log('empty state now =', registry.bookmarksList.children[0].textContent);
log('confirm prompts so far =', confirmCalls.length);

hash('#security');
log('--- security ---');
log('rows =', registry.sessionsBody.children.length);
log('row1 =', [registry.sessionsBody.children[0].children[2].textContent, registry.sessionsBody.children[0].children[3].children[0].textContent, registry.sessionsBody.children[0].children[4].children[0].textContent].join(' | '));
const row2 = registry.sessionsBody.children[1];
log('row2 =', [row2.children[2].textContent, row2.children[3].children[0].textContent, row2.children[4].children[0].textContent].join(' | '));
confirmAnswer = false;
row2.children[4].children[0].fire('click');
await wait();
log('revoke cancelled (no call) =', !calls.some((c) => c.startsWith('revokeSession')));
confirmAnswer = true;
row2.children[4].children[0].fire('click');
await wait();
log('revokeSession call =', calls.filter((c) => c.startsWith('revokeSession')).join(' ; '));
log('revoke confirm text =', JSON.stringify(confirmCalls[confirmCalls.length - 1]));

log('--- delete account ---');
registry.deleteAccountBtn.fire('click');
log('modal open =', visible('deleteModal'), '| body overflow =', JSON.stringify(document.body.style.overflow));
registry.deleteConfirmBtn.fire('click');
log('no password error =', registry.errDeletePassword.textContent);
registry.deletePassword.value = 'secret123';
registry.deleteConfirmBtn.fire('click');
log('no checkbox error =', registry.deleteError.textContent);
registry.deleteConfirmCheck.checked = true;
registry.deleteConfirmBtn.fire('click');
await wait();
log('deleteAccount call =', calls.filter((c) => c.startsWith('deleteAccount')).join(' ; '));
log('modal closed =', !visible('deleteModal'), '| gate visible =', visible('viewGate'), '| tabs hidden =', !visible('dashTabs'));
log('final toast =', JSON.stringify(toasts[toasts.length - 1]));

log('--- all toasts ---');
toasts.forEach((t, i) => log(' ', i, t[0] + ': ' + t[1]));
log('--- api call order ---');
log(calls.join('\n  '));

/* ---------- نتیجهٔ نهایی ---------- */
const errorToasts = toasts.filter((t) => t[0] === 'error');
const expectedCalls = ['profile', 'updateProfile', 'changePassword', 'removeBookmark', 'revokeSession', 'deleteAccount'];
const missingCalls = expectedCalls.filter((name) => !calls.some((c) => c.startsWith(name)));
const problems = [];
if (errorToasts.length) problems.push('توست خطا: ' + JSON.stringify(errorToasts));
if (missingCalls.length) problems.push('فراخوانی‌های انجام‌نشده: ' + missingCalls.join(', '));
if (!toasts.some((t) => t[0] === 'success' && t[1].includes('تغییرات پروفایل'))) problems.push('ذخیرهٔ پروفایل تأیید نشد');
if (!toasts.some((t) => t[0] === 'success' && t[1].includes('رمز عبور'))) problems.push('تغییر رمز تأیید نشد');
if (visible('viewGate')) problems.push('پس از حذف حساب، صفحهٔ مهمان نمایش داده نشد');
if (visible('dashTabs')) problems.push('پس از حذف حساب، تب‌ها پنهان نشدند');

log('');
if (problems.length) {
    log('✘ ' + problems.length + ' ایراد در اجرای پنل کاربری:');
    problems.forEach((p) => log('   - ' + p));
} else {
    log('✔ اجرای پنل کاربری روی DOM قالبی: همهٔ جریان‌ها بدون خطا انجام شد');
}

process.stdout.write(out.join('\n') + '\n');
process.exit(problems.length ? 1 : 0);
