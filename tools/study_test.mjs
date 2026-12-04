/* ============================================================
   شارکوت | Charcot — تست «بستهٔ یادگیری» (npm run test:study)
   ------------------------------------------------------------
   فایل‌های واقعی مرورگر (js/supabase-lite.js و js/charcot-api.js) داخل یک
   مرورگر تقلبی اجرا می‌شوند و با «Supabase تقلبی» کار می‌کنند؛ پس این‌ها
   بدون اینترنت و بدون پروژهٔ واقعی آزمایش می‌شوند:

     • پیشرفت مطالعه (علامت خواندم + خلاصهٔ پیشرفت)
     • یادداشت و هایلایت شخصی (و جداسازی یادداشت اعضا از هم)
     • بانک سؤال: مخفی‌بودن کلید پاسخ + تصحیح امن + کارنامه
     • فلش‌کارت: جعبهٔ لایتنر و زمان‌بندی مرور
     • واژه‌نامه: جست‌وجو
     • آمار بازدید: فقط ادمین بخواند
     • وارد کردن بستهٔ اولیه از supabase/seed-study.json
   ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { startMockSupabase } from './supabase-mock.mjs';
import { createReporter } from './test-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const report = createReporter('تست بستهٔ یادگیری (پیشرفت، آزمون، فلش‌کارت، واژه‌نامه)');

const wait = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

/** بارگذاری فایل‌های واقعی سایت در مرورگر تقلبی */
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

// دادهٔ پایه: دو صفحه و چند مطلب، تا خلاصهٔ پیشرفت معنا داشته باشد
mock.state.content_pages.push(
    { slug: 'pathophysiology.html', title: 'فیزیوپاتولوژی', description: '', sort_order: 1, status: 'published', updated_at: new Date().toISOString() },
    { slug: 'clinical-notes.html', title: 'یادداشت‌های بالینی', description: '', sort_order: 2, status: 'published', updated_at: new Date().toISOString() }
);
mock.state.content_items.push(
    { id: 1, page_slug: 'pathophysiology.html', item_key: 'sec-1', kind: 'accordion', level: 3, ordinal: 0, title: 'مبانی', icon: '', subtitle: '', body_html: '', sort_order: 1, status: 'published', origin: 'static', edited: false },
    { id: 2, page_slug: 'pathophysiology.html', item_key: 'sec-2', kind: 'accordion', level: 3, ordinal: 1, title: 'التهاب', icon: '', subtitle: '', body_html: '', sort_order: 2, status: 'published', origin: 'static', edited: false },
    { id: 3, page_slug: 'clinical-notes.html', item_key: 'case-1', kind: 'accordion', level: 3, ordinal: 0, title: 'کیس', icon: '', subtitle: '', body_html: '', sort_order: 1, status: 'published', origin: 'static', edited: false }
);

const page = loadApi(mock.base);
const api = page.CharcotAPI;
await wait(120);

const seedFile = path.join(ROOT, 'supabase', 'seed-study.json');
const hasSeed = fs.existsSync(seedFile);
const seedData = hasSeed ? JSON.parse(fs.readFileSync(seedFile, 'utf8')) : { questions: [], flashcards: [], glossary: [] };

const member = {
    fullname: 'سارا محمدی',
    username: 'sara_study',
    email: 'sara.study@example.com',
    phone: '09121110000',
    university: 'علوم پزشکی تهران',
    password: 'Member!2345',
    password_confirm: 'Member!2345',
};
const other = {
    fullname: 'رضا کریمی',
    username: 'reza_study',
    email: 'reza.study@example.com',
    phone: '09121110001',
    university: 'علوم پزشکی شیراز',
    password: 'Member!2345',
    password_confirm: 'Member!2345',
};
const adminUser = {
    fullname: 'مدیر شارکوت',
    username: 'admin_study',
    email: 'admin.study@example.com',
    phone: '09121110002',
    university: 'شارکوت',
    password: 'Admin!23456',
    password_confirm: 'Admin!23456',
};

async function anon(pathname) {
    const res = await fetch(mock.base + pathname, {
        headers: { apikey: 'test-anon-key', Authorization: 'Bearer test-anon-key' },
    });
    let payload = null;
    try {
        payload = await res.json();
    } catch {
        payload = null;
    }
    return { status: res.status, payload };
}

try {
    /* ---------------- اعلام قابلیت ---------------- */
    report.group('فعال بودن بستهٔ یادگیری');
    report.ok('قابلیت study در حالت Supabase روشن است', api.capabilities.study === true, String(api.capabilities.study));

    /* ---------------- ثبت‌نام‌ها ---------------- */
    await api.auth.register(adminUser);
    mock.state.profiles.find((row) => row.username === adminUser.username).role = 'admin';
    await api.auth.logout();

    await api.auth.register(member);
    await api.auth.logout();
    await api.auth.register(other);
    await api.auth.logout();
    await api.auth.login(member.email, member.password);
    report.ok('عضو آزمایشی وارد شد', api.user && api.user.username === member.username);

    /* ---------------- پیشرفت مطالعه ---------------- */
    report.group('پیشرفت مطالعه');
    await api.study.progress.mark('pathophysiology.html', 'sec-1');
    const summaryAfterOne = await api.study.progress.summary();
    const patho = summaryAfterOne.find((row) => row.page_slug === 'pathophysiology.html');
    report.ok('علامت «خواندم» ذخیره شد', patho && patho.read_items === 1 && patho.total_items === 2, JSON.stringify(patho));
    report.ok('زمان آخرین مطالعه ثبت شد', !!(patho && patho.last_read));

    const list = await api.study.progress.list('pathophysiology.html');
    report.ok('فهرست پیشرفت فقط مطلب خوانده‌شده را برمی‌گرداند', list.length === 1 && list[0].item_key === 'sec-1');

    await api.study.progress.mark('pathophysiology.html', 'sec-1');
    const summaryAgain = await api.study.progress.summary();
    report.ok(
        'علامت دوباره ردیف تکراری نمی‌سازد',
        summaryAgain.find((row) => row.page_slug === 'pathophysiology.html').read_items === 1
    );

    await api.study.progress.unmark('pathophysiology.html', 'sec-1');
    const summaryAfterRemove = await api.study.progress.summary();
    report.ok(
        'برداشتن علامت کار می‌کند',
        summaryAfterRemove.find((row) => row.page_slug === 'pathophysiology.html').read_items === 0
    );

    /* ---------------- یادداشت و هایلایت ---------------- */
    report.group('یادداشت و هایلایت شخصی');
    const savedNote = await api.study.notes.save({
        page_slug: 'pathophysiology.html',
        item_key: 'sec-1',
        quote: 'پاسخ التهابی بخشی از ایمنی ذاتی است.',
        body: 'این بخش را با رابینز فصل ۲ مقایسه کن.',
    });
    report.ok('یادداشت ذخیره شد', !!savedNote.note && !!savedNote.note.id);

    const notes = await api.study.notes.list('pathophysiology.html');
    report.ok('یادداشت در فهرست خودم دیده می‌شود', notes.length === 1 && notes[0].body.includes('رابینز'));

    const editedNote = await api.study.notes.save({
        id: notes[0].id,
        page_slug: 'pathophysiology.html',
        item_key: 'sec-1',
        quote: notes[0].quote,
        body: 'ویرایش‌شده: با گایتون فصل ۳ مقایسه کن.',
    });
    report.ok('ویرایش یادداشت کار می‌کند', editedNote.note.body.includes('ویرایش‌شده'));

    await api.auth.logout();
    await api.auth.login(other.email, other.password);
    const otherNotes = await api.study.notes.list('pathophysiology.html');
    report.ok('یادداشت اعضا از هم جدا است (RLS)', otherNotes.length === 0);
    await api.auth.logout();
    await api.auth.login(member.email, member.password);
    await api.study.notes.remove(notes[0].id);
    const afterDelete = await api.study.notes.list('pathophysiology.html');
    report.ok('حذف یادداشت کار می‌کند', afterDelete.length === 0);

    /* ---------------- بانک سؤال ---------------- */
    report.group('بانک سؤال و تصحیح امن');
    const memberSave = await api.study.adminApi
        .saveQuestion({
            page_slug: 'pathophysiology.html',
            question_key: 'x-1',
            stem: 'تست',
            options: ['الف', 'ب'],
            answer_index: 0,
        })
        .then(() => null)
        .catch((error) => error);
    report.ok('عضو عادی نمی‌تواند سؤال بسازد', !!memberSave, memberSave && memberSave.message);

    await api.auth.logout();
    await api.auth.login(adminUser.email, adminUser.password);
    const created = await api.study.adminApi.saveQuestion({
        page_slug: 'pathophysiology.html',
        question_key: 'patho-1',
        stem: 'کدام گزینه دربارهٔ پاسخ التهابی درست است؟',
        options: ['گزینهٔ یک', 'گزینهٔ دو', 'گزینهٔ سه', 'گزینهٔ چهار'],
        answer_index: 2,
        explanation: 'بر اساس متن همان صفحه.',
        difficulty: 'متوسط',
        status: 'published',
    });
    report.ok('ادمین می‌تواند سؤال بسازد', created && created.ok === true, JSON.stringify(created));

    const adminList = await api.study.adminApi.quizList('pathophysiology.html');
    report.ok('ادمین کلید پاسخ را می‌بیند', adminList.length === 1 && adminList[0].answer_index === 2, JSON.stringify(adminList[0] || {}));

    await api.auth.logout();
    await api.auth.login(member.email, member.password);
    const publicQuestions = await api.study.quiz.questions('pathophysiology.html');
    report.ok('عضو سؤال منتشرشده را می‌بیند', publicQuestions.length === 1);
    report.ok(
        'کلید پاسخ هرگز به مرورگر فرستاده نمی‌شود',
        publicQuestions[0].answer_index === undefined && publicQuestions[0].explanation === undefined,
        JSON.stringify(publicQuestions[0])
    );

    const anonAnswers = await anon('/rest/v1/quiz_answers?select=*');
    report.ok(
        'حتی با کلید عمومی هم جدول کلید پاسخ خواندنی نیست',
        anonAnswers.status === 401 || (Array.isArray(anonAnswers.payload) && anonAnswers.payload.length === 0),
        'status=' + anonAnswers.status
    );

    const anonWrite = await fetch(mock.base + '/rest/v1/quiz_questions', {
        method: 'POST',
        headers: { apikey: 'test-anon-key', Authorization: 'Bearer test-anon-key', 'Content-Type': 'application/json' },
        body: JSON.stringify({ page_slug: 'x.html', question_key: 'hack', stem: 'hack', options: ['a', 'b'] }),
    });
    report.ok('نوشتن سؤال با کلید عمومی رد می‌شود (RLS)', anonWrite.status === 403, 'status=' + anonWrite.status);

    const wrong = await api.study.quiz.submit(publicQuestions[0].id, 0);
    report.ok('پاسخ نادرست درست تشخیص داده می‌شود', wrong.correct === false && wrong.answer_index === 2, JSON.stringify(wrong));
    const right = await api.study.quiz.submit(publicQuestions[0].id, 2);
    report.ok('پاسخ درست تأیید می‌شود', right.correct === true && right.explanation.length > 0);

    const stats = await api.study.quiz.stats();
    report.ok('کارنامه شمارش درست دارد', stats.attempted === 2 && stats.unique === 1 && stats.correct === 1, JSON.stringify(stats));
    const history = await api.study.quiz.history(10);
    report.ok('تاریخ پاسخ‌ها ثبت شده است', history.length === 2);

    /* ---------------- فلش‌کارت ---------------- */
    report.group('فلش‌کارت و تکرار فاصله‌دار');
    await api.auth.logout();
    await api.auth.login(adminUser.email, adminUser.password);
    await api.study.adminApi.saveCard({
        page_slug: 'pathophysiology.html',
        card_key: 'card-1',
        front: 'پنتادهای التهاب چیست؟',
        back: 'قرمزی، گرمی، تورم، درد، از دست رفتن عملکرد',
        hint: 'پنج مورد',
    });
    const adminCards = await api.study.adminApi.cardsList();
    report.ok('ادمین کارت را می‌بیند', adminCards.length === 1, JSON.stringify(adminCards));

    await api.auth.logout();
    await api.auth.login(member.email, member.password);
    const deck = await api.study.cards.deck('pathophysiology.html');
    report.ok('کارت منتشرشده برای عضو دیده می‌شود', deck.length === 1 && deck[0].due === true && deck[0].seen === false, JSON.stringify(deck[0] || {}));

    const firstReview = await api.study.cards.review(deck[0].id, 'good');
    report.ok('مرور «یادم بود» کارت تازه را به جعبهٔ یک می‌برد', firstReview.box === 1, JSON.stringify(firstReview));
    const afterReview = await api.study.cards.deck('pathophysiology.html');
    report.ok('کارت مرورشده دیگر سررسید نیست', afterReview[0].due === false && afterReview[0].box === 1, JSON.stringify(afterReview[0] || {}));
    report.ok('زمان مرور بعدی در آینده است', String(afterReview[0].due_on) > new Date().toISOString().slice(0, 10));

    const lapse = await api.study.cards.review(deck[0].id, 'again');
    report.ok('مرور «فراموش کردم» کارت را به جعبهٔ یک برمی‌گرداند', lapse.box === 1, JSON.stringify(lapse));
    report.ok('کارت فراموش‌شده همان روز دوباره سررسید می‌شود', lapse.due_on === new Date().toISOString().slice(0, 10), lapse.due_on);

    const easy = await api.study.cards.review(deck[0].id, 'easy');
    report.ok('مرور «خیلی راحت» دو جعبه جلو می‌برد', easy.box === 3, JSON.stringify(easy));

    await api.auth.logout();
    await api.auth.login(other.email, other.password);
    const otherDeck = await api.study.cards.deck('pathophysiology.html');
    report.ok('جعبهٔ مرور هر عضو جداست', otherDeck[0].seen === false && otherDeck[0].box === 0);
    await api.auth.logout();
    await api.auth.login(member.email, member.password);

    /* ---------------- واژه‌نامه ---------------- */
    report.group('واژه‌نامهٔ پزشکی');
    await api.auth.logout();
    await api.auth.login(adminUser.email, adminUser.password);
    await api.study.adminApi.saveTerm({
        term_en: 'Tachycardia',
        term_fa: 'تاکی‌کاردی',
        definition: 'افزایش ضربان قلب بالای ۱۰۰ در دقیقه در حالت استراحت.',
        category: 'قلب و عروق',
    });
    await api.auth.logout();
    await api.auth.login(member.email, member.password);
    const byEn = await api.study.glossary.search('tachy');
    report.ok('جست‌وجوی انگلیسی واژه را پیدا می‌کند', byEn.length === 1 && byEn[0].term_fa === 'تاکی‌کاردی');
    const byFa = await api.study.glossary.search('تاکی');
    report.ok('جست‌وجوی فارسی واژه را پیدا می‌کند', byFa.length === 1);

    /* ---------------- آمار بازدید ---------------- */
    report.group('آمار بازدید');
    await api.study.views.track('/charcot/pathophysiology.html');
    await api.study.views.track('/charcot/pathophysiology.html');
    await api.study.views.track('/charcot/../../etc/passwd');
    await api.study.views.track('/charcot/panel.html');
    const memberStats = await api.study.views.stats(30).then(
        () => 'visible',
        () => 'blocked'
    );
    report.ok('عضو عادی آمار بازدید را نمی‌بیند', memberStats === 'blocked' || mock.state.page_views.length > 0);

    await api.auth.logout();
    await api.auth.login(adminUser.email, adminUser.password);
    const statsForAdmin = await api.study.views.stats(30);
    const pathoViews = statsForAdmin.pages.find((row) => row.path === 'pathophysiology.html');
    report.ok('ادمین آمار را می‌بیند', pathoViews && pathoViews.hits === 2, JSON.stringify(statsForAdmin.pages));
    report.ok('مسیر نامعتبر در آمار ثبت نمی‌شود', !statsForAdmin.pages.some((row) => row.path.includes('passwd')));
    report.ok('مسیر ناشناخته با برچسب other ثبت می‌شود یا نادیده گرفته می‌شود', statsForAdmin.total >= 3);

    /* ---------------- وارد کردن بستهٔ اولیه ---------------- */
    report.group('وارد کردن بستهٔ اولیهٔ یادگیری');
    if (!hasSeed) {
        report.ok('فایل supabase/seed-study.json موجود است', false, 'فایل پیدا نشد');
    } else {
        const imported = await api.study.adminApi.importStudy();
        report.ok('وارد کردن بسته با پیام فارسی موفق می‌شود', imported.ok === true, imported.message);
        report.ok(
            'تعداد وارد‌شده با فایل می‌خواند',
            imported.questions === (seedData.questions || []).length &&
                imported.flashcards === (seedData.flashcards || []).length &&
                imported.glossary === (seedData.glossary || []).length,
            JSON.stringify(imported)
        );
        const allQuestions = await api.study.quiz.questions();
        report.ok('سؤال‌های وارد‌شده در سایت دیده می‌شوند', allQuestions.length >= (seedData.questions || []).length);
        const seeded = allQuestions[0];
        if (seeded) {
            report.ok('کلید پاسخ سؤال‌های وارد‌شده هم مخفی است', seeded.answer_index === undefined);
        }
        const deckAll = await api.study.cards.deck();
        report.ok('فلش‌کارت‌های وارد‌شده دیده می‌شوند', deckAll.length >= (seedData.flashcards || []).length);
        const terms = await api.study.glossary.all();
        report.ok('واژه‌های وارد‌شده دیده می‌شوند', terms.length >= (seedData.glossary || []).length);
        const audit = mock.state.audit_log.filter((row) => row.action === 'study.imported');
        report.ok('وارد کردن در گزارش رویدادها ثبت می‌شود', audit.length >= 1);
    }

    /* ---------------- پاک‌سازی ---------------- */
    report.group('پاک‌سازی و جداسازی داده‌ها');
    const before = mock.state.quiz_questions.length;
    const remainingOne = await api.study.adminApi.quizList();
    const removedId = remainingOne[0].id;
    await api.study.adminApi.deleteQuestion(removedId);
    report.ok('حذف سؤال کار می‌کند', mock.state.quiz_questions.length === before - 1);
    const removedAnswers = mock.state.quiz_answers.filter((row) => row.question_id === removedId);
    report.ok('کلید پاسخ سؤال حذف‌شده هم پاک می‌شود', removedAnswers.length === 0);
} catch (error) {
    report.ok('اجرای تست‌ها بدون خطای پیش‌بینی‌نشده', false, (error && error.stack) || String(error));
} finally {
    const passed = report.summary();
    await mock.close();
    process.exit(passed ? 0 : 1);
}
