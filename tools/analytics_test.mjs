/* ============================================================
   شارکوت | Charcot — تست آمار پیشرفته (npm run test:analytics)
   ------------------------------------------------------------
   ثبت زمان ماندن، میانگین زمان هر صفحه، و نرخ پاسخ درست هر بخش.
   ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { startMockSupabase } from './supabase-mock.mjs';
import { createReporter } from './test-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const report = createReporter('تست آمار پیشرفته (زمان ماندن + نرخ پاسخ)');
const wait = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

function loadApi(base) {
    const store = new Map();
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
        localStorage: {
            getItem: (k) => (store.has(k) ? store.get(k) : null),
            setItem: (k, v) => store.set(k, String(v)),
            removeItem: (k) => store.delete(k),
        },
        location: { origin: 'https://arshiaeliasy.github.io', pathname: '/charcot/clinical-notes.html', hash: '', search: '' },
        history: { replaceState: () => {} },
        CHARCOT_SUPABASE: { url: base, anonKey: 'test-anon-key' },
        fetch: (url, init) => fetch(/^https?:/i.test(url) ? url : base + '/' + String(url).replace(/^\/+/, ''), init),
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
mock.state.content_pages.push({ slug: 'clinical-notes.html', title: 'یادداشت‌ها', sort_order: 1, status: 'published' });

const page = loadApi(mock.base);
const api = page.CharcotAPI;
await wait(120);

const adminUser = {
    fullname: 'مدیر',
    username: 'admin_analytics',
    email: 'admin.analytics@example.com',
    phone: '09121115566',
    university: 'شارکوت',
    password: 'Admin!23456',
    password_confirm: 'Admin!23456',
};
const member = {
    fullname: 'سارا',
    username: 'sara_analytics',
    email: 'sara.analytics@example.com',
    phone: '09121115577',
    university: 'تهران',
    password: 'Member!2345',
    password_confirm: 'Member!2345',
};

try {
    await api.auth.register(adminUser);
    mock.state.profiles.find((row) => row.username === adminUser.username).role = 'admin';
    await api.auth.logout();
    await api.auth.register(member);
    await api.auth.logout();

    report.group('ثبت زمان ماندن');
    await api.study.views.track('clinical-notes.html');
    await api.study.views.track('clinical-notes.html');
    const short = await api.study.views.trackTime('clinical-notes.html', 1);
    report.ok('زمان کمتر از ۳ ثانیه ثبت نمی‌شود', short.ok === false, JSON.stringify(short));
    const long = await api.study.views.trackTime('clinical-notes.html', 90);
    report.ok('زمان معتبر ثبت می‌شود', long.ok === true, JSON.stringify(long));
    await api.study.views.trackTime('clinical-notes.html', 30);
    await api.study.views.trackTime('/charcot/../../etc/passwd', 60);

    await api.auth.login(adminUser.email, adminUser.password);
    const stats = await api.study.views.stats(30);
    const row = stats.pages.find((item) => item.path === 'clinical-notes.html');
    report.ok('بازدیدها شمرده می‌شوند', row && row.hits === 2, JSON.stringify(row));
    report.ok('مجموع زمان ثبت شده است', row && row.seconds === 120, JSON.stringify(row && row.seconds));
    report.ok('میانگین زمان هر بازدید درست است', row && row.avgSeconds === 60, JSON.stringify(row && row.avgSeconds));
    report.ok('مسیر نامعتبر در زمان‌ها ثبت نمی‌شود', !stats.pages.some((item) => item.path.includes('passwd')));
    report.ok('مجموع زمان کل برگردانده می‌شود', stats.totalSeconds >= 120, String(stats.totalSeconds));

    report.group('نرخ پاسخ درست هر بخش');
    await api.study.adminApi.saveQuestion({
        page_slug: 'clinical-notes.html',
        question_key: 'an-1',
        stem: 'سؤال آزمایشی آمار',
        options: ['الف', 'ب', 'ج', 'د'],
        answer_index: 1,
        explanation: 'توضیح',
        difficulty: 'آسان',
    });
    await api.auth.logout();
    await api.auth.login(member.email, member.password);
    const questions = await api.study.quiz.questions('clinical-notes.html');
    await api.study.quiz.submit(questions[0].id, 1);
    await api.study.quiz.submit(questions[0].id, 0);
    await api.study.quiz.submit(questions[0].id, 0);

    await api.auth.logout();
    await api.auth.login(adminUser.email, adminUser.password);
    const quiz = await api.engage.admin.quizStats();
    report.ok('آمار آزمون برمی‌گردد', quiz.length === 1, JSON.stringify(quiz));
    report.ok('نرخ پاسخ درست درست حساب می‌شود', quiz[0].attempts === 3 && quiz[0].correct === 1 && quiz[0].percent === 33, JSON.stringify(quiz[0]));

    await api.auth.logout();
    const anonStats = await fetch(mock.base + '/rest/v1/rpc/admin_quiz_stats', {
        method: 'POST',
        headers: { apikey: 'test-anon-key', Authorization: 'Bearer test-anon-key', 'Content-Type': 'application/json' },
        body: '{}',
    });
    const anonRows = await anonStats.json();
    report.ok('آمار آزمون برای مهمان خالی است', Array.isArray(anonRows) && anonRows.length === 0, JSON.stringify(anonRows));
} catch (error) {
    report.ok('اجرای تست‌ها بدون خطای پیش‌بینی‌نشده', false, (error && error.stack) || String(error));
} finally {
    const passed = report.summary();
    await mock.close();
    process.exit(passed ? 0 : 1);
}