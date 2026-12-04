/* ============================================================
   شارکوت | Charcot — تست‌های امنیتی (npm run test:security)
   ------------------------------------------------------------
   این تست‌ها نقش «مهاجم» را بازی می‌کنند: کنترل دسترسی، CSRF،
   IDOR، افزایش سطح دسترسی، XSS/تزریق، دورزدن مسیر فایل‌ها،
   امنیت نشست و کوکی، محدودیت نرخ، قفل حساب و افشای اطلاعات.
   ============================================================ */

import { startTestServer, createReporter, memberPayload, unique } from './test-lib.mjs';
import { sanitizeHtml } from '../server/content-parse.mjs';

const report = createReporter('تست‌های امنیتی بک‌اند شارکوت');
const bad = []; // برای گزارش خلاصهٔ مسیرهایی که نباید باز باشند

const server = await startTestServer({ name: 'security' });
// سرور دوم با محدودیت نرخ سخت‌گیرانه و مبدأ مجاز مشخص
const strict = await startTestServer({
    name: 'security-strict',
    env: {
        RATE_LOGIN_LIMIT: '4',
        RATE_REGISTER_LIMIT: '2',
        RATE_FORGOT_LIMIT: '1',
        API_ALLOWED_ORIGINS: 'https://allowed.example',
        SAFE_REGISTRATION_MESSAGES: '1',
    },
});

const admin = server.client();
let member = server.client();
let memberData = memberPayload();
let memberUser = null;
let second = server.client();
let secondData = memberPayload();

try {
    /* ============================================================
       ۱) کنترل دسترسی و نقش‌ها
       ============================================================ */
    report.group('کنترل دسترسی (Authorization)');
    const adminLogin = await admin.login(server.admin.username, server.admin.password, { adminOnly: true });
    report.ok('ورود ادمین برای تست‌ها موفق است', adminLogin.status === 200, 'status=' + adminLogin.status);

    await member.register(memberData);
    memberUser = (await member.get('/api/auth/me')).json.user;
    await second.register(secondData);

    const adminEndpoints = [
        ['GET', '/api/admin/overview'],
        ['GET', '/api/admin/pages'],
        ['PATCH', '/api/admin/pages/about-us.html'],
        ['GET', '/api/admin/items?page=clinical-notes.html'],
        ['POST', '/api/admin/items'],
        ['PATCH', '/api/admin/items/1'],
        ['DELETE', '/api/admin/items/1'],
        ['POST', '/api/admin/items/1/restore'],
        ['POST', '/api/admin/items/1/move'],
        ['POST', '/api/admin/items/reorder'],
        ['GET', '/api/admin/users'],
        ['PATCH', '/api/admin/users/1'],
        ['POST', '/api/admin/users/1/reset-password'],
        ['DELETE', '/api/admin/users/1'],
        ['GET', '/api/admin/settings'],
        ['PUT', '/api/admin/settings'],
        ['GET', '/api/admin/reset-requests'],
        ['POST', '/api/admin/reset-requests/1/approve'],
        ['POST', '/api/admin/reset-requests/1/reject'],
        ['POST', '/api/admin/reindex'],
        ['GET', '/api/admin/audit'],
        ['GET', '/api/admin/export'],
    ];

    const memberLeaks = [];
    const anonLeaks = [];
    for (const [method, path] of adminEndpoints) {
        const asMember = await member.request(method, path, { body: {} });
        if (asMember.status !== 403) memberLeaks.push(`${method} ${path} → ${asMember.status}`);
        const anon = server.client();
        const asAnon = await anon.request(method, path, { body: {} });
        if (asAnon.status !== 401) anonLeaks.push(`${method} ${path} → ${asAnon.status}`);
    }
    report.ok(
        `هیچ‌کدام از ${adminEndpoints.length} مسیر ادمین برای عضو عادی باز نیست`,
        memberLeaks.length === 0,
        memberLeaks.join(', ')
    );
    report.ok(
        `همهٔ مسیرهای ادمین بدون ورود، ۴۰۱ می‌دهند`,
        anonLeaks.length === 0,
        anonLeaks.join(', ')
    );

    const memberOnAdminPage = await member.get('/api/admin/users');
    report.ok('عضو عادی فهرست کاربران را نمی‌بیند', memberOnAdminPage.status === 403);

    const meWithAdminFields = await member.patch('/api/me', {
        fullname: 'کاربر عادی',
        username: memberData.username,
        phone: memberData.phone,
        university: 'دانشگاه',
        role: 'admin',
        status: 'active',
        id: 1,
        email: 'hacker@example.com',
    });
    report.ok('نقش کاربر با ویرایش پروفایل تغییر نمی‌کند', meWithAdminFields.json.user.role === 'user');
    report.ok('ایمیل کاربر با ویرایش پروفایل قابل تغییر نیست', meWithAdminFields.json.user.email === memberData.email);
    report.ok('شناسهٔ کاربر قابل جعل نیست', meWithAdminFields.json.user.id === memberUser.id);

    /* ============================================================
       ۲) افزایش سطح دسترسی
       ============================================================ */
    report.group('افزایش سطح دسترسی (Privilege Escalation)');
    const escalate = server.client();
    const escPayload = memberPayload({ role: 'admin', status: 'active', id: 1, must_change_password: false });
    await escalate.register(escPayload);
    const escUser = (await escalate.get('/api/auth/me')).json.user;
    report.ok('ثبت‌نام با فیلد role=admin کاربر عادی می‌سازد', escUser.role === 'user');
    report.ok('شناسهٔ ارسالی در ثبت‌نام نادیده گرفته می‌شود', escUser.id !== 1);

    const roleChange = await admin.patch(`/api/admin/users/${escUser.id}`, { role: 'admin' });
    report.ok('ادمین هم نمی‌تواند عضو را ادمین کند (نقش قفل است)', roleChange.status === 400, 'status=' + roleChange.status);

    const db = server.openDb();
    const adminCount = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get().n;
    report.ok('دقیقاً یک حساب ادمین در دیتابیس وجود دارد', adminCount === 1, 'admins=' + adminCount);
    db.close();

    /* ============================================================
       ۳) CSRF
       ============================================================ */
    report.group('محافظت CSRF');
    const noHeader = await server.client().request('POST', '/api/auth/login', {
        body: { identifier: memberData.email, password: memberData.password },
        csrf: false,
    });
    report.ok('درخواست تغییردهنده بدون هدر X-Charcot رد می‌شود (۴۰۳)', noHeader.status === 403, 'status=' + noHeader.status);

    const evilOrigin = await server.client().request('POST', '/api/auth/login', {
        body: { identifier: memberData.email, password: memberData.password },
        headers: { Origin: 'https://evil.example', 'X-Charcot': '1' },
    });
    report.ok('درخواست از مبدأ متخاصم رد می‌شود (۴۰۳)', evilOrigin.status === 403, 'status=' + evilOrigin.status);

    const sameOrigin = await server.client().request('POST', '/api/auth/login', {
        body: { identifier: memberData.email, password: memberData.password },
        headers: { Origin: server.base, 'X-Charcot': '1' },
    });
    report.ok('درخواست از مبدأ خودِ سایت پذیرفته می‌شود', sameOrigin.status === 200, 'status=' + sameOrigin.status);

    const formPost = await fetch(server.base + '/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ identifier: memberData.email, password: memberData.password }),
    });
    report.ok('ارسال فرم از سایت دیگر (بدون هدر سفارشی) رد می‌شود', formPost.status === 403, 'status=' + formPost.status);

    const corsPreflight = await fetch(server.base + '/api/admin/overview', {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'GET' },
    });
    report.ok(
        'پیش‌پرواز CORS برای مبدأ غیرمجاز، هدر دسترسی نمی‌دهد',
        !corsPreflight.headers.get('access-control-allow-origin')
    );

    /* ============================================================
       ۴) امنیت نشست و کوکی
       ============================================================ */
    report.group('امنیت نشست و کوکی');
    const loginClient = server.client();
    const loginRes = await loginClient.login(memberData.email, memberData.password);
    const setCookie = (loginRes.setCookies || []).join(' | ');
    report.ok('کوکی HttpOnly است (از دسترس جاوااسکریپت خارج)', /HttpOnly/i.test(setCookie), setCookie);
    report.ok('کوکی SameSite دارد', /SameSite=(Lax|Strict|None)/i.test(setCookie), setCookie);
    report.ok('مسیر کوکی محدود به / است', /Path=\//i.test(setCookie), setCookie);
    report.ok('کوکی عمر مشخص دارد', /Max-Age=\d+/i.test(setCookie), setCookie);

    const rawToken = loginClient.jar.get('charcot_session');
    report.ok('توکن نشست تصادفی و بلند است (≥ ۴۰ کاراکتر)', !!rawToken && rawToken.length >= 40, 'len=' + (rawToken || '').length);

    const dbCheck = server.openDb();
    const storedSessions = dbCheck.prepare('SELECT token FROM sessions').all().map((r) => r.token);
    report.ok(
        'توکن خام نشست در دیتابیس ذخیره نمی‌شود (فقط هش)',
        storedSessions.every((token) => token !== rawToken),
        'stored=' + storedSessions.length
    );
    report.ok(
        'هش ذخیره‌شده SHA-256 است',
        storedSessions.every((token) => /^[0-9a-f]{64}$/.test(token))
    );
    dbCheck.close();

    const secondLoginClient = server.client();
    await secondLoginClient.login(memberData.email, memberData.password);
    report.ok(
        'توکن هر ورود متفاوت است (بدون session fixation)',
        secondLoginClient.jar.get('charcot_session') !== rawToken
    );

    const staleClient = server.client();
    staleClient.jar.set('charcot_session', rawToken);
    await loginClient.post('/api/auth/logout');
    const afterLogout = await staleClient.get('/api/auth/me');
    report.ok('توکن باطل‌شده دیگر کار نمی‌کند (۴۰۱)', afterLogout.status === 401, 'status=' + afterLogout.status);

    // نشست منقضی‌شده
    const expireClient = server.client();
    await expireClient.login(memberData.email, memberData.password);
    const expireDb = server.openDb();
    expireDb.prepare("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z' WHERE token = ?").run(
        expireDb.prepare('SELECT token FROM sessions ORDER BY rowid DESC LIMIT 1').get().token
    );
    expireDb.close();
    const expiredUse = await expireClient.get('/api/auth/me');
    report.ok('نشست منقضی‌شده رد می‌شود (۴۰۱)', expiredUse.status === 401, 'status=' + expiredUse.status);

    // تغییر رمز، نشست‌های دیگر را می‌بندد
    const otherSession = server.client();
    await otherSession.login(memberData.email, memberData.password);
    await member.post('/api/auth/change-password', {
        currentPassword: memberData.password,
        newPassword: 'Member!9999Pass',
        confirmPassword: 'Member!9999Pass',
    });
    const otherAfterChange = await otherSession.get('/api/auth/me');
    report.ok('با تغییر رمز، نشست‌های دیگر بسته می‌شوند', otherAfterChange.status === 401, 'status=' + otherAfterChange.status);
    memberData = { ...memberData, password: 'Member!9999Pass' };

    /* ============================================================
       ۵) ذخیرهٔ رمز و توکن
       ============================================================ */
    report.group('ذخیره‌سازی رمز و توکن');
    const dbPass = server.openDb();
    const rows = dbPass.prepare('SELECT username, password_hash, role FROM users').all();
    report.ok(
        'همهٔ رمزها با scrypt هش شده‌اند',
        rows.every((row) => String(row.password_hash).startsWith('scrypt$'))
    );
    report.ok(
        'هیچ رمز خامی در دیتابیس نیست',
        rows.every((row) => !String(row.password_hash).includes(memberData.password))
    );
    report.ok(
        'هش هر کاربر نمک یکتا دارد',
        new Set(rows.map((row) => String(row.password_hash).split('$')[4])).size === rows.length
    );
    dbPass.close();

    const forgotRes = await server.client().post('/api/auth/forgot', { identifier: memberData.email });
    report.ok('درخواست بازیابی ثبت می‌شود', forgotRes.status === 200);
    const issue = await admin.get('/api/admin/reset-requests');
    const pending = issue.json.requests.find((r) => r.user_id === memberUser.id && r.status === 'pending');
    const approved = await admin.post(`/api/admin/reset-requests/${pending.id}/approve`);
    const resetToken = decodeURIComponent(approved.json.link.split('reset=')[1]);
    report.ok('توکن بازیابی بلند و تصادفی است', resetToken.length >= 40, 'len=' + resetToken.length);
    const dbTokens = server.openDb();
    const storedReset = dbTokens.prepare('SELECT token_hash FROM password_resets ORDER BY id DESC LIMIT 1').get().token_hash;
    report.ok('توکن بازیابی هم فقط به‌صورت هش ذخیره می‌شود', storedReset !== resetToken && /^[0-9a-f]{64}$/.test(storedReset));
    dbTokens.close();

    /* ============================================================
       ۶) IDOR (دسترسی به دادهٔ دیگران)
       ============================================================ */
    report.group('دسترسی به دادهٔ دیگران (IDOR)');
    await member.post('/api/me/bookmarks', { page_slug: 'clinical-notes.html', item_key: 'sle' });
    await second.post('/api/me/bookmarks', { page_slug: 'clinical-notes.html', item_key: 'ibs' });
    const memberProfile = await member.get('/api/me');
    const secondProfile = await second.get('/api/me');
    report.ok(
        'هر عضو فقط نشان‌های خودش را می‌بیند',
        memberProfile.json.bookmarks.some((b) => b.item_key === 'sle') &&
            !memberProfile.json.bookmarks.some((b) => b.item_key === 'ibs')
    );
    report.ok(
        'نشان‌های عضو دوم دست‌نخورده می‌ماند',
        secondProfile.json.bookmarks.some((b) => b.item_key === 'ibs')
    );

    const secondSessionId = secondProfile.json.sessions[0].id;
    const stealSession = await member.post('/api/me/sessions/revoke', { id: secondSessionId });
    report.ok('عضو نمی‌تواند نشست عضو دیگر را ببندد (۴۰۴)', stealSession.status === 404, 'status=' + stealSession.status);

    await member.post('/api/me/bookmarks', { page_slug: 'clinical-notes.html', item_key: 'sle' });
    await member.del('/api/me/bookmarks?page_slug=clinical-notes.html&item_key=sle');
    const secondAfter = await second.get('/api/me');
    report.ok('حذف نشان توسط یک عضو، نشان عضو دیگر را پاک نمی‌کند', secondAfter.json.bookmarks.some((b) => b.item_key === 'ibs'));

    const memberSelfDelete = await server.client();
    const tempData = memberPayload();
    await memberSelfDelete.register(tempData);
    await memberSelfDelete.del('/api/me', { password: tempData.password });
    const secondStillThere = await second.get('/api/auth/me');
    report.ok('حذف حساب خودم، حساب‌های دیگر را حذف نمی‌کند', secondStillThere.status === 200);

    /* ============================================================
       ۷) XSS و تزریق محتوا
       ============================================================ */
    report.group('XSS و تزریق محتوا');
    const xssPayload = '<p>متن</p><script>window.__pwned=1</script><img src=x onerror="window.__pwned=2"><a href="javascript:alert(1)">لینک</a>';
    const xssItem = await admin.post('/api/admin/items', {
        page_slug: 'clinical-notes.html',
        title: '</script><script>window.__pwned=3</script>عنوان خطرناک',
        body_html: xssPayload,
    });
    report.ok('ادمین می‌تواند مطلب بسازد (ورودی خطرناک)', xssItem.status === 201, 'status=' + xssItem.status);
    const storedBody = xssItem.json.item.body_html;
    report.ok('تگ script از متن پاک می‌شود', !/<script/i.test(storedBody), storedBody.slice(0, 80));
    report.ok('رویداد درون‌خطی onerror پاک می‌شود', !/onerror/i.test(storedBody), storedBody.slice(0, 80));
    report.ok('آدرس javascript: خنثی می‌شود', !/javascript:/i.test(storedBody), storedBody.slice(0, 80));

    const xssPage = await (await fetch(server.base + '/clinical-notes.html')).text();
    report.ok('صفحهٔ نهایی، اسکریپت تزریقی را اجرا نمی‌کند', !xssPage.includes('<script>window.__pwned'));
    report.ok('خروجی JSON داخل صفحه، تگ script را نمی‌شکند', !xssPage.includes('</script><script>window.__pwned'));
    const xssContent = await server.client().get('/api/content?page=clinical-notes.html');
    const xssItems = xssContent.json.items.filter((i) => i.title.includes('عنوان خطرناک'));
    report.ok('محتوای عمومی هم متن پاک‌شده را برمی‌گرداند', xssItems.every((i) => !/<script/i.test(i.body_html)));
    await admin.del(`/api/admin/items/${xssItem.json.item.id}`);

    const htmlEntity = await admin.post('/api/admin/items', {
        page_slug: 'clinical-notes.html',
        title: '<b>عنوان</b> & "نقل‌قول"',
        body_html: '<p>۵ > ۳ & ۲ < ۴</p>',
    });
    report.ok('عنوان HTML و کاراکترهای خاص بدون خطا ذخیره می‌شود', htmlEntity.status === 201);
    if (htmlEntity.status === 201) await admin.del(`/api/admin/items/${htmlEntity.json.item.id}`);

    /* ============================================================
       ۸) تزریق SQL / نمونهٔ اولیه (Prototype Pollution)
       ============================================================ */
    report.group('تزریق SQL و آلودگی نمونهٔ اولیه');
    const sqlLogin = await server.client().login("' OR 1=1 --", 'anything');
    report.ok('تلاش تزریق SQL در ورود، خطای سرور نمی‌دهد', sqlLogin.status === 401 || sqlLogin.status === 400, 'status=' + sqlLogin.status);
    const sqlSearch = await admin.get("/api/admin/users?q=%27%20OR%201%3D1%20--");
    report.ok('جست‌وجوی مخرب کاربران، خطای سرور نمی‌دهد', sqlSearch.status === 200, 'status=' + sqlSearch.status);
    report.ok('جست‌وجوی مخرب، همهٔ کاربران را برنمی‌گرداند', (sqlSearch.json.users || []).length === 0);
    const sqlPage = await server.client().get("/api/content?page=%27%3B%20DROP%20TABLE%20users%3B--");
    report.ok('پارامتر مخرب صفحه، خطای سرور نمی‌دهد', sqlPage.status === 404, 'status=' + sqlPage.status);
    const healthAfter = await server.client().get('/api/health');
    report.ok('دیتابیس پس از تلاش‌های مخرب سالم است', healthAfter.status === 200 && healthAfter.json.counts.pages === 11);

    const pollution = await admin.put('/api/admin/settings', {
        settings: { __proto__: { polluted: true }, constructor: { prototype: { polluted: true } } },
    });
    report.ok('درخواست آلودگی نمونهٔ اولیه رد می‌شود', pollution.status === 400, 'status=' + pollution.status);
    report.ok('Object.prototype آلوده نشده است', {}.polluted === undefined);

    /* ============================================================
       ۹) اعتبارسنجی ورودی و سقف حجم
       ============================================================ */
    report.group('اعتبارسنجی ورودی و سقف حجم');
    const malformed = await server.client().request('POST', '/api/auth/login', {
        body: '{not-json',
        raw: true,
        headers: { 'Content-Type': 'application/json' },
    });
    report.ok('بدنهٔ JSON خراب، خطای ۴۰۰ می‌دهد', malformed.status === 400, 'status=' + malformed.status);

    let hugeStatus = 0;
    let hugeClosed = false;
    try {
        const huge = await server.client().request('POST', '/api/auth/login', {
            body: '{"identifier":"' + 'a'.repeat(2 * 1024 * 1024) + '"}',
            raw: true,
            headers: { 'Content-Type': 'application/json' },
        });
        hugeStatus = huge.status;
    } catch {
        // اگر سرور پیش از پایان ارسال بدنه پاسخ بدهد و اتصال را ببندد،
        // fetch با خطای شبکه برمی‌گردد؛ هر دو حالت یعنی «بدنه پردازش نشد».
        hugeClosed = true;
    }
    report.ok(
        'بدنهٔ بیش از حد بزرگ رد می‌شود (۴۱۳ یا قطع اتصال)',
        hugeStatus === 413 || hugeClosed,
        hugeStatus ? 'status=' + hugeStatus : 'connection closed'
    );

    const longTitle = await admin.post('/api/admin/items', {
        page_slug: 'clinical-notes.html',
        title: 'ط'.repeat(5000),
        body_html: '<p>x</p>',
    });
    report.ok('عنوان بیش از حد بلند رد می‌شود (۴۰۰)', longTitle.status === 400, 'status=' + longTitle.status);

    const badStatus = await admin.post('/api/admin/items', {
        page_slug: 'clinical-notes.html',
        title: 'عنوان معتبر',
        body_html: '<p>x</p>',
        status: 'published; DROP TABLE users',
    });
    report.ok('مقدار غیرمجاز در فیلد وضعیت رد می‌شود (۴۰۰)', badStatus.status === 400, 'status=' + badStatus.status);

    const unknownRoute = await server.client().get('/api/does-not-exist');
    report.ok('مسیر ناشناختهٔ API، ۴۰۴ می‌دهد', unknownRoute.status === 404, 'status=' + unknownRoute.status);
    const wrongMethod = await server.client().put('/api/auth/login', { identifier: 'x' });
    report.ok('متد نادرست، ۴۰۵ می‌دهد', wrongMethod.status === 405, 'status=' + wrongMethod.status);

    /* ============================================================
       ۱۰) محافظت از فایل‌های حساس
       ============================================================ */
    report.group('محافظت از فایل‌های حساس و دورزدن مسیر');
    const protectedPaths = [
        '/.env',
        '/.env.example',
        '/package.json',
        '/server/index.mjs',
        '/SERVER/index.mjs',
        '/Server/config.mjs',
        '/server/config.mjs',
        '/data/charcot.db',
        '/DATA/charcot.db',
        '/Data/session-secret',
        '/data/session-secret',
        '/tools/test-lib.mjs',
        '/TOOLS/test-lib.mjs',
        '/..%2f.env',
        '/%2e%2e%2f.env',
        '/%2e%2e/%2e%2e/.env',
        '/js/../../.env',
        '/js/..%2f..%2f.env',
        '/..\\..\\.env',
        '/server/../.env',
        '/index.html%00.png',
    ];
    const leaks = [];
    for (const path of protectedPaths) {
        const res = await fetch(server.base + path);
        if (res.status === 200) {
            leaks.push(path + ' → 200');
            bad.push(path);
        }
    }
    report.ok(
        `هیچ‌کدام از ${protectedPaths.length} مسیر حساس قابل خواندن نیست`,
        leaks.length === 0,
        leaks.join(', ')
    );

    const dbText = await fetch(server.base + '/data/charcot.db');
    report.ok('فایل دیتابیس از طریق وب قابل دانلود نیست', dbText.status !== 200 && !(await dbText.text()).includes('SQLite'));

    /* ============================================================
       ۱۱) هدرهای امنیتی و افشای اطلاعات
       ============================================================ */
    report.group('هدرهای امنیتی و افشای اطلاعات');
    const html = await fetch(server.base + '/index.html');
    report.ok('هدر CSP روی صفحه‌های HTML هست', !!html.headers.get('content-security-policy'));
    report.ok('هدر X-Frame-Options تنظیم شده است', html.headers.get('x-frame-options') === 'SAMEORIGIN');
    report.ok('هدر nosniff تنظیم شده است', html.headers.get('x-content-type-options') === 'nosniff');

    const apiRes = await server.client().get('/api/site');
    report.ok('پاسخ‌های API کش نمی‌شوند', /no-store/.test(apiRes.headers.get('cache-control') || ''));
    report.ok('پاسخ API هدر nosniff دارد', apiRes.headers.get('x-content-type-options') === 'nosniff');

    const healthText = (await server.client().get('/api/health')).text;
    report.ok('سلامت سرویس مسیر فایل‌های سرور را لو نمی‌دهد', !/[A-Za-z]:\\|\/Users\/|charcote\/server/.test(healthText), healthText.slice(0, 120));

    const errText = (await server.client().get('/api/does-not-exist')).text;
    report.ok('پیام خطای ۴۰۴ عمومی است', !/at |node:internal|\.mjs/.test(errText), errText.slice(0, 120));

    /* ============================================================
       ۱۲) قفل حساب و محدودیت نرخ
       ============================================================ */
    report.group('قفل حساب و محدودیت نرخ');
    const victim = server.client();
    const victimData = memberPayload();
    await victim.register(victimData);
    let lockStatus = 0;
    for (let i = 0; i < 9; i += 1) {
        const res = await server.client().login(victimData.email, 'WrongPassword!' + i);
        lockStatus = res.status;
        if (res.status === 423) break;
    }
    report.ok('پس از چند تلاش ناموفق، حساب قفل می‌شود (۴۲۳)', lockStatus === 423, 'last=' + lockStatus);
    const lockedCorrect = await server.client().login(victimData.email, victimData.password);
    report.ok('در حالت قفل، رمز درست هم پذیرفته نمی‌شود', lockedCorrect.status === 423, 'status=' + lockedCorrect.status);

    const victimProfile = server.openDb().prepare('SELECT id FROM users WHERE email = ?').get(victimData.email);
    await admin.patch(`/api/admin/users/${victimProfile.id}`, { status: 'active' });
    const unlocked = await server.client().login(victimData.email, victimData.password);
    report.ok('ادمین می‌تواند قفل حساب را باز کند', unlocked.status === 200, 'status=' + unlocked.status);

    // سرور با محدودیت سخت‌گیرانه
    const strictClient = strict.client();
    const strictMember = memberPayload();
    await strictClient.register(strictMember);
    const firstLogin = await strict.client().login(strictMember.email, strictMember.password);
    report.ok('در سرور سخت‌گیر، اولین ورود موفق است', firstLogin.status === 200, 'status=' + firstLogin.status);
    let rateLimited = false;
    for (let i = 0; i < 8; i += 1) {
        const res = await strict.client().login(strictMember.email, 'Bad!' + i);
        if (res.status === 429) {
            rateLimited = true;
            break;
        }
    }
    report.ok('محدودیت نرخ ورود فعال است (۴۲۹)', rateLimited);

    const strictReg = strict.client();
    await strictReg.register(memberPayload());
    await strictReg.register(memberPayload());
    const thirdRegister = await strictReg.register(memberPayload());
    report.ok('محدودیت نرخ ثبت‌نام فعال است (۴۲۹)', thirdRegister.status === 429, 'status=' + thirdRegister.status);

    const strictForgot = strict.client();
    await strictForgot.post('/api/auth/forgot', { identifier: strictMember.email });
    const secondForgot = await strictForgot.post('/api/auth/forgot', { identifier: strictMember.email });
    report.ok('محدودیت نرخ درخواست بازیابی فعال است (۴۲۹)', secondForgot.status === 429, 'status=' + secondForgot.status);

    /* ============================================================
       ۱۳) مبدأ مجاز (برای سایت روی دامنهٔ دیگر)
       ============================================================ */
    report.group('CORS برای دامنهٔ مجاز');
    const allowedPreflight = await fetch(strict.base + '/api/site', {
        headers: { Origin: 'https://allowed.example' },
    });
    report.ok(
        'مبدأ مجاز، هدر دسترسی می‌گیرد',
        allowedPreflight.headers.get('access-control-allow-origin') === 'https://allowed.example'
    );
    const evilPreflight = await fetch(strict.base + '/api/site', {
        headers: { Origin: 'https://evil.example' },
    });
    report.ok('مبدأ غیرمجاز هیچ هدر دسترسی نمی‌گیرد', !evilPreflight.headers.get('access-control-allow-origin'));

    /* ============================================================
       ۱۴) افشای اطلاعات در خطاهای احراز هویت
       ============================================================ */
    report.group('افشای اطلاعات حساب');
    const unknownUser = await server.client().login('ghost_' + Date.now() + '@example.com', 'SomePass!123');
    const wrongPass = await server.client().login(memberData.email, 'SomePass!123');
    report.ok(
        'پیام خطای «کاربر ناموجود» و «رمز غلط» یکسان است',
        unknownUser.json.error.message === wrongPass.json.error.message,
        unknownUser.json.error.message + ' / ' + wrongPass.json.error.message
    );
    report.ok('کد خطای هر دو یکسان است', unknownUser.json.error.code === wrongPass.json.error.code);
    /* ============================================================
       ۱۵) پاک‌سازی HTML: مجموعهٔ حمله (رگرسیون پس از بازبینی امنیتی)
       ============================================================ */
    report.group('پاک‌سازی HTML (آزمون مجموعهٔ حمله)');
    const ALLOWED = new Set([
        'p', 'br', 'hr', 'strong', 'b', 'em', 'i', 'u', 's', 'small', 'sup', 'sub', 'mark', 'code',
        'pre', 'kbd', 'blockquote', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'h2', 'h3', 'h4', 'h5', 'h6',
        'a', 'span', 'div', 'section', 'article', 'aside', 'figure', 'figcaption', 'img', 'table',
        'caption', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'details', 'summary',
    ]);
    const payloads = [
        '<img src=x onerror=alert(1)',                                   // تگ بسته‌نشده (یافتهٔ بحرانی بازبینی)
        '<p>ok</p><img src=x onerror=alert(1)',
        '<p>ok</p><img/src=x/onerror=alert(1)>',
        '<IMG SRC=x ONERROR=alert(1)>',
        '<div onclick=alert(1)>x</div>',
        '<body onload=alert(1)>',
        '<svg/onload=alert(1)>',
        '<svg><script>alert(1)</script></svg>',
        '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
        '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>',
        '<a href="jav&#x61;script:alert(1)">x</a>',
        '<a href="java\tscript:alert(1)">x</a>',
        '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">x</a>',
        '<scr<script>ipt>alert(1)</script>',
        '<!--<img src=x onerror=alert(1)>-->',
        '<p title="</p><script>alert(1)</script>">x</p>',
        '<textarea></textarea><script>alert(1)</script>',
        '<details open ontoggle=alert(1)>x</details>',
        '<p>متن سالم <strong>پررهنگ</strong></p>',
    ];

    const sanitizerProblems = [];
    for (const payload of payloads) {
        const clean = sanitizeHtml(payload);
        const lower = clean.toLowerCase();
        if (/<script/i.test(clean)) sanitizerProblems.push('script باقی ماند: ' + payload);
        if (/<iframe|<svg|<math|srcdoc/i.test(clean)) sanitizerProblems.push('تگ ممنوع باقی ماند: ' + payload);
        // رویداد درون‌خطی فقط وقتی خطرناک است که داخل یک تگ باشد
        if (/<[^>]*\son[a-z]+\s*=/i.test(clean)) sanitizerProblems.push('رویداد درون‌خطی داخل تگ: ' + payload);
        if (/<[^>]*\son[a-z]+\s*=/i.test(lower)) sanitizerProblems.push('رویداد درون‌خطی داخل تگ: ' + payload);
        if (/javascript:/i.test(clean)) sanitizerProblems.push('javascript: باقی ماند: ' + payload);
        if (/\u0000/.test(clean)) sanitizerProblems.push('نال بایت باقی ماند: ' + payload);
        // ویژگی ساختاری: هر «<» در خروجی باید آغاز یک تگ مجاز باشد
        for (const m of clean.matchAll(/<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9:-]*)/g)) {
            if (!ALLOWED.has(m[2].toLowerCase())) sanitizerProblems.push(`تگ غیرمجاز «${m[2]}» در خروجی: ${payload}`);
        }
        for (const m of clean.matchAll(/</g)) {
            const rest = clean.slice(m.index);
            if (!/^<\s*\/?\s*[a-zA-Z]/.test(rest)) sanitizerProblems.push('«<» بدون تگ معتبر: ' + payload);
        }
        // اجرای دوباره روی خروجی نباید تغییر مخربی بدهد
        if (sanitizeHtml(clean) !== clean) sanitizerProblems.push('پاک‌سازی idempotent نیست: ' + payload);
    }
    report.ok(
        `${payloads.length} حملهٔ XSS خنثی می‌شود و ساختار خروجی سالم است`,
        sanitizerProblems.length === 0,
        sanitizerProblems.slice(0, 4).join(' | ')
    );
    report.ok(
        'متن سالم دست‌نخورده می‌ماند',
        sanitizeHtml('<p>متن سالم <strong>پررنگ</strong> و <a href="basic-sciences.html">لینک</a></p>').includes('<strong>پررنگ</strong>')
    );
    report.ok(
        'لینک خطرناک حذف و لینک سالم حفظ می‌شود',
        !sanitizeHtml('<a href="javascript:alert(1)">x</a>').includes('javascript:') &&
            sanitizeHtml('<a href="clinical-notes.html#sle">x</a>').includes('href="clinical-notes.html#sle"')
    );

    // همان حمله از مسیر واقعی: ذخیره در دیتابیس و بررسی HTML سروشده
    const unclosed = await admin.post('/api/admin/items', {
        page_slug: 'clinical-notes.html',
        title: 'آزمون تگ بسته‌نشده',
        body_html: '<p>probe</p><img src=x onerror=alert(1)',
    });
    report.ok('ذخیرهٔ متن با تگ بسته‌نشده پذیرفته می‌شود', unclosed.status === 201);
    const unclosedPage = await (await fetch(server.base + '/clinical-notes.html')).text();
    report.ok(
        'تگ بسته‌نشده در HTML سروشده اجرایی نمی‌شود',
        !/<[^>]*onerror\s*=/i.test(unclosedPage) && !/<img src=x/i.test(unclosedPage),
        (unclosedPage.match(/.{0,30}onerror.{0,30}/i) || [''])[0]
    );
    report.ok('متن باقی‌مانده به‌صورت متن ساده escape شده است', unclosedPage.includes('&lt;img src=x'));
    await admin.del(`/api/admin/items/${unclosed.json.item.id}`);

    /* ============================================================
       ۱۶) دورزدن «پنهان‌سازی صفحه» با نام‌های جایگزین ویندوز
       ============================================================ */
    report.group('دورزدن پنهان‌سازی صفحه (حروف بزرگ، 8.3، ADS)');
    await admin.patch('/api/admin/pages/case-sepsis.html', { status: 'hidden' });
    const hiddenVariants = [
        '/case-sepsis.html',
        '/CASE-SEPSIS.HTML',
        '/Case-Sepsis.html',
        '/case-sepsis.HTML',
        '/case-sepsis.html::$DATA',
        '/CASE-SEPSIS~1.HTM',
    ];
    const variantLeaks = [];
    for (const variant of hiddenVariants) {
        const res = await fetch(server.base + variant);
        if (res.status === 200) {
            const text = await res.text();
            if (text.includes('case-sepsis') || text.includes('سپسیس') || text.includes('accordion-item')) {
                variantLeaks.push(`${variant} → 200`);
            }
        }
    }
    report.ok(
        `صفحهٔ پنهان‌شده با هیچ نام جایگزینی سرو نمی‌شود (${hiddenVariants.length} حالت)`,
        variantLeaks.length === 0,
        variantLeaks.join(', ')
    );
    await admin.patch('/api/admin/pages/case-sepsis.html', { status: 'published' });

    /* ============================================================
       ۱۷) جعل هدرهای پروکسی
       ============================================================ */
    report.group('جعل هدرهای پروکسی (X-Forwarded-*)');
    const spoofedLogin = await server.client().request('POST', '/api/auth/login', {
        body: { identifier: memberData.email, password: memberData.password },
        headers: { Origin: 'http://evil.example', 'X-Forwarded-Host': 'evil.example', 'X-Charcot': '1' },
    });
    report.ok(
        'جعل X-Forwarded-Host مبدأ متخاصم را مجاز نمی‌کند (۴۰۳)',
        spoofedLogin.status === 403,
        'status=' + spoofedLogin.status
    );

    const spoofedPrefixed = await fetch(server.base + '/api/site', {
        headers: { Origin: 'http://evil.example', 'X-Forwarded-Host': 'evil.example' },
    });
    report.ok(
        'هدر CORS برای مبدأ متخاصم (حتی با X-Forwarded-Host) صادر نمی‌شود',
        !spoofedPrefixed.headers.get('access-control-allow-origin')
    );

    const spoofedProto = await server.client().request('POST', '/api/auth/login', {
        body: { identifier: memberData.email, password: memberData.password },
        headers: { 'X-Forwarded-Proto': 'https' },
    });
    report.ok('جعل X-Forwarded-Proto ورود را نمی‌شکند', spoofedProto.status === 200, 'status=' + spoofedProto.status);

    // چرخش X-Forwarded-For نباید محدودیت نرخ را دور بزند (TRUST_PROXY خاموش است)
    const strictRotate = strict.client();
    let rotated = 0;
    for (let i = 0; i < 8; i += 1) {
        const res = await strict.client().request('POST', '/api/auth/login', {
            body: { identifier: 'ghost' + i + '@example.com', password: 'Nope!12345' },
            headers: { 'X-Forwarded-For': `10.9.9.${i}` },
        });
        if (res.status !== 429) rotated += 1;
    }
    report.ok(
        'چرخش X-Forwarded-For محدودیت نرخ ورود را دور نمی‌زند',
        rotated < 8,
        'پاسخ‌های بدون ۴۲۹: ' + rotated
    );

    /* ============================================================
       ۱۸) خطاهای مسیر و پارامتر
       ============================================================ */
    report.group('پارامترهای خراب مسیر');
    const badParam = await admin.request('PATCH', '/api/admin/pages/%zz', { body: { title: 'x' } });
    report.ok('کدگذاری خراب در پارامتر مسیر، ۴۰۰ می‌دهد (نه ۵۰۰)', badParam.status === 400, 'status=' + badParam.status);
    const badParam2 = await admin.request('PATCH', '/api/admin/users/%E0%A4%A', { body: { fullname: 'x' } });
    report.ok('پارامتر یونیکد خراب هم ۴۰۰ می‌دهد', badParam2.status === 400, 'status=' + badParam2.status);

    /* ============================================================
       ۱۹) سرو نشدن مستندات و پشتیبان‌ها
       ============================================================ */
    report.group('فایل‌های غیرعمومی در ریشهٔ سایت');
    const nonPublic = ['/README.md', '/BACKEND.md', '/DATABASE.md', '/supabase/schema.sql', '/backup-charcot/index.html', '/.gitignore', '/js/../README.md'];
    const exposed = [];
    for (const path of nonPublic) {
        const res = await fetch(server.base + path);
        if (res.status === 200) exposed.push(path);
    }
    report.ok(`هیچ‌کدام از ${nonPublic.length} فایل غیرعمومی سرو نمی‌شود`, exposed.length === 0, exposed.join(', '));

    /* ============================================================
       ۲۰) افشای متادیتای بخش‌های پنهان
       ============================================================ */
    report.group('متادیتای بخش‌های پنهان');
    const staticItems = (await admin.get('/api/admin/items?page=clinical-notes.html')).json.items;
    const toHide = staticItems.find((item) => item.status === 'published' && item.kind === 'accordion' && item.origin === 'static');
    await admin.del(`/api/admin/items/${toHide.id}`);
    const publicContent = await server.client().get('/api/content?page=clinical-notes.html');
    const hiddenEntry = publicContent.json.items.find((item) => item.item_key === toHide.item_key);
    report.ok('بخش پنهان در API عمومی هست (برای حذف از صفحه)', !!hiddenEntry && hiddenEntry.status === 'hidden');
    report.ok(
        'بخش پنهان فقط با شناسه و جایگاه معرفی می‌شود (بدون عنوان و متن)',
        !!hiddenEntry && hiddenEntry.title === undefined && hiddenEntry.body_html === undefined,
        JSON.stringify(hiddenEntry).slice(0, 140)
    );
    const secretPage = await (await fetch(server.base + '/clinical-notes.html')).text();
    report.ok('عنوان بخش پنهان در HTML سروشده نیست', !secretPage.includes(toHide.title));
    await admin.post(`/api/admin/items/${toHide.id}/restore`);

    /* ============================================================
       ۲۱) سیاست CSP و nonce
       ============================================================ */
    report.group('سیاست امنیت محتوا (CSP)');
    const cspRes = await fetch(server.base + '/index.html');
    const csp = cspRes.headers.get('content-security-policy') || '';
    const cspHtml = await cspRes.text();
    report.ok('CSP برای اسکریپت‌ها nonce دارد', /script-src[^;]*'nonce-[A-Za-z0-9+/=]+'/.test(csp), csp.slice(0, 120));
    report.ok("CSP دیگر 'unsafe-inline' برای اسکریپت ندارد", !/script-src[^;]*unsafe-inline/.test(csp), csp.slice(0, 120));
    const nonceMatch = csp.match(/'nonce-([^']+)'/);
    report.ok(
        'اسکریپت‌های درون‌خطی صفحه همان nonce را دارند',
        !!nonceMatch && cspHtml.includes(`nonce="${nonceMatch[1]}"`),
        'nonce=' + (nonceMatch ? nonceMatch[1].slice(0, 8) + '…' : 'ندارد')
    );
    report.ok('object-src مسدود است', /object-src 'none'/.test(csp));
    report.ok('frame-ancestors محدود به خود سایت است', /frame-ancestors 'self'/.test(csp));

    /* ============================================================
       ۲۲) پیام امن ثبت‌نام (ضد افشای وجود حساب)
       ============================================================ */
    report.group('پیام ثبت‌نام در حالت امن');
    const safeServer = await startTestServer({
        name: 'security-safe-messages',
        env: { SAFE_REGISTRATION_MESSAGES: '1', RATE_REGISTER_LIMIT: '20' },
    });
    try {
        const strictRegister = safeServer.client();
        const firstReg = memberPayload();
        await strictRegister.register(firstReg);
        const dupSafe = await safeServer.client().register({ ...memberPayload(), email: firstReg.email });
        report.ok('در حالت امن، ثبت‌نام با ایمیل تکراری ۴۰۹ می‌دهد', dupSafe.status === 409, 'status=' + dupSafe.status);
        report.ok(
            'پیام خطا فیلد تکراری را افشا نمی‌کند',
            !dupSafe.json.error.fields && /قبلاً عضو شده‌ای|امکان ثبت‌نام/.test(dupSafe.json.error.message),
            JSON.stringify(dupSafe.json.error).slice(0, 140)
        );
        const dupUsername = await safeServer.client().register({ ...memberPayload(), username: firstReg.username });
        report.ok(
            'نام کاربری تکراری هم پیام عمومی می‌دهد',
            dupUsername.status === 409 && !dupUsername.json.error.fields,
            JSON.stringify(dupUsername.json.error).slice(0, 120)
        );
    } finally {
        await safeServer.close();
    }

    /* ============================================================
       ۲۳) بررسی کد پیش‌نمایش ادمین (نبود HTML خام)
       ============================================================ */
    report.group('پیش‌نمایش ویرایشگر ادمین');
    const adminJs = await (await fetch(server.base + '/js/admin.js')).text();
    report.ok('پیش‌نمایش از تابع پاک‌سازی استفاده می‌کند', adminJs.includes('sanitizePreviewHtml('));
    report.ok(
        'HTML خام متن مستقیماً در پیش‌نمایش درج نمی‌شود',
        !/preview\.innerHTML\s*=\s*\$\('itemBody'\)\.value/.test(adminJs)
    );
} catch (err) {
    report.ok('اجرای بدون خطای غیرمنتظره', false, err && err.stack ? err.stack.split('\n')[0] : String(err));
    console.error(err);
} finally {
    await server.close();
    await strict.close();
}

const passed = report.summary();
if (bad.length) {
    console.log('\n⚠️  مسیرهای افشاشده:', bad.join(', '));
}
process.exit(passed ? 0 : 1);
