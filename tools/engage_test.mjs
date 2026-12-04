/* ============================================================
   شارکوت | Charcot — تست «تعامل کاربران» (npm run test:engage)
   ------------------------------------------------------------
   گزارش خطا، پرسش و پاسخ با تأیید ادمین، امتیاز مفیدبودن و
   فهرست «تازه‌ها» — همه با Supabase تقلبی.
   ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { startMockSupabase } from './supabase-mock.mjs';
import { createReporter } from './test-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const report = createReporter('تست تعامل کاربران (گزارش خطا، پرسش و پاسخ، امتیاز)');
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
        encodeURIComponent,
        decodeURIComponent,
        parseInt,
        parseFloat,
        isNaN,
        document,
        localStorage,
        location: { origin: 'https://arshiaeliasy.github.io', pathname: '/charcot/clinical-notes.html', hash: '', search: '' },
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
    slug: 'clinical-notes.html',
    title: 'یادداشت‌های بالینی',
    sort_order: 1,
    status: 'published',
    updated_at: new Date().toISOString(),
});
mock.state.content_items.push(
    {
        id: 1,
        page_slug: 'clinical-notes.html',
        item_key: 'case-1',
        title: 'کیس اسهال',
        subtitle: 'پسر ۶ ساله',
        kind: 'accordion',
        level: 3,
        ordinal: 0,
        sort_order: 1,
        status: 'published',
        origin: 'static',
        edited: false,
        body_html: '<p>متن</p>',
        updated_at: new Date().toISOString(),
    },
    {
        id: 2,
        page_slug: 'clinical-notes.html',
        item_key: 'old-1',
        title: 'مطلب قدیمی',
        kind: 'accordion',
        level: 3,
        ordinal: 1,
        sort_order: 2,
        status: 'published',
        origin: 'static',
        edited: false,
        body_html: '<p>متن قدیمی</p>',
        updated_at: new Date(Date.now() - 400 * 86400000).toISOString(),
    }
);

const attempt = (fn) =>
    Promise.resolve()
        .then(fn)
        .then(() => null)
        .catch((error) => error);

const page = loadApi(mock.base);
const api = page.CharcotAPI;
await wait(120);

const adminUser = {
    fullname: 'مدیر شارکوت',
    username: 'admin_engage',
    email: 'admin.engage@example.com',
    phone: '09121114455',
    university: 'شارکوت',
    password: 'Admin!23456',
    password_confirm: 'Admin!23456',
};
const memberA = {
    fullname: 'سارا محمدی',
    username: 'sara_engage',
    email: 'sara.engage@example.com',
    phone: '09121114466',
    university: 'تهران',
    password: 'Member!2345',
    password_confirm: 'Member!2345',
};
const memberB = {
    fullname: 'رضا کریمی',
    username: 'reza_engage',
    email: 'reza.engage@example.com',
    phone: '09121114477',
    university: 'شیراز',
    password: 'Member!2345',
    password_confirm: 'Member!2345',
};

async function anonGet(pathname) {
    const res = await fetch(mock.base + pathname, {
        headers: { apikey: 'test-anon-key', Authorization: 'Bearer test-anon-key' },
    });
    return { status: res.status, payload: await res.json().catch(() => null) };
}

async function anonRpc(name, args) {
    const res = await fetch(mock.base + '/rest/v1/rpc/' + name, {
        method: 'POST',
        headers: { apikey: 'test-anon-key', Authorization: 'Bearer test-anon-key', 'Content-Type': 'application/json' },
        body: JSON.stringify(args || {}),
    });
    return { status: res.status, payload: await res.json().catch(() => null) };
}

try {
    await api.auth.register(adminUser);
    mock.state.profiles.find((row) => row.username === adminUser.username).role = 'admin';
    await api.auth.logout();
    await api.auth.register(memberA);
    await api.auth.logout();
    await api.auth.register(memberB);
    await api.auth.logout();

    report.group('گزارش خطای محتوایی');
    const guestReport = await attempt(() =>
        api.engage.report({ page_slug: 'clinical-notes.html', message: 'گزارش آزمایشی برای تست' })
    );
    report.ok('کاربر واردنشده نمی‌تواند گزارش بدهد', !!guestReport, guestReport && guestReport.message);

    await api.auth.login(memberA.email, memberA.password);

    const shortReport = await attempt(() => api.engage.report({ page_slug: 'clinical-notes.html', message: 'کم' }));
    report.ok('گزارش خیلی کوتاه رد می‌شود', !!shortReport && shortReport.code === 'TOO_SHORT', shortReport && shortReport.message);

    const saved = await api.engage.report({
        page_slug: 'clinical-notes.html',
        item_key: 'case-1',
        item_title: 'کیس اسهال',
        kind: 'error',
        message: 'دوز لوپرامید در این کیس اشتباه نوشته شده است.',
        contact: '@sara',
    });
    report.ok('گزارش ثبت می‌شود', !!saved.report && saved.report.status === 'new', JSON.stringify(saved.report));
    report.ok('پیام تشکر فارسی برمی‌گردد', /ممنون/.test(saved.message), saved.message);

    const mine = await api.engage.myReports();
    report.ok('کاربر گزارش‌های خودش را می‌بیند', mine.length === 1 && mine[0].kind === 'error');

    await api.auth.logout();
    const anonReports = await anonGet('/rest/v1/content_reports?select=*');
    const reportsBlocked =
        anonReports.status === 401 ||
        anonReports.status === 403 ||
        (Array.isArray(anonReports.payload) && anonReports.payload.length === 0);
    report.ok('گزارش‌ها برای مهمان خواندنی نیست', reportsBlocked, 'status=' + anonReports.status);

    await api.auth.login(adminUser.email, adminUser.password);
    const queue = await api.engage.admin.reports('new');
    report.ok('گزارش در صف ادمین دیده می‌شود', queue.length === 1 && queue[0].item_key === 'case-1', JSON.stringify(queue.map((r) => r.kind)));

    const counts = await api.engage.admin.counts();
    report.ok('شمارش صف برای نشان ادمین درست است', counts.reports === 1, JSON.stringify(counts));

    await api.engage.admin.setReportStatus(queue[0].id, 'done', 'اصلاح شد');
    const doneQueue = await api.engage.admin.reports('done');
    report.ok('تغییر وضعیت گزارش کار می‌کند', doneQueue.length === 1 && doneQueue[0].admin_note === 'اصلاح شد', JSON.stringify(doneQueue[0] && doneQueue[0].status));

    await api.auth.login(memberA.email, memberA.password);
    const mineAfter = await api.engage.myReports();
    report.ok('کاربر وضعیت جدید گزارشش را می‌بیند', mineAfter[0].status === 'done' && mineAfter[0].admin_note === 'اصلاح شد');

    report.group('پرسش و پاسخ با تأیید ادمین');
    await api.engage.ask({ page_slug: 'clinical-notes.html', item_key: 'case-1', question: 'منظور از تنسموس در این کیس چیست؟' });
    const myQuestions = await api.engage.questions('clinical-notes.html', 'case-1');
    report.ok('پرسش خودم را می‌بینم (در انتظار تأیید)', myQuestions.length === 1 && myQuestions[0].status === 'pending');

    await api.auth.logout();
    await api.auth.login(memberB.email, memberB.password);
    const otherQuestions = await api.engage.questions('clinical-notes.html', 'case-1');
    report.ok('کاربر دیگر پرسش تأییدنشده را نمی‌بیند', otherQuestions.length === 0, String(otherQuestions.length));

    await api.auth.logout();
    await api.auth.login(adminUser.email, adminUser.password);
    const pending = await api.engage.admin.questions('pending');
    report.ok('پرسش در صف ادمین است', pending.length === 1 && pending[0].author_label === 'سارا', JSON.stringify(pending.map((q) => q.author_label)));
    const pendingCounts = await api.engage.admin.counts();
    report.ok('شمارش پرسش‌های در انتظار درست است', pendingCounts.questions === 1, JSON.stringify(pendingCounts));

    await api.engage.admin.answerQuestion(pending[0].id, 'تنسموس یعنی احساس دفع مکرر بدون تخلیهٔ کامل.', true);
    const approved = await api.engage.admin.questions('approved');
    report.ok('پاسخ ثبت و پرسش تأیید می‌شود', approved.length === 1 && approved[0].answered_by === adminUser.fullname, JSON.stringify(approved[0] && approved[0].status));

    const anonQna = await anonGet('/rest/v1/qna?select=id,question,answer,status');
    report.ok('پرسش تأییدشده برای همه (حتی مهمان) دیده می‌شود', Array.isArray(anonQna.payload) && anonQna.payload.length === 1 && anonQna.payload[0].answer.length > 5, JSON.stringify(anonQna.payload));

    await api.auth.logout();
    await api.auth.login(memberB.email, memberB.password);
    const nowVisible = await api.engage.questions('clinical-notes.html', 'case-1');
    report.ok('کاربر دیگر حالا پاسخ را می‌بیند', nowVisible.length === 1 && nowVisible[0].answer.length > 5);

    // تلاش کاربر عادی برای تأییدکردن پرسش خودش
    await api.auth.logout();
    await api.auth.login(memberA.email, memberA.password);
    const own = await api.engage.questions('clinical-notes.html', 'case-1');
    if (own[0]) {
        await fetch(mock.base + '/rest/v1/qna?id=eq.' + own[0].id, {
            method: 'PATCH',
            headers: {
                apikey: 'test-anon-key',
                Authorization: 'Bearer ' + (page.localStorage.getItem('charcot-sb-session') ? JSON.parse(page.localStorage.getItem('charcot-sb-session')).access_token : ''),
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ answer: 'پاسخ جعلی', status: 'approved' }),
        });
        const afterHack = mock.state.qna.find((row) => row.id === own[0].id);
        report.ok('کاربر عادی نمی‌تواند پرسش خودش را تأیید یا پاسخ‌دار کند', afterHack.answer === 'تنسموس یعنی احساس دفع مکرر بدون تخلیهٔ کامل.', afterHack.answer.slice(0, 30));
    } else {
        report.ok('کاربر عادی نمی‌تواند پرسش خودش را تأیید یا پاسخ‌دار کند', false, 'پرسش پیدا نشد');
    }

    report.group('امتیاز مفیدبودن');
    await api.engage.rate('clinical-notes.html', 'case-1', 5);
    await api.auth.logout();
    await api.auth.login(memberB.email, memberB.password);
    await api.engage.rate('clinical-notes.html', 'case-1', 3);

    const summary = await api.engage.ratings('clinical-notes.html');
    report.ok('میانگین امتیاز درست حساب می‌شود', summary.length === 1 && summary[0].average === 4 && summary[0].votes === 2, JSON.stringify(summary));

    const anonSummary = await anonRpc('item_ratings_summary', { p_page: 'clinical-notes.html' });
    report.ok('میانگین امتیاز برای مهمان هم قابل خواندن است', anonSummary.status === 200 && anonSummary.payload[0].average === 4, JSON.stringify(anonSummary.payload));
    report.ok('میانگین بدون افشای هویت رأی‌دهنده‌هاست', anonSummary.payload[0].user_id === undefined && anonSummary.payload[0].item_key === 'case-1');

    const myRatings = await api.engage.myRatings('clinical-notes.html');
    report.ok('هر کاربر امتیاز خودش را می‌بیند', myRatings.length === 1 && myRatings[0].rating === 3, JSON.stringify(myRatings));

    const badRating = await api.engage
        .rate('clinical-notes.html', 'case-1', 99)
        .then((res) => res)
        .catch((error) => error);
    report.ok('امتیاز خارج از محدوده به ۵ محدود می‌شود', badRating.rating === 5, JSON.stringify(badRating));

    const anonRatings = await anonGet('/rest/v1/item_ratings?select=*');
    const ratingsBlocked =
        anonRatings.status === 401 ||
        anonRatings.status === 403 ||
        (Array.isArray(anonRatings.payload) && anonRatings.payload.length === 0);
    report.ok('جدول امتیازها برای مهمان بسته است', ratingsBlocked, 'status=' + anonRatings.status);

    await api.auth.logout();
    await api.auth.login(adminUser.email, adminUser.password);
    const adminRatings = await api.engage.admin.ratings();
    report.ok('ادمین گزارش امتیازها را می‌بیند', adminRatings.length === 1 && adminRatings[0].title === 'کیس اسهال', JSON.stringify(adminRatings));

    report.group('فهرست تازه‌ها');
    const updates = await api.engage.recentUpdates(60, 20);
    report.ok('تازه‌ها برمی‌گردد', Array.isArray(updates) && updates.length >= 1, String(updates.length));
    report.ok('مطلب قدیمی در بازهٔ ۶۰ روز نیست', !updates.some((row) => row.item_key === 'old-1'), JSON.stringify(updates.map((u) => u.item_key)));
    report.ok('عنوان صفحه و زمان تغییر همراه است', !!updates[0].page_title && !!updates[0].updated_at, JSON.stringify(updates[0]));

    const anonUpdates = await anonRpc('recent_updates', { p_days: 60, p_limit: 10 });
    report.ok('مهمان هم می‌تواند تازه‌ها را ببیند', anonUpdates.status === 200 && Array.isArray(anonUpdates.payload), 'status=' + anonUpdates.status);
} catch (error) {
    report.ok('اجرای تست‌ها بدون خطای پیش‌بینی‌نشده', false, (error && error.stack) || String(error));
} finally {
    const passed = report.summary();
    await mock.close();
    process.exit(passed ? 0 : 1);
}
