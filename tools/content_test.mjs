/* ============================================================
   شارکوت | Charcot — تست «محتوای غنی» (npm run test:content)
   ------------------------------------------------------------
   آپلود عکس/PDF، زمان‌بندی انتشار، تاریخچهٔ ویرایش و بازگردانی،
   و متن آمادهٔ ورود گروهی — همه با Supabase تقلبی.
   ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { startMockSupabase } from './supabase-mock.mjs';
import { createReporter } from './test-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const report = createReporter('تست محتوای غنی (رسانه، زمان‌بندی انتشار، تاریخچهٔ ویرایش)');
const wait = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

function loadApi(base) {
    const store = new Map();
    const localStorage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
    };
    const document = {
        readyState: 'complete',
        addEventListener: () => {},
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
        Blob,
        File: typeof File !== 'undefined' ? File : undefined,
        encodeURIComponent,
        decodeURIComponent,
        parseInt,
        parseFloat,
        isNaN,
        document,
        localStorage,
        location: { origin: 'https://arshiaeliasy.github.io', pathname: '/charcot/admin.html', hash: '', search: '' },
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
        new vm.Script(fs.readFileSync(path.join(ROOT, file), 'utf8'), { filename: file }).runInContext(sandbox);
    }
    return sandbox;
}

const mock = await startMockSupabase({ root: ROOT });
mock.state.content_pages.push({
    slug: 'pathophysiology.html',
    title: 'فیزیوپاتولوژی',
    description: '',
    sort_order: 1,
    status: 'published',
    updated_at: new Date().toISOString(),
});

const page = loadApi(mock.base);
const api = page.CharcotAPI;
await wait(120);

const adminUser = {
    fullname: 'مدیر',
    username: 'admin_media',
    email: 'admin.media@example.com',
    phone: '09121113344',
    university: 'شارکوت',
    password: 'Admin!23456',
    password_confirm: 'Admin!23456',
};
const member = {
    fullname: 'کاربر',
    username: 'user_media',
    email: 'user.media@example.com',
    phone: '09121113355',
    university: 'تهران',
    password: 'Member!2345',
    password_confirm: 'Member!2345',
};

async function anonList(pathname) {
    const res = await fetch(mock.base + pathname, {
        headers: { apikey: 'test-anon-key', Authorization: 'Bearer test-anon-key' },
    });
    return { status: res.status, payload: await res.json().catch(() => null) };
}

try {
    await api.auth.register(adminUser);
    mock.state.profiles.find((row) => row.username === adminUser.username).role = 'admin';
    await api.auth.logout();
    await api.auth.register(member);
    await api.auth.logout();

    /* ---------------- آپلود رسانه ---------------- */
    report.group('آپلود عکس و PDF');
    await api.auth.login(member.email, member.password);
    const memberUpload = await Promise.resolve()
        .then(() => api.admin.uploadMedia(new File([Buffer.from('x')], 'hack.png', { type: 'image/png' })))
        .then(() => null)
        .catch((error) => error);
    report.ok('عضو عادی نمی‌تواند فایل آپلود کند', !!memberUpload, memberUpload && memberUpload.message);

    await api.auth.logout();
    await api.auth.login(adminUser.email, adminUser.password);

    const badType = await Promise.resolve()
        .then(() => api.admin.uploadMedia(new File([Buffer.from('<script>')], 'evil.html', { type: 'text/html' })))
        .then(() => null)
        .catch((error) => error);
    report.ok('فایل غیرمجاز (HTML) رد می‌شود', !!badType && badType.code === 'BAD_TYPE', badType && badType.message);

    const tooBig = await Promise.resolve()
        .then(() => api.admin.uploadMedia({ name: 'big.png', type: 'image/png', size: 20 * 1024 * 1024 }))
        .then(() => null)
        .catch((error) => error);
    report.ok('فایل بیش از ۱۰ مگابایت رد می‌شود', !!tooBig && tooBig.code === 'TOO_BIG', tooBig && tooBig.message);

    const image = new File([Buffer.from('fake-png-bytes')], 'ecg-case.png', { type: 'image/png' });
    const uploaded = await api.admin.uploadMedia(image, { folder: 'pathophysiology' });
    report.ok('ادمین فایل را آپلود می‌کند', !!uploaded.url && uploaded.path.indexOf('pathophysiology/') === 0, JSON.stringify(uploaded));
    report.ok('آدرس عمومی فایل درست ساخته می‌شود', uploaded.url.indexOf('/storage/v1/object/public/charcot-media/') !== -1, uploaded.url);

    const snippet = api.admin.mediaSnippet(uploaded);
    report.ok('قطعهٔ HTML تصویر ساخته می‌شود', snippet.indexOf('<img src="' + uploaded.url + '"') === 0 && snippet.indexOf('alt="ecg-case.png"') !== -1, snippet);

    const pdf = new File([Buffer.from('%PDF-1.4')], 'notes.pdf', { type: 'application/pdf' });
    const uploadedPdf = await api.admin.uploadMedia(pdf, { folder: 'pathophysiology' });
    report.ok('آپلود PDF هم کار می‌کند', uploadedPdf.url.indexOf('.pdf') !== -1, uploadedPdf.url);
    report.ok('قطعهٔ HTML فایل PDF لینک می‌سازد', api.admin.mediaSnippet(uploadedPdf).indexOf('<a href=') === 0);

    const listed = await api.admin.listMedia('pathophysiology', 20);
    report.ok('فهرست فایل‌های آپلودشده برمی‌گردد', listed.files.length === 2, JSON.stringify(listed.files.map((f) => f.name)));
    report.ok('اطلاعات حجم و نوع فایل همراه است', listed.files[0].size > 0 && !!listed.files[0].type, JSON.stringify(listed.files[0]));

    const removed = await api.admin.deleteMedia([uploadedPdf.path]);
    const afterDelete = await api.admin.listMedia('pathophysiology', 20);
    report.ok('حذف فایل کار می‌کند', removed.ok === true && afterDelete.files.length === 1, JSON.stringify(afterDelete.files.map((f) => f.name)));

    /* ---------------- زمان‌بندی انتشار ---------------- */
    report.group('زمان‌بندی انتشار');
    const future = new Date(Date.now() + 3 * 86400000).toISOString();
    const created = await api.admin.createItem({
        page_slug: 'pathophysiology.html',
        title: 'مطلب زمان‌بندی‌شده',
        body_html: '<p>این مطلب باید بعداً منتشر شود.</p>',
        level: 3,
        status: 'published',
        publish_at: future,
    });
    report.ok('مطلب زمان‌بندی‌شده ساخته می‌شود', !!created.item && created.item.publish_at !== null, JSON.stringify(created.item && created.item.publish_at));

    const anonFuture = await anonList('/rest/v1/content_items?select=item_key,title&status=eq.published');
    const visibleFuture = (anonFuture.payload || []).some((row) => row.title === 'مطلب زمان‌بندی‌شده');
    report.ok('مطلب آینده برای کاربران عادی دیده نمی‌شود', visibleFuture === false, JSON.stringify(anonFuture.payload));

    const adminItems = await api.admin.items('pathophysiology.html');
    report.ok('ادمین مطلب زمان‌بندی‌شده را می‌بیند', adminItems.items.some((row) => row.title === 'مطلب زمان‌بندی‌شده'));

    await api.admin.updateItem(created.item.id, {
        title: 'مطلب منتشرشده',
        body_html: '<p>حالا منتشر شده است.</p>',
        status: 'published',
        publish_at: new Date(Date.now() - 60000).toISOString(),
    });
    const anonPast = await anonList('/rest/v1/content_items?select=item_key,title&status=eq.published');
    report.ok('بعد از رسیدن زمان، مطلب برای همه دیده می‌شود', (anonPast.payload || []).some((row) => row.title === 'مطلب منتشرشده'), JSON.stringify(anonPast.payload));

    /* ---------------- تاریخچهٔ ویرایش ---------------- */
    report.group('تاریخچهٔ ویرایش و بازگردانی');
    const revisions = await api.admin.revisions('pathophysiology.html', created.item.item_key);
    report.ok('تاریخچه پس از ویرایش ثبت می‌شود', revisions.length >= 1, String(revisions.length));

    const allRevisions = await api.admin.revisions('pathophysiology.html');
    const firstRevision = allRevisions[0];
    report.ok('نسخهٔ قبلی شامل متن قدیمی است', !!firstRevision && !!firstRevision.snapshot, JSON.stringify(firstRevision && firstRevision.snapshot.title));
    report.ok('نام ویرایشگر در تاریخچه ثبت می‌شود', firstRevision.actor_label === adminUser.username, String(firstRevision.actor_label));

    // چند ویرایش پشت‌سرهم → سقف ۲۰ نسخه
    for (let i = 0; i < 24; i += 1) {
        await api.admin.updateItem(created.item.id, {
            title: 'مطلب منتشرشده',
            body_html: '<p>نسخهٔ ' + i + '</p>',
            status: 'published',
            publish_at: new Date(Date.now() - 60000).toISOString(),
        });
    }
    const capped = mock.state.content_revisions.filter((row) => row.item_key === created.item.item_key);
    report.ok('تعداد نسخه‌های نگه‌داشته‌شده محدود است (۲۰)', capped.length <= 20, String(capped.length));

    const freshRevisions = await api.admin.revisions('pathophysiology.html');
    const targetRevision = freshRevisions[freshRevisions.length - 1];
    if (targetRevision) {
        const restored = await api.admin.restoreRevision(targetRevision.id);
        report.ok(
            'بازگردانی نسخهٔ قبلی کار می‌کند',
            restored.item.body_html === (targetRevision.snapshot.body_html || ''),
            JSON.stringify({ got: restored.item.body_html, want: targetRevision.snapshot.body_html })
        );
    } else {
        report.ok('بازگردانی نسخهٔ قبلی کار می‌کند', false, 'نسخه‌ای برای بازگردانی پیدا نشد');
    }

    await api.auth.logout();
    const anonRevisions = await anonList('/rest/v1/content_revisions?select=*');
    const blocked =
        anonRevisions.status === 401 ||
        anonRevisions.status === 403 ||
        (Array.isArray(anonRevisions.payload) && anonRevisions.payload.length === 0);
    report.ok('تاریخچهٔ ویرایش برای مهمان خواندنی نیست', blocked, 'status=' + anonRevisions.status);

    await api.auth.login(member.email, member.password);
    const memberRevisions = await api.admin
        .revisions('pathophysiology.html')
        .then((rows) => rows.length)
        .catch(() => 'blocked');
    report.ok('عضو عادی به تاریخچه دسترسی ندارد', memberRevisions === 'blocked' || memberRevisions === 0, String(memberRevisions));
} catch (error) {
    report.ok('اجرای تست‌ها بدون خطای پیش‌بینی‌نشده', false, (error && error.stack) || String(error));
} finally {
    const passed = report.summary();
    await mock.close();
    process.exit(passed ? 0 : 1);
}
