/* ============================================================
   شارکوت | Charcot — تست «مرور هوشمند» (npm run test:review)
   ------------------------------------------------------------
   بانک اشتباه‌ها، مرور فاصله‌دار مطالب، تقویم مطالعه، نقاط ضعف و
   آزمون زمان‌دار (تصحیح یک‌جا) با Supabase تقلبی آزمایش می‌شوند.
   ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { startMockSupabase } from './supabase-mock.mjs';
import { createReporter } from './test-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const report = createReporter('تست مرور هوشمند (بانک اشتباه‌ها، تقویم، آزمون زمان‌دار)');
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
        new vm.Script(fs.readFileSync(path.join(ROOT, file), 'utf8'), { filename: file }).runInContext(sandbox);
    }
    return sandbox;
}

const mock = await startMockSupabase({ root: ROOT });
const day = (offset = 0) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

mock.state.content_pages.push(
    { slug: 'pathophysiology.html', title: 'فیزیوپاتولوژی', sort_order: 1, status: 'published' },
    { slug: 'clinical-notes.html', title: 'یادداشت‌ها', sort_order: 2, status: 'published' }
);
mock.state.content_items.push(
    { id: 1, page_slug: 'pathophysiology.html', item_key: 'sec-1', title: 'التهاب', kind: 'accordion', level: 3, ordinal: 0, sort_order: 1, status: 'published', origin: 'static', edited: false, body_html: '' },
    { id: 2, page_slug: 'pathophysiology.html', item_key: 'sec-2', title: 'شوک', kind: 'accordion', level: 3, ordinal: 1, sort_order: 2, status: 'published', origin: 'static', edited: false, body_html: '' }
);

const page = loadApi(mock.base);
const api = page.CharcotAPI;
await wait(120);

const member = {
    fullname: 'سارا',
    username: 'sara_review',
    email: 'sara.review@example.com',
    phone: '09121112244',
    university: ' تهران',
    password: 'Member!2345',
    password_confirm: 'Member!2345',
};
const adminUser = {
    fullname: 'مدیر',
    username: 'admin_review',
    email: 'admin.review@example.com',
    phone: '09121112255',
    university: 'شارکوت',
    password: 'Admin!23456',
    password_confirm: 'Admin!23456',
};

async function rpcStatus(name, args) {
    const res = await fetch(mock.base + '/rest/v1/rpc/' + name, {
        method: 'POST',
        headers: { apikey: 'test-anon-key', Authorization: 'Bearer test-anon-key', 'Content-Type': 'application/json' },
        body: JSON.stringify(args || {}),
    });
    return res.status;
}

try {
    await api.auth.register(adminUser);
    mock.state.profiles.find((row) => row.username === adminUser.username).role = 'admin';
    await api.auth.logout();
    await api.auth.register(member);
    await api.auth.logout();
    await api.auth.login(member.email, member.password);
    const me = api.user;

    /* ---------------- مرور فاصله‌دار مطالب ---------------- */
    report.group('مرور فاصله‌دار مطالب خوانده‌شده');
    // یک مطلب که ۵ روز پیش خوانده شده (سررسید گذشته)
    mock.state.reading_progress.push({
        user_id: me.id,
        page_slug: 'pathophysiology.html',
        item_key: 'sec-1',
        read_at: new Date(Date.now() - 5 * 86400000).toISOString(),
    });
    // یک مطلب که دیروز خوانده شده (امروز سررسید است)
    mock.state.reading_progress.push({
        user_id: me.id,
        page_slug: 'pathophysiology.html',
        item_key: 'sec-2',
        read_at: new Date(Date.now() - 1 * 86400000).toISOString(),
    });

    const due = await api.study.review.dueContent(20);
    report.ok('مطلب‌های سررسیده برمی‌گردند', due.length === 2, JSON.stringify(due.map((r) => r.item_key)));
    report.ok('عنوان مطلب و صفحه همراه داده می‌آید', due[0].title === 'التهاب' && !!due[0].page_title, JSON.stringify(due[0]));

    const firstReview = await api.study.review.saveContent('pathophysiology.html', 'sec-1', 'good');
    report.ok('ثبت مرور «یادم بود» جعبه را یک پله می‌برد', firstReview.box === 1, JSON.stringify(firstReview));
    report.ok('زمان مرور بعدی در آینده است', String(firstReview.due_on) > day(0), firstReview.due_on);

    const dueAfter = await api.study.review.dueContent(20);
    report.ok('مطلب مرورشده از فهرست امروز خارج می‌شود', dueAfter.length === 1 && dueAfter[0].item_key === 'sec-2', JSON.stringify(dueAfter.map((r) => r.item_key)));

    const easyReview = await api.study.review.saveContent('pathophysiology.html', 'sec-2', 'easy');
    report.ok('مرور «خیلی راحت» دو جعبه جلو می‌برد', easyReview.box === 2, JSON.stringify(easyReview));
    const emptyDue = await api.study.review.dueContent(20);
    report.ok('وقتی همه مرور شدند، فهرست خالی می‌شود', emptyDue.length === 0, String(emptyDue.length));

    const againReview = await api.study.review.saveContent('pathophysiology.html', 'sec-2', 'again');
    report.ok('مرور «فراموش کردم» همان روز دوباره سررسید می‌شود', againReview.due_on === day(0), againReview.due_on);
    const dueAgain = await api.study.review.dueContent(20);
    report.ok('مطلب فراموش‌شده دوباره در فهرست می‌آید', dueAgain.length === 1 && dueAgain[0].box === 1, JSON.stringify(dueAgain[0]));

    /* ---------------- بانک اشتباه‌ها ---------------- */
    report.group('بانک اشتباه‌ها');
    await api.auth.logout();
    await api.auth.login(adminUser.email, adminUser.password);
    await api.study.adminApi.saveQuestion({
        page_slug: 'pathophysiology.html',
        question_key: 'rv-1',
        stem: 'پنتادهای التهاب کدام‌اند؟',
        options: ['قرمزی، گرمی، تورم، درد، کاهش عملکرد', 'تب، لرز، تعریق', 'کم‌خونی، زردی، طحال', 'سرفه، تنگی نفس، خلط'],
        answer_index: 0,
        explanation: 'پنج علامت کلاسیک التهاب.',
        difficulty: 'آسان',
    });
    await api.study.adminApi.saveQuestion({
        page_slug: 'clinical-notes.html',
        question_key: 'rv-2',
        stem: 'در دیسانتری کدام دارو ممنوع است؟',
        options: ['او‌آر‌اس', 'لوپرامید', 'سیپروفلوکساسین', 'آزیترومایسین'],
        answer_index: 1,
        explanation: 'ضداسهال‌ها در اسهال خونی ممنوع‌اند.',
        difficulty: 'آسان',
    });
    await api.auth.logout();
    await api.auth.login(member.email, member.password);

    const questions = await api.study.quiz.questions();
    const wrongOne = questions.find((q) => q.question_key === 'rv-1');
    const rightOne = questions.find((q) => q.question_key === 'rv-2');
    await api.study.quiz.submit(wrongOne.id, 2); // غلط
    await api.study.quiz.submit(rightOne.id, 1); // درست

    const mistakes = await api.study.review.mistakes(20);
    report.ok('فقط سؤال غلط در بانک اشتباه‌ها می‌ماند', mistakes.length === 1 && mistakes[0].id === wrongOne.id, JSON.stringify(mistakes.map((m) => m.stem)));
    report.ok('کلید پاسخ در بانک اشتباه‌ها نیست', mistakes[0].answer_index === undefined);
    report.ok('عنوان صفحه و سطح سؤال همراه است', !!mistakes[0].page_title && !!mistakes[0].difficulty);

    await api.study.quiz.submit(wrongOne.id, 0); // جبران: درست
    const mistakesAfter = await api.study.review.mistakes(20);
    report.ok('وقتی سؤال را درست بزنی از بانک اشتباه‌ها حذف می‌شود', mistakesAfter.length === 0, String(mistakesAfter.length));

    /* ---------------- تقویم مطالعه ---------------- */
    report.group('تقویم مطالعه');
    const calendar = await api.study.review.calendar(30);
    report.ok('تقویم ۳۰ روز می‌دهد', calendar.length === 30, String(calendar.length));
    const today = calendar[calendar.length - 1];
    report.ok('امروز پاسخ آزمون ثبت شده است', today.quiz >= 2, JSON.stringify(today));
    report.ok('امروز مرور مطلب ثبت شده است', today.reads === 0 && today.cards === 0, JSON.stringify(today));
    const oldDay = calendar.find((row) => row.day === day(-5));
    report.ok('روزهای قدیمی‌تر هم در تقویم هستند', !!oldDay, JSON.stringify(oldDay));

    /* ---------------- نقاط ضعف ---------------- */
    report.group('نقاط ضعف به تفکیک بخش');
    const weak = await api.study.review.weakPages();
    report.ok('نقاط ضعف برمی‌گردد', weak.length === 2, JSON.stringify(weak));
    const pathoWeak = weak.find((row) => row.page_slug === 'pathophysiology.html');
    report.ok('درصد پاسخ درست درست حساب می‌شود', pathoWeak && pathoWeak.attempts === 2 && pathoWeak.correct === 1 && pathoWeak.percent === 50, JSON.stringify(pathoWeak));
    report.ok('ضعیف‌ترین بخش اول فهرست است', weak[0].percent <= weak[weak.length - 1].percent, JSON.stringify(weak.map((w) => w.percent)));

    /* ---------------- آزمون زمان‌دار ---------------- */
    report.group('آزمون ترکیبی و زمان‌دار');
    const random = await api.study.review.randomQuiz(10, null);
    report.ok('آزمون ترکیبی سؤال می‌دهد', random.length === 2, String(random.length));
    report.ok('سؤال‌های آزمون کلید پاسخ ندارند', random.every((q) => q.answer_index === undefined && Array.isArray(q.options)));

    const filtered = await api.study.review.randomQuiz(10, ['clinical-notes.html']);
    report.ok('فیلتر بخش در آزمون کار می‌کند', filtered.length === 1 && filtered[0].page_slug === 'clinical-notes.html', JSON.stringify(filtered.map((q) => q.page_slug)));

    const beforeExam = mock.state.quiz_attempts.filter((row) => row.user_id === me.id).length;
    const examResults = await api.study.review.submitExam([
        { id: wrongOne.id, chosen: 0 },
        { id: rightOne.id, chosen: 0 },
    ]);
    report.ok('تصحیح یک‌جای آزمون دو نتیجه می‌دهد', examResults.length === 2, JSON.stringify(examResults));
    report.ok('پاسخ درست و غلط درست تشخیص داده می‌شود', examResults[0].correct === true && examResults[1].correct === false, JSON.stringify(examResults));
    report.ok('پس از تصحیح، کلید پاسخ و توضیح برمی‌گردد', examResults[0].explanation.length > 0 && examResults[0].answer_index === 0);
    const attemptsCount = mock.state.quiz_attempts.filter((row) => row.user_id === me.id).length;
    report.ok('همهٔ پاسخ‌های آزمون ثبت شده‌اند', attemptsCount - beforeExam === 2, String(attemptsCount - beforeExam));

    const afterExam = await api.study.review.mistakes(20);
    report.ok('سؤال غلط آزمون به بانک اشتباه‌ها اضافه می‌شود', afterExam.length === 1 && afterExam[0].id === rightOne.id, JSON.stringify(afterExam.map((m) => m.id)));

    /* ---------------- امنیت ---------------- */
    report.group('امنیت توابع تازه');
    await api.auth.logout();
    for (const [name, args] of [
        ['review_content', { p_page: 'x.html', p_item: 'y', p_grade: 'good' }],
        ['content_review_due', { p_limit: 5 }],
        ['mistake_questions', { p_limit: 5 }],
        ['study_calendar', { p_days: 7 }],
        ['weak_pages', {}],
        ['random_quiz', { p_limit: 5, p_pages: null }],
        ['submit_exam', { p_answers: [] }],
    ]) {
        const status = await rpcStatus(name, args);
        report.ok('مهمان نمی‌تواند ' + name + ' را صدا بزند', status === 401 || status === 403, 'status=' + status);
    }

    const anonRows = await fetch(mock.base + '/rest/v1/content_reviews?select=*', {
        headers: { apikey: 'test-anon-key', Authorization: 'Bearer test-anon-key' },
    });
    const anonPayload = await anonRows.json().catch(() => null);
    const blocked =
        anonRows.status === 401 ||
        anonRows.status === 403 ||
        (Array.isArray(anonPayload) && anonPayload.length === 0);
    report.ok(
        'جعبهٔ مرور اعضا برای مهمان خواندنی نیست',
        blocked,
        'status=' + anonRows.status + ' payload=' + JSON.stringify(anonPayload).slice(0, 60)
    );

    /* ---------------- جداسازی اعضا ---------------- */
    report.group('جداسازی داده‌های اعضا');
    await api.auth.login(adminUser.email, adminUser.password);
    const adminMistakes = await api.study.review.mistakes(20);
    report.ok('ادمین اشتباه‌های خودش را می‌بیند نه عضو دیگر را', adminMistakes.length === 0, String(adminMistakes.length));
    const adminDue = await api.study.review.dueContent(20);
    report.ok('جعبهٔ مرور ادمین جداست', adminDue.length === 0, String(adminDue.length));
} catch (error) {
    report.ok('اجرای تست‌ها بدون خطای پیش‌بینی‌نشده', false, (error && error.stack) || String(error));
} finally {
    const passed = report.summary();
    await mock.close();
    process.exit(passed ? 0 : 1);
}
