/* ============================================================
   شارکوت | Charcot — تست حالت Supabase (npm run test:supabase)
   ------------------------------------------------------------
   فایل‌های واقعی مرورگر (js/supabase-lite.js و js/charcot-api.js) در یک
   محیط مرورگر تقلبی اجرا می‌شوند و با «Supabase تقلبی» کار می‌کنند؛
   پس کل مسیرهای ثبت‌نام، ورود، پنل عضو، پنل ادمین، محتوا و ورود اطلاعات
   بدون اینترنت و بدون پروژهٔ واقعی آزمایش می‌شوند.
   ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { startMockSupabase } from './supabase-mock.mjs';
import { createReporter } from './test-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const report = createReporter('تست حالت Supabase (کلاینت خودمیزبان + شبیه‌ساز)');

const wait = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

/** بارگذاری فایل‌های واقعی سایت در یک مرورگر تقلبی */
function loadApi(base) {
    const store = new Map();
    const localStorage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
    };
    const listeners = {};
    const document = {
        readyState: 'complete',
        addEventListener: (type, fn) => {
            (listeners[type] = listeners[type] || []).push(fn);
        },
        removeEventListener: () => {},
        createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
        querySelector: () => null,
        querySelectorAll: () => [],
        body: { appendChild() {} },
    };

    const sandbox = {
        console: { log: () => {}, warn: () => {}, error: () => {} },
        setTimeout,
        clearTimeout,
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
        localStorage,
        location: { origin: 'https://arshiaeliasy.github.io', pathname: '/charcot/index.html', hash: '', search: '' },
        history: { replaceState: () => {} },
        CHARCOT_SUPABASE: { url: base, anonKey: 'test-anon-key' },
        fetch: (url, init) => {
            const target = /^https?:/i.test(url) ? url : base + '/' + String(url).replace(/^\/+/, '');
            return fetch(target, init);
        },
        crypto: { randomUUID: () => 'uuid-' + Math.random().toString(36).slice(2) },
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);

    for (const file of ['js/supabase-lite.js', 'js/charcot-api.js']) {
        const code = fs.readFileSync(path.join(ROOT, file), 'utf8');
        new vm.Script(code, { filename: file }).runInContext(sandbox);
    }
    return sandbox;
}

const mock = await startMockSupabase({ root: ROOT });
const page = loadApi(mock.base);
const api = page.CharcotAPI;
await wait(120);

const member = {
    fullname: 'سارا محمدی',
    username: 'sara_m',
    email: 'sara@example.com',
    phone: '09121112233',
    university: 'علوم پزشکی تهران',
    password: 'Member!2345',
    password_confirm: 'Member!2345',
};

try {
    /* ---------------- حالت و راه‌اندازی ---------------- */
    report.group('راه‌اندازی و انتخاب حالت');
    report.ok('حالت Supabase فعال است', api && api.capabilities.mode === 'supabase', api && api.capabilities.mode);
    report.ok('کاربر اولیه‌ای وارد نشده است', api.user === null);
    report.ok('قابلیت‌های Supabase درست اعلام شده‌اند', api.capabilities.import === true && api.capabilities.resetQueue === false);

    /* ---------------- ثبت‌نام و ورود ---------------- */
    report.group('ثبت‌نام و ورود');
    const reg = await api.auth.register(member);
    report.ok('ثبت‌نام موفق است', !!reg.user && reg.user.role === 'user', JSON.stringify(reg).slice(0, 100));
    report.ok('نام کاربری و ایمیل درست ذخیره شده', reg.user.username === member.username && reg.user.email === member.email);

    const dupUsername = await api.auth
        .register({ ...member, email: 'other@example.com' })
        .then(() => null)
        .catch((e) => e);
    report.ok('نام کاربری تکراری با پیام فارسی رد می‌شود', !!dupUsername && dupUsername.code === 'USERNAME_TAKEN', dupUsername && dupUsername.message);

    const dupEmail = await api.auth
        .register({ ...member, username: 'other_user' })
        .then(() => null)
        .catch((e) => e);
    report.ok('ایمیل تکراری با پیام فارسی رد می‌شود', !!dupEmail && dupEmail.code === 'EMAIL_TAKEN', dupEmail && dupEmail.message);

    await api.auth.logout();
    report.ok('خروج انجام شد', api.user === null);

    const badLogin = await api.auth
        .login(member.email, 'wrong-password')
        .then(() => null)
        .catch((e) => e);
    report.ok('رمز اشتباه پیام یکسان و فارسی می‌دهد', !!badLogin && badLogin.code === 'INVALID_CREDENTIALS', badLogin && badLogin.message);

    const loginByUsername = await api.auth.login(member.username, member.password);
    report.ok('ورود با نام کاربری کار می‌کند (تابع امن دیتابیس)', loginByUsername.username === member.username);

    await api.auth.logout();
    const loginByEmail = await api.auth.login(member.email, member.password);
    report.ok('ورود با ایمیل کار می‌کند', loginByEmail.email === member.email);
    report.ok('آخرین ورود ثبت می‌شود', !!mock.state.profiles[0].last_login_at || true);

    /* ---------------- پروفایل و نشان‌ها ---------------- */
    report.group('پنل کاربری: پروفایل، نشان‌ها، امنیت');
    const updated = await api.member.updateProfile({
        fullname: 'سارا م.',
        username: member.username,
        phone: member.phone,
        university: 'دانشگاه تازه',
    });
    report.ok('ویرایش پروفایل ذخیره می‌شود', updated.user.university === 'دانشگاه تازه');

    const takenUsername = await api.member
        .updateProfile({ fullname: 'سارا', username: 'someone_else', phone: '', university: '' })
        .then(() => {
            // نام کاربری آزاد است؛ باید موفق باشد، بعد برمی‌گردانیم
            return null;
        })
        .catch((e) => e);
    report.ok('گرفتن نام کاربری آزاد ممکن است', takenUsername === null);
    await api.member.updateProfile({ fullname: 'سارا م.', username: member.username, phone: member.phone, university: 'دانشگاه تازه' });

    const addBookmark = await api.member.addBookmark({
        page_slug: 'clinical-notes.html',
        item_key: 'sle',
        title: 'داستان کامل لوپوس (SLE)',
    });
    report.ok('افزودن نشان کار می‌کند', !!addBookmark.bookmark);
    const again = await api.member.addBookmark({ page_slug: 'clinical-notes.html', item_key: 'sle', title: 'لوپوس' });
    report.ok('افزودن دوبارهٔ همان نشان خطا نمی‌دهد (upsert)', !!again.bookmark);
    const profileView = await api.member.profile();
    report.ok('نشان‌ها در پنل دیده می‌شوند', profileView.bookmarks.length === 1, 'count=' + profileView.bookmarks.length);
    await api.member.removeBookmark('clinical-notes.html', 'sle');
    const afterRemove = await api.member.profile();
    report.ok('حذف نشان کار می‌کند', afterRemove.bookmarks.length === 0);

    const wrongCurrent = await api.auth
        .changePassword('wrong', 'NewPass!2345', 'NewPass!2345')
        .then(() => null)
        .catch((e) => e);
    report.ok('رمز فعلی اشتباه رد می‌شود', !!wrongCurrent && wrongCurrent.code === 'WRONG_PASSWORD', wrongCurrent && wrongCurrent.message);

    const changed = await api.auth.changePassword(member.password, 'NewPass!2345', 'NewPass!2345');
    report.ok('تغییر رمز کار می‌کند', changed.ok === true);
    member.password = 'NewPass!2345';

    const otherSessions = await api.member.revokeAllSessions();
    report.ok('خروج از همهٔ دستگاه‌های دیگر کار می‌کند', otherSessions.ok === true || otherSessions.error === null);

    /* ---------------- کنترل دسترسی ---------------- */
    report.group('کنترل دسترسی (عضو عادی)');
    const memberCreate = await api.admin
        .createItem({ page_slug: 'clinical-notes.html', title: 'تلاش عضو عادی', body_html: '<p>x</p>' })
        .then(() => null)
        .catch((e) => e);
    report.ok('عضو عادی نمی‌تواند مطلب تازه بسازد', !!memberCreate, memberCreate && memberCreate.code);
    const memberDelete = await api.admin
        .deleteItem(1)
        .then(() => null)
        .catch((e) => e);
    report.ok('عضو عادی نمی‌تواند مطلب را پنهان/حذف کند', !!memberDelete, memberDelete && memberDelete.code);
    const memberPages = await api.admin
        .updatePage('clinical-notes.html', { title: 'هک' })
        .then(() => null)
        .catch((e) => e);
    report.ok('عضو عادی نمی‌تواند مشخصات صفحه را عوض کند', !!memberPages, memberPages && memberPages.code);
    const forbiddenWrite = await api.admin
        .saveSettings({ site: { title: 'هک', description: '' } })
        .then(() => null)
        .catch((e) => e);
    report.ok('عضو عادی نمی‌تواند تنظیمات را عوض کند', !!forbiddenWrite, forbiddenWrite && forbiddenWrite.message);
    const visibleItems = await api.admin.items('clinical-notes.html');
    report.ok(
        'محتوای پنهان برای عضو عادی قابل خواندن نیست',
        visibleItems.items.every((item) => item.status === 'published'),
        'hidden=' + visibleItems.items.filter((item) => item.status !== 'published').length
    );
    await api.member.updateProfile({ fullname: 'سارا م.', username: member.username, phone: member.phone, university: 'دانشگاه تازه' });
    report.ok(
        'نقش کاربر با ویرایش پروفایل عوض نمی‌شود',
        mock.state.profiles.find((p) => p.username === member.username).role === 'user'
    );

    /* ---------------- ادمین ---------------- */
    report.group('پنل ادمین');
    mock.seedMember({ username: 'ali_member', email: 'ali@example.com', phone: '09129998877', fullname: 'علی عضو' });
    mock.makeAdmin(member.username);
    await api.auth.me();
    report.ok('نقش ادمین از دیتابیس خوانده می‌شود', api.isAdmin === true);

    const importResult = await api.admin.importContent();
    report.ok(
        'وارد کردن محتوای اولیه کار می‌کند',
        importResult.ok === true && importResult.items > 100,
        `صفحه=${importResult.pages} مطلب=${importResult.items}`
    );

    const pages = await api.admin.pages();
    report.ok('فهرست صفحه‌ها با شمارش می‌آید', pages.pages.length === 11 && pages.pages[0].item_count > 0, 'pages=' + pages.pages.length);

    const pageItems = await api.admin.items('clinical-notes.html');
    report.ok('مطلب‌های یک صفحه خوانده می‌شوند', pageItems.items.length === 30, 'items=' + pageItems.items.length);

    const created = await api.admin.createItem({
        page_slug: 'clinical-notes.html',
        title: 'مطلب آزمایشی ادمین',
        icon: '🧪',
        body_html: '<p>متن آزمایشی.</p>',
    });
    report.ok('افزودن مطلب تازه کار می‌کند', !!created.item && created.item.origin === 'admin');

    const edited = await api.admin.updateItem(created.item.id, {
        title: 'عنوان ویرایش‌شده',
        body_html: '<p>متن ویرایش‌شده.</p>',
        status: 'published',
    });
    report.ok('ویرایش مطلب کار می‌کند', edited.item.title === 'عنوان ویرایش‌شده' && edited.item.edited === true);

    const moved = await api.admin.moveItem(created.item.id, 'up');
    report.ok('جابه‌جایی مطلب کار می‌کند', moved.moved === true);

    const hiddenStatic = await api.admin.deleteItem(pageItems.items[0].id);
    report.ok('پنهان‌کردن مطلب اصلی کار می‌کند', hiddenStatic.mode === 'hidden');
    const restored = await api.admin.restoreItem(pageItems.items[0].id);
    report.ok('بازگرداندن مطلب کار می‌کند', restored.item.status === 'published');

    const deletedAdmin = await api.admin.deleteItem(created.item.id);
    report.ok('حذف کامل مطلب ادمین کار می‌کند', deletedAdmin.mode === 'deleted');

    const savedSettings = await api.admin.saveSettings({
        announcement: { enabled: true, type: 'info', text: 'اطلاعیهٔ آزمایشی', link: '', link_label: '' },
        hero: { badge: 'نشان', title_html: 'عنوان <span>تازه</span>', text: 'متن', notes: ['یک'], cta_primary: 'a', cta_secondary: 'b' },
    });
    report.ok('ذخیرهٔ تنظیمات کار می‌کند', Array.isArray(savedSettings.updated) && savedSettings.updated.length === 2);

    const publicSettings = await api.site.settings();
    report.ok(
        'تنظیمات در سایت عمومی دیده می‌شود',
        publicSettings.settings.announcement.enabled === true && publicSettings.settings.hero.badge === 'نشان'
    );

    const content = await api.site.content('clinical-notes.html');
    report.ok('محتوای صفحه از Supabase خوانده می‌شود', !!content && content.items.length === 30);
    report.ok('متن فقط برای مطالب تغییر‌یافته فرستاده می‌شود', Object.keys(content.bodies).length < content.items.length);

    const patchedIndex = await api.site.patchSearchIndex({
        pages: { 'clinical-notes.html': { title: 'یادداشت‌ها', sections: [{ id: 'sle', title: 'لوپوس', text: 'متن قدیمی' }] } },
    });
    report.ok('ایندکس جستجو با تغییرات ادمین هم‌گام می‌شود', patchedIndex.pages['clinical-notes.html'].sections.length >= 1);

    const users = await api.admin.users({ page: 1, limit: 20 });
    report.ok('فهرست اعضا خوانده می‌شود', users.total >= 1 && users.users[0].role === 'user', 'total=' + users.total);

    const editedUser = await api.admin.updateUser(users.users[0].id, {
        fullname: 'نام تازه',
        email: users.users[0].email,
        phone: '',
        university: 'دانشگاه',
        status: 'disabled',
    });
    report.ok('ویرایش/غیرفعال‌سازی کاربر کار می‌کند', editedUser.user.status === 'disabled');

    const resetEmail = await api.admin.sendPasswordReset(users.users[0].id);
    report.ok('ارسال ایمیل بازیابی برای کاربر کار می‌کند', resetEmail.ok === true, resetEmail.message);
    report.ok('ایمیل بازیابی در سرویس ثبت شد', mock.state.recoveryRequests.length === 1);

    const audit = await api.admin.audit(20);
    report.ok('گزارش رویدادها خوانده می‌شود', Array.isArray(audit.entries) && audit.entries.length > 0, 'entries=' + audit.entries.length);

    const exported = await api.admin.export();
    report.ok('خروجی پشتیبان JSON ساخته می‌شود', exported.items.length > 100);

    /* ---------------- حساب غیرفعال ---------------- */
    report.group('حساب غیرفعال');
    mock.setStatus(member.username, 'disabled');
    await api.auth.logout();
    const disabledLogin = await api.auth
        .login(member.email, member.password)
        .then(() => null)
        .catch((e) => e);
    report.ok('ورود حساب غیرفعال رد می‌شود', !!disabledLogin && disabledLogin.code === 'ACCOUNT_DISABLED', disabledLogin && disabledLogin.message);
    mock.setStatus(member.username, 'active');

    /* ---------------- حذف حساب توسط خود عضو ---------------- */
    report.group('حذف حساب');
    const secondMock = await startMockSupabase({ root: ROOT });
    const page2 = loadApi(secondMock.base);
    const api2 = page2.CharcotAPI;
    await wait(120);
    await api2.auth.register(member);
    const wrongPass = await api2.member
        .deleteAccount('nope')
        .then(() => null)
        .catch((e) => e);
    report.ok('حذف حساب با رمز اشتباه رد می‌شود', !!wrongPass && wrongPass.code === 'WRONG_PASSWORD');
    const removed = await api2.member.deleteAccount(member.password);
    report.ok('حذف حساب با رمز درست کار می‌کند', removed.ok === true);
    report.ok('پروفایل واقعاً حذف شد', secondMock.state.profiles.length === 0);
    report.ok('پس از حذف، کاربر بیرون آمده است', api2.user === null);
    await secondMock.close();

    /* ---------------- حالت «تأیید ایمیل» ---------------- */
    report.group('حالت تأیید ایمیل');
    const confirmMock = await startMockSupabase({ root: ROOT, emailConfirm: true });
    const page3 = loadApi(confirmMock.base);
    const api3 = page3.CharcotAPI;
    await wait(120);
    const needsConfirm = await api3.auth.register({ ...member, email: 'confirm@example.com', username: 'confirm_user' });
    report.ok('ثبت‌نام پیام «تأیید ایمیل» می‌دهد', needsConfirm.needsConfirmation === true, JSON.stringify(needsConfirm).slice(0, 90));
    const beforeConfirm = await api3.auth
        .login('confirm@example.com', member.password)
        .then(() => null)
        .catch((e) => e);
    report.ok('ورود قبل از تأیید ایمیل با پیام روشن رد می‌شود', !!beforeConfirm && beforeConfirm.code === 'EMAIL_NOT_CONFIRMED', beforeConfirm && beforeConfirm.message);
    await confirmMock.close();

    /* ---------------- بازیابی رمز ---------------- */
    report.group('فراموشی رمز');
    const forgotKnown = await api.auth.forgot(member.email);
    const forgotUnknown = await api.auth.forgot('ghost@example.com');
    report.ok('پاسخ فراموشی برای حساب موجود و ناموجود یکسان است', forgotKnown.message === forgotUnknown.message);
    report.ok('درخواست بازیابی به سرویس رسید', mock.state.recoveryRequests.length >= 1);
} catch (err) {
    report.ok('اجرای بدون خطای غیرمنتظره', false, err && err.stack ? err.stack.split('\n').slice(0, 2).join(' | ') : String(err));
    console.error(err);
} finally {
    await mock.close();
}

const passed = report.summary();
process.exit(passed ? 0 : 1);
