/* ============================================================
   شارکوت | Charcot — تست سرتاسری بک‌اند (npm test)
   ------------------------------------------------------------
   یک سرور واقعی با دیتابیس موقت اجرا می‌شود و همهٔ مسیرهای مهم
   (ثبت‌نام، ورود، پنل عضو، پنل ادمین، محتوا و ایندکس جستجو)
   با درخواست‌های HTTP واقعی آزمایش می‌شوند.
   ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import { startTestServer, createReporter, memberPayload, unique, ROOT } from './test-lib.mjs';

const report = createReporter('تست سرتاسری بک‌اند شارکوت');
const server = await startTestServer({ name: 'e2e' });
const member = server.client();
const admin = server.client();

let memberUser = null;
let memberPassword = null;

try {
    /* ---------------- سلامت سرویس و محتوای عمومی ---------------- */
    report.group('سرویس و محتوای عمومی');
    const health = await member.get('/api/health');
    report.ok('GET /api/health وضعیت 200 می‌دهد', health.status === 200, 'status=' + health.status);
    report.ok(
        'سلامت سرویس، صفحه‌ها و بخش‌های محتوا را گزارش می‌کند',
        health.json && health.json.counts && health.json.counts.pages === 11 && health.json.counts.items > 100,
        JSON.stringify(health.json && health.json.counts)
    );

    const site = await member.get('/api/site');
    report.ok(
        'GET /api/site تنظیمات سایت را برمی‌گرداند',
        site.status === 200 && site.json.settings && site.json.settings.hero,
        'status=' + site.status
    );

    const content = await member.get('/api/content?page=clinical-notes.html');
    report.ok(
        'محتوای صفحهٔ یادداشت‌ها خوانده می‌شود (۳۰ بخش)',
        content.status === 200 && content.json.items.length === 30,
        'items=' + (content.json && content.json.items && content.json.items.length)
    );

    const missingPage = await member.get('/api/content?page=nope.html');
    report.ok('صفحهٔ ناموجود ۴۰۴ می‌دهد', missingPage.status === 404, 'status=' + missingPage.status);

    /* ---------------- ثبت‌نام ---------------- */
    report.group('ثبت‌نام اعضای جدید');
    const payload = memberPayload();
    memberPassword = payload.password;
    const reg = await member.register(payload);
    report.ok('ثبت‌نام موفق ۲۰۱ می‌دهد', reg.status === 201, 'status=' + reg.status);
    report.ok(
        'نقش کاربر جدید همیشه «عضو» است',
        reg.json && reg.json.user && reg.json.user.role === 'user',
        JSON.stringify(reg.json && reg.json.user && reg.json.user.role)
    );
    report.ok('هیچ‌وقت رمز عبور در پاسخ برنمی‌گردد', !JSON.stringify(reg.json).includes(payload.password));
    memberUser = reg.json.user;

    const dupEmail = await server.client().register(memberPayload({ email: payload.email }));
    report.ok('ایمیل تکراری رد می‌شود (۴۰۹)', dupEmail.status === 409, 'status=' + dupEmail.status);

    const dupUser = await server.client().register(memberPayload({ username: payload.username }));
    report.ok('نام کاربری تکراری رد می‌شود (۴۰۹)', dupUser.status === 409, 'status=' + dupUser.status);

    const weak = await server.client().register(memberPayload({ password: '12345678', password_confirm: '12345678' }));
    report.ok('رمز ضعیف رد می‌شود (۴۰۰)', weak.status === 400, 'status=' + weak.status);

    const badPhone = await server.client().register(memberPayload({ phone: '12345' }));
    report.ok('موبایل نامعتبر رد می‌شود (۴۰۰)', badPhone.status === 400, 'status=' + badPhone.status);

    const mismatch = await server.client().register(memberPayload({ password_confirm: 'SomethingElse!1' }));
    report.ok('عدم تطابق تکرار رمز رد می‌شود (۴۰۰)', mismatch.status === 400, 'status=' + mismatch.status);

    /* ---------------- ورود و نشست ---------------- */
    report.group('ورود، نشست و خروج');
    const me = await member.get('/api/auth/me');
    report.ok('پس از ثبت‌نام، نشست فعال است', me.status === 200 && me.json.user.id === memberUser.id);

    const byEmail = await server.client().login(payload.email, payload.password);
    report.ok('ورود با ایمیل کار می‌کند', byEmail.status === 200, 'status=' + byEmail.status);
    const byUsername = await server.client().login(payload.username, payload.password);
    report.ok('ورود با نام کاربری کار می‌کند', byUsername.status === 200, 'status=' + byUsername.status);

    const wrong = await server.client().login(payload.email, 'WrongPassword!1');
    report.ok('رمز اشتباه ۴۰۱ می‌دهد', wrong.status === 401, 'status=' + wrong.status);
    report.ok(
        'پیام خطای ورود، وجود حساب را لو نمی‌دهد',
        wrong.json.error.message === 'ایمیل/نام کاربری یا رمز عبور نادرست است.',
        wrong.json.error.message
    );

    const noSession = await server.client().get('/api/auth/me');
    report.ok('بدون کوکی، وضعیت ۴۰۱ است', noSession.status === 401, 'status=' + noSession.status);

    const tempClient = server.client();
    await tempClient.login(payload.email, payload.password);
    const tempLogout = await tempClient.post('/api/auth/logout');
    const afterLogout = await tempClient.get('/api/auth/me');
    report.ok('خروج، نشست را باطل می‌کند', tempLogout.status === 204 && afterLogout.status === 401);

    /* ---------------- پروفایل و رمز عبور ---------------- */
    report.group('پنل کاربری: پروفایل، رمز و نشان‌ها');
    const profile = await member.get('/api/me');
    report.ok(
        'GET /api/me پروفایل، نشان‌ها و نشست‌ها را می‌دهد',
        profile.status === 200 && Array.isArray(profile.json.bookmarks) && Array.isArray(profile.json.sessions),
        'status=' + profile.status
    );
    report.ok('فهرست نشست‌ها نشست فعلی را علامت می‌زند', profile.json.sessions.some((s) => s.current === true));

    const updated = await member.patch('/api/me', { fullname: 'نام تازه', username: payload.username, phone: payload.phone, university: 'دانشگاه تازه' });
    report.ok('ویرایش پروفایل ذخیره می‌شود', updated.status === 200 && updated.json.user.university === 'دانشگاه تازه');

    const other = server.client();
    const otherPayload = memberPayload();
    await other.register(otherPayload);
    const dupUsername = await member.patch('/api/me', { fullname: 'نام', username: otherPayload.username, phone: payload.phone, university: '' });
    report.ok('نام کاربری متعلق به دیگری قابل گرفتن نیست (۴۰۹)', dupUsername.status === 409, 'status=' + dupUsername.status);

    const badCurrent = await member.post('/api/auth/change-password', {
        currentPassword: 'NotMyPassword!1',
        newPassword: 'BrandNew!2345',
        confirmPassword: 'BrandNew!2345',
    });
    report.ok('رمز فعلی اشتباه رد می‌شود (۴۰۰)', badCurrent.status === 400, 'status=' + badCurrent.status);

    const changed = await member.post('/api/auth/change-password', {
        currentPassword: payload.password,
        newPassword: 'BrandNew!2345',
        confirmPassword: 'BrandNew!2345',
    });
    report.ok('تغییر رمز موفق است', changed.status === 200, 'status=' + changed.status);
    const oldLogin = await server.client().login(payload.email, payload.password);
    const newLogin = await server.client().login(payload.email, 'BrandNew!2345');
    report.ok('رمز قبلی دیگر کار نمی‌کند', oldLogin.status === 401, 'status=' + oldLogin.status);
    report.ok('رمز جدید کار می‌کند', newLogin.status === 200, 'status=' + newLogin.status);
    memberPassword = 'BrandNew!2345';

    const bookmark = await member.post('/api/me/bookmarks', { page_slug: 'clinical-notes.html', item_key: 'sle', title: 'لوپوس' });
    report.ok('افزودن نشان ذخیره می‌شود', bookmark.status === 201, 'status=' + bookmark.status);
    const bookmarkAgain = await member.post('/api/me/bookmarks', { page_slug: 'clinical-notes.html', item_key: 'sle' });
    report.ok('افزودن دوبارهٔ یک نشان خطا نمی‌دهد (idempotent)', bookmarkAgain.status === 201);
    const bookmarkList = await member.get('/api/me');
    report.ok('نشان در فهرست پنل دیده می‌شود', bookmarkList.json.bookmarks.some((b) => b.item_key === 'sle'));
    const fakeBookmark = await member.post('/api/me/bookmarks', { page_slug: 'clinical-notes.html', item_key: 'does-not-exist' });
    report.ok('نشان برای بخش ناموجود رد می‌شود (۴۰۴)', fakeBookmark.status === 404, 'status=' + fakeBookmark.status);
    const removed = await member.del('/api/me/bookmarks?page_slug=clinical-notes.html&item_key=sle');
    report.ok('حذف نشان کار می‌کند', removed.status === 204, 'status=' + removed.status);

    /* ---------------- بازیابی رمز ---------------- */
    report.group('بازیابی رمز عبور');
    const forgotKnown = await server.client().post('/api/auth/forgot', { identifier: payload.email });
    const forgotUnknown = await server.client().post('/api/auth/forgot', { identifier: 'ghost_' + Date.now() + '@example.com' });
    report.ok('درخواست بازیابی همیشه پاسخ یکسان می‌دهد (ضد افشای حساب)', forgotKnown.status === 200 && forgotUnknown.status === 200);
    report.ok(
        'متن پاسخ برای حساب موجود و ناموجود یکسان است',
        forgotKnown.json.message === forgotUnknown.json.message
    );

    const adminLogin = await admin.login(server.admin.username, server.admin.password, { adminOnly: true });
    report.ok('ورود ادمین موفق است', adminLogin.status === 200, 'status=' + adminLogin.status);

    const requests = await admin.get('/api/admin/reset-requests');
    const openRequest = requests.json.requests.find((r) => r.user_id === memberUser.id && r.status === 'pending');
    report.ok('درخواست بازیابی در صف ادمین دیده می‌شود', !!openRequest);

    const approved = await admin.post(`/api/admin/reset-requests/${openRequest.id}/approve`);
    report.ok('ادمین می‌تواند لینک بازیابی صادر کند', approved.status === 200 && !!approved.json.link, 'status=' + approved.status);
    const token = decodeURIComponent(approved.json.link.split('reset=')[1]);

    const reset = await server.client().post('/api/auth/reset', {
        token,
        newPassword: 'ResetPass!2345',
        confirmPassword: 'ResetPass!2345',
    });
    report.ok('تعیین رمز جدید با لینک کار می‌کند', reset.status === 200, 'status=' + reset.status);
    const loginAfterReset = await server.client().login(payload.email, 'ResetPass!2345');
    report.ok('ورود با رمز جدید موفق است', loginAfterReset.status === 200, 'status=' + loginAfterReset.status);
    memberPassword = 'ResetPass!2345';

    const reuse = await server.client().post('/api/auth/reset', {
        token,
        newPassword: 'Another!2345',
        confirmPassword: 'Another!2345',
    });
    report.ok('توکن بازیابی یک‌بارمصرف است (۴۰۰)', reuse.status === 400, 'status=' + reuse.status);

    const badToken = await server.client().post('/api/auth/reset', {
        token: 'not-a-real-token',
        newPassword: 'Whatever!2345',
        confirmPassword: 'Whatever!2345',
    });
    report.ok('توکن جعلی رد می‌شود (۴۰۰)', badToken.status === 400, 'status=' + badToken.status);

    /* ---------------- پنل ادمین: محتوا ---------------- */
    report.group('پنل ادمین: مدیریت محتوا');
    const overview = await admin.get('/api/admin/overview');
    report.ok('نمای کلی ادمین بارگذاری می‌شود', overview.status === 200 && overview.json.counts.users >= 2);

    const pages = await admin.get('/api/admin/pages');
    report.ok('فهرست صفحه‌ها با شمارش مطالب می‌آید', pages.status === 200 && pages.json.pages.length === 11);

    const createdItem = await admin.post('/api/admin/items', {
        page_slug: 'clinical-notes.html',
        title: 'نکتهٔ آزمایشی مدیریت محتوا',
        icon: '🧪',
        subtitle: 'زیرعنوان آزمایشی',
        body_html: '<p>واژهٔ یکتای آزمایشی زرقان‌پزشکی برای جستجو.</p>',
    });
    report.ok('افزودن مطلب تازه ۲۰۱ می‌دهد', createdItem.status === 201, 'status=' + createdItem.status);
    const newItem = createdItem.json.item;
    report.ok('مطلب تازه با منبع «admin» ثبت می‌شود', newItem.origin === 'admin');

    const editedItem = await admin.patch(`/api/admin/items/${newItem.id}`, {
        title: 'عنوان ویرایش‌شدهٔ آزمایشی',
        body_html: '<p>متن ویرایش‌شدهٔ آزمایشی.</p>',
        status: 'published',
    });
    report.ok('ویرایش مطلب ذخیره می‌شود', editedItem.status === 200 && editedItem.json.item.title === 'عنوان ویرایش‌شدهٔ آزمایشی');

    const moved = await admin.post(`/api/admin/items/${newItem.id}/move`, { direction: 'up' });
    report.ok('جابه‌جایی مطلب کار می‌کند', moved.status === 200 && moved.json.moved === true, 'status=' + moved.status);

    const siteContent = await server.client().get('/api/content?page=clinical-notes.html');
    report.ok(
        'مطلب تازه در محتوای عمومی صفحه دیده می‌شود',
        siteContent.json.items.some((i) => i.item_key === newItem.item_key && i.origin === 'admin')
    );

    const pageHtmlResponse = await fetch(server.base + '/clinical-notes.html');
    const pageHtml = await pageHtmlResponse.text();
    report.ok('صفحهٔ سروشده بستهٔ تغییرات را در خود دارد', pageHtml.includes('window.__CHARCOT__'));
    report.ok(
        'متن ویرایش‌شده در بستهٔ تزریق‌شده هست',
        pageHtml.includes('متن ویرایش‌شدهٔ آزمایشی') || pageHtml.includes('\\u0645\\u062a\\u0646'),
        'payload'
    );

    const reindex = await admin.post('/api/admin/reindex');
    report.ok('بازسازی ایندکس جستجو موفق است', reindex.status === 200 && reindex.json.sections > 100);
    const indexResponse = await fetch(server.base + '/js/search-index.json');
    const indexText = await indexResponse.text();
    report.ok('مطلب تازه در ایندکس جستجو آمده است', indexText.includes('عنوان ویرایش‌شدهٔ آزمایشی'));

    const hidden = await admin.del(`/api/admin/items/${newItem.id}`);
    report.ok('حذف مطلب افزوده‌شده انجام می‌شود', hidden.status === 200 && hidden.json.mode === 'deleted');

    const staticItem = siteContent.json.items.find((i) => i.origin === 'static' && i.kind === 'accordion');
    const hideStatic = await admin.del(`/api/admin/items/${staticItem.id}`);
    report.ok('پنهان‌کردن مطلب اصلی (بدون حذف فایل) کار می‌کند', hideStatic.status === 200 && hideStatic.json.mode === 'hidden');
    const restoreStatic = await admin.post(`/api/admin/items/${staticItem.id}/restore`);
    report.ok('بازگرداندن مطلب پنهان‌شده کار می‌کند', restoreStatic.status === 200 && restoreStatic.json.item.status === 'published');

    const aboutOriginal = (await admin.get('/api/admin/pages')).json.pages.find((p) => p.slug === 'about-us.html');
    const patchedPage = await admin.patch('/api/admin/pages/about-us.html', { title: 'دربارهٔ ما (آزمایشی)', status: 'published' });
    report.ok('ویرایش مشخصات صفحه کار می‌کند', patchedPage.status === 200 && patchedPage.json.page.title === 'دربارهٔ ما (آزمایشی)');
    await admin.patch('/api/admin/pages/about-us.html', { title: aboutOriginal.title, description: aboutOriginal.description });

    /* ---------------- رندر محتوا روی سرور ---------------- */
    report.group('رندر محتوا روی سرور (بدون وابستگی به جاوااسکریپت)');

    function visibleText(html) {
        return html
            .replace(/<script[\s\S]*?<\/script>/gi, ' ')
            .replace(/<style[\s\S]*?<\/style>/gi, ' ')
            .replace(/<[^>]+>/g, ' ')
            .replace(/&nbsp;/g, ' ')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&#0?39;/g, "'")
            .replace(/\s+/g, ' ')
            .trim();
    }

    const renderedPages = (await admin.get('/api/admin/pages')).json.pages;
    const countMismatch = [];
    for (const page of renderedPages) {
        const items = (await admin.get(`/api/admin/items?page=${page.slug}`)).json.items;
        const publishedCount = items.filter((item) => item.status === 'published').length;
        const html = await (await fetch(`${server.base}/${page.slug}`)).text();
        const rendered = (html.match(/class="accordion-item"/g) || []).length;
        const isAccordion = items.some((item) => item.kind === 'accordion');
        if (isAccordion && rendered !== publishedCount) {
            countMismatch.push(`${page.slug}: rendered=${rendered} published=${publishedCount}`);
        }
        if ((html.match(/<h1/g) || []).length !== 1) countMismatch.push(`${page.slug}: h1 count`);
        if (!html.includes('</main>')) countMismatch.push(`${page.slug}: main missing`);
        if (!html.includes('site-disclaimer')) countMismatch.push(`${page.slug}: disclaimer missing`);
    }
    report.ok(
        `هر ۱۱ صفحه با ساختار سالم و تعداد درست مطالب سرو می‌شود`,
        countMismatch.length === 0,
        countMismatch.join(', ')
    );

    // رندر سمت سرور نباید حتی یک کاراکتر از متن اصلی را کم یا زیاد کند
    const textMismatch = [];
    for (const page of renderedPages) {
        const fileText = visibleText(fs.readFileSync(path.join(ROOT, page.slug), 'utf8'));
        const servedText = visibleText(await (await fetch(`${server.base}/${page.slug}`)).text());
        if (fileText !== servedText) {
            textMismatch.push(`${page.slug} (فایل ${fileText.length} / سرو ${servedText.length})`);
        }
    }
    report.ok(
        'متن همهٔ صفحه‌ها پس از رندر سرور، مو‌به‌مو با فایل اصلی یکی است',
        textMismatch.length === 0,
        textMismatch.slice(0, 3).join(', ')
    );

    const hideTargetItems = (await admin.get('/api/admin/items?page=clinical-notes.html')).json.items;
    const hideTarget = hideTargetItems.find((item) => item.kind === 'accordion' && item.status === 'published');
    const hideTargetText = visibleText(hideTarget.body_html).slice(0, 45);
    const beforeHideHtml = await (await fetch(server.base + '/clinical-notes.html')).text();
    report.ok('پیش از پنهان‌کردن، متن مطلب در خروجی سرور هست', visibleText(beforeHideHtml).includes(hideTargetText));

    await admin.del(`/api/admin/items/${hideTarget.id}`);
    const hiddenHtml = await (await fetch(server.base + '/clinical-notes.html')).text();
    report.ok(
        'مطلب پنهان‌شده واقعاً از HTML سروشده حذف می‌شود (نه فقط با CSS/JS)',
        !visibleText(hiddenHtml).includes(hideTargetText),
        'marker=' + hideTargetText
    );
    report.ok('شناسهٔ مطلب پنهان‌شده در HTML نیست', !hiddenHtml.includes(`id="${hideTarget.item_key}"`));
    await admin.post(`/api/admin/items/${hideTarget.id}/restore`);
    const restoredHtml = await (await fetch(server.base + '/clinical-notes.html')).text();
    report.ok('بعد از بازگرداندن، متن مطلب دوباره در خروجی هست', visibleText(restoredHtml).includes(hideTargetText));

    const uniqueBody = '<p>متن یکتای ویرایش‌شدهٔ مدیر ۸۸۴۴ برای آزمون رندر سرور.</p>';
    await admin.patch(`/api/admin/items/${hideTarget.id}`, { body_html: uniqueBody });
    const editedHtml = await (await fetch(server.base + '/clinical-notes.html')).text();
    report.ok('متن ویرایش‌شده در HTML سروشده دیده می‌شود', visibleText(editedHtml).includes('متن یکتای ویرایش‌شدهٔ مدیر ۸۸۴۴'));
    report.ok('متن قدیمی مطلب از HTML سروشده حذف شده است', !visibleText(editedHtml).includes(hideTargetText));
    await admin.patch(`/api/admin/items/${hideTarget.id}`, { body_html: hideTarget.body_html });

    const renderPage = await admin.patch('/api/admin/pages/about-us.html', {
        title: 'عنوان رندرشدهٔ صفحه ۵۵۳۳',
        description: 'توضیح رندرشدهٔ صفحه ۵۵۳۳',
    });    report.ok('ویرایش مشخصات صفحه ذخیره می‌شود', renderPage.status === 200);
    const aboutHtml = await (await fetch(server.base + '/about-us.html')).text();
    report.ok('عنوان تازهٔ صفحه در h1 خروجی سرور اعمال می‌شود', visibleText(aboutHtml).includes('عنوان رندرشدهٔ صفحه ۵۵۳۳'));
    report.ok(
        'توضیح تازهٔ صفحه در متای description اعمال می‌شود',
        aboutHtml.includes('content="توضیح رندرشدهٔ صفحه ۵۵۳۳"'),
        (aboutHtml.match(/<meta name="description"[^>]*>/) || [''])[0].slice(0, 120)
    );
    await admin.patch('/api/admin/pages/about-us.html', { title: aboutOriginal.title, description: aboutOriginal.description });

    // صفحه‌های دارای پاراگراف معرفی: توضیح ادمین روی متن دیدنی می‌نشیند و
    // توضیح متا (متن سئو) دست‌نخورده می‌ماند.
    const introOriginal = (await admin.get('/api/admin/pages')).json.pages.find((p) => p.slug === 'clinical-notes.html').description;
    await admin.patch('/api/admin/pages/clinical-notes.html', { description: 'توضیح آزمایشی معرفی صفحه ۲۲۱۱' });
    const introHtml = await (await fetch(server.base + '/clinical-notes.html')).text();
    report.ok('توضیح معرفی صفحه در متن دیدنی اعمال می‌شود', visibleText(introHtml).includes('توضیح آزمایشی معرفی صفحه ۲۲۱۱'));
    report.ok(
        'توضیح متا (سئو) دست‌نخورده می‌ماند',
        /<meta name="description" content="(?!توضیح آزمایشی)[^"]+"/.test(introHtml)
    );
    await admin.patch('/api/admin/pages/clinical-notes.html', { description: introOriginal });

    const renderAdd = await admin.post('/api/admin/items', {
        page_slug: 'basic-sciences.html',
        title: 'درس تازهٔ آزمایشی ۷۷۱۱',
        icon: '🆕',
        body_html: '<p>محتوای درس تازه.</p>',
    });
    const basicHtml = await (await fetch(server.base + '/basic-sciences.html')).text();
    report.ok('مطلب افزوده‌شده توسط ادمین در HTML سرور دیده می‌شود', visibleText(basicHtml).includes('درس تازهٔ آزمایشی ۷۷۱۱'));
    report.ok('آیکون مطلب تازه هم رندر می‌شود', basicHtml.includes('🆕'));
    await admin.del(`/api/admin/items/${renderAdd.json.item.id}`);

    const fixedHtml = await (await fetch(server.base + '/basic-sciences.html')).text();
    report.ok(
        'پس از حذف مطلب تازه، صفحه به حالت قبل برمی‌گردد (۱۹ درس)',
        (fixedHtml.match(/class="accordion-item"/g) || []).length === 19,
        'count=' + (fixedHtml.match(/class="accordion-item"/g) || []).length
    );

    const hiddenPage = await admin.patch('/api/admin/pages/case-acs.html', { status: 'hidden' });
    report.ok('پنهان‌کردن کل صفحه کار می‌کند', hiddenPage.status === 200);
    const hiddenPageRes = await fetch(server.base + '/case-acs.html');
    report.ok('صفحهٔ پنهان‌شده برای بازدیدکننده ۴۰۴ می‌شود', hiddenPageRes.status === 404, 'status=' + hiddenPageRes.status);
    await admin.patch('/api/admin/pages/case-acs.html', { status: 'published' });

    /* ---------------- پنل ادمین: تنظیمات ---------------- */
    report.group('پنل ادمین: تنظیمات سایت');
    const settings = await admin.get('/api/admin/settings');
    report.ok('خواندن تنظیمات کار می‌کند', settings.status === 200 && !!settings.json.settings.hero);

    const saved = await admin.put('/api/admin/settings', {
        settings: {
            announcement: { enabled: true, type: 'info', text: 'اطلاعیهٔ آزمایشی', link: 'clinical-notes.html', link_label: 'ببین' },
            hero: { badge: 'نشان آزمایشی', title_html: 'عنوان آزمایشی <span>ویژه</span>', text: 'متن آزمایشی', notes: ['یک', 'دو'], cta_primary: 'شروع', cta_secondary: 'بخش‌ها' },
            stats: [{ value: '۱', label: 'آمار آزمایشی' }],
            faq: [{ q: 'پرسش آزمایشی؟', a: 'پاسخ آزمایشی.' }],
            footer: { about: 'فوتر آزمایشی', tagline: 'برچسب', copyright: 'کپی' },
        },
    });
    report.ok('ذخیرهٔ تنظیمات کار می‌کند', saved.status === 200, 'status=' + saved.status);

    const publicSite = await server.client().get('/api/site');
    report.ok(
        'تنظیمات تازه در API عمومی دیده می‌شود',
        publicSite.json.settings.announcement.enabled === true && publicSite.json.settings.stats[0].label === 'آمار آزمایشی'
    );
    const homeHtml = await (await fetch(server.base + '/index.html')).text();
    report.ok('تنظیمات در بستهٔ صفحهٔ اصلی تزریق می‌شود', homeHtml.includes('اطلاعیهٔ آزمایشی'));

    /* ---------------- پنل ادمین: کاربران ---------------- */
    report.group('پنل ادمین: مدیریت کاربران');
    const users = await admin.get('/api/admin/users?limit=50');
    report.ok('فهرست اعضا آمده است', users.status === 200 && users.json.total >= 2, 'total=' + users.json.total);
    report.ok(
        'حساب ادمین در فهرست اعضا (که فقط اعضا را نشان می‌دهد) نیست',
        users.json.users.every((u) => u.role === 'user')
    );

    const searchUser = await admin.get(`/api/admin/users?q=${encodeURIComponent(payload.username)}`);
    report.ok('جست‌وجوی اعضا کار می‌کند', searchUser.json.users.length >= 1);

    const disabled = await admin.patch(`/api/admin/users/${memberUser.id}`, { status: 'disabled' });
    report.ok('غیرفعال‌سازی عضو کار می‌کند', disabled.status === 200 && disabled.json.user.status === 'disabled');
    const disabledLogin = await server.client().login(payload.email, memberPassword);
    report.ok('عضو غیرفعال نمی‌تواند وارد شود', disabledLogin.status === 403, 'status=' + disabledLogin.status);
    await admin.patch(`/api/admin/users/${memberUser.id}`, { status: 'active' });

    const tempPassword = await admin.post(`/api/admin/users/${memberUser.id}/reset-password`);
    report.ok('ساخت رمز موقت کار می‌کند', tempPassword.status === 200 && typeof tempPassword.json.tempPassword === 'string');
    const tempLogin = await server.client().login(payload.email, tempPassword.json.tempPassword);
    report.ok('ورود با رمز موقت موفق است', tempLogin.status === 200, 'status=' + tempLogin.status);

    const removedUser = await admin.del(`/api/admin/users/${memberUser.id}`);
    report.ok('حذف عضو کار می‌کند', removedUser.status === 200, 'status=' + removedUser.status);
    const gone = await admin.get(`/api/admin/users?q=${encodeURIComponent(payload.username)}`);
    report.ok('عضو حذف‌شده دیگر در فهرست نیست', gone.json.users.length === 0);

    const deleteAdmin = await admin.del('/api/admin/users/1');
    report.ok('حساب ادمین از مسیر مدیریت کاربران حذف نمی‌شود', deleteAdmin.status === 403, 'status=' + deleteAdmin.status);

    /* ---------------- حذف حساب توسط خود عضو ---------------- */
    report.group('حذف حساب توسط خود عضو');
    const selfClient = server.client();
    const selfPayload = memberPayload();
    await selfClient.register(selfPayload);
    const selfWrong = await selfClient.del('/api/me', { password: 'WrongPass!1' });
    report.ok('حذف حساب با رمز اشتباه رد می‌شود (۴۰۰)', selfWrong.status === 400, 'status=' + selfWrong.status);
    const selfOk = await selfClient.del('/api/me', { password: selfPayload.password });
    report.ok('حذف حساب با رمز درست انجام می‌شود', selfOk.status === 200, 'status=' + selfOk.status);
    const selfLogin = await server.client().login(selfPayload.email, selfPayload.password);
    report.ok('حساب حذف‌شده دیگر وارد نمی‌شود', selfLogin.status === 401, 'status=' + selfLogin.status);

    /* ---------------- فایل‌های استاتیک ---------------- */
    report.group('سرو فایل‌های سایت');
    const css = await fetch(server.base + '/css/style.css');
    report.ok('CSS سرو می‌شود', css.status === 200 && (css.headers.get('content-type') || '').includes('text/css'));
    const etag = css.headers.get('etag');
    const cached = await fetch(server.base + '/css/style.css', { headers: { 'If-None-Match': etag } });
    report.ok('ETag و پاسخ ۳۰۴ کار می‌کند', cached.status === 304, 'status=' + cached.status);
    const gzip = await fetch(server.base + '/index.html', { headers: { 'Accept-Encoding': 'gzip' } });
    report.ok('فشرده‌سازی gzip فعال است', gzip.headers.get('content-encoding') === 'gzip');
    const notFound = await fetch(server.base + '/this-page-does-not-exist.html');
    report.ok('صفحهٔ ناموجود ۴۰۴ می‌دهد', notFound.status === 404, 'status=' + notFound.status);
    const panelPage = await fetch(server.base + '/panel.html');
    report.ok('صفحهٔ پنل کاربری سرو می‌شود', panelPage.status === 200);
    const adminPage = await fetch(server.base + '/admin.html');
    report.ok('صفحهٔ پنل ادمین سرو می‌شود', adminPage.status === 200);
    const adminPageText = await adminPage.text();
    report.ok('صفحهٔ ادمین noindex است', adminPageText.includes('noindex'));
} catch (err) {
    report.ok('اجرای بدون خطای غیرمنتظره', false, err && err.stack ? err.stack.split('\n')[0] : String(err));
    console.error(err);
} finally {
    await server.close();
}

const passed = report.summary();
process.exit(passed ? 0 : 1);
