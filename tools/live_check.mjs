/* آخرین بررسی زندهٔ سایت روی سرور واقعی (بدون دست‌کاری داده) */
const BASE = process.env.BASE || 'http://127.0.0.1:8080';
const report = [];
const ok = (name, cond, detail = '') => report.push(`${cond ? '✔' : '✘'} ${name}${detail ? ' — ' + detail : ''}`);

// صفحه‌های عمومی
for (const page of ['index.html', 'basic-sciences.html', 'clinical-notes.html', 'externship.html', 'panel.html', 'admin.html']) {
    const res = await fetch(`${BASE}/${page}`);
    const text = await res.text();
    ok(`صفحهٔ ${page}`, res.status === 200 && text.length > 1000, `status=${res.status} bytes=${text.length}`);
}

// بستهٔ محتوا در صفحه
const notes = await (await fetch(`${BASE}/clinical-notes.html`)).text();
const payload = notes.match(/window\.__CHARCOT__=(\{[\s\S]*?\});<\/script>/);
let parsed = null;
try {
    parsed = payload ? JSON.parse(payload[1].replace(/\\u003c/g, '<')) : null;
} catch (e) {
    parsed = null;
}
ok('بستهٔ محتوای تزریق‌شده JSON معتبر است', !!parsed && Array.isArray(parsed.items), parsed ? `items=${parsed.items.length}` : 'parse failed');
ok('تعداد مطالب صفحه با دیتابیس می‌خواند', parsed && parsed.items.length === 30, parsed ? 'items=' + parsed.items.length : '');
ok('تنظیمات سایت در بسته هست', !!parsed && !!parsed.settings && !!parsed.settings.hero);
ok('nonce روی اسکریپت درون‌خطی هست', /<script nonce="[^"]+">window\.__CHARCOT__/.test(notes));
ok('CSP بدون unsafe-inline برای اسکریپت', !/script-src[^;]*unsafe-inline/.test((await fetch(`${BASE}/index.html`)).headers.get('content-security-policy') || ''));

// سلامت API و ورود ادمین
const health = await (await fetch(`${BASE}/api/health`)).json();
ok('سلامت سرویس', health.ok === true, `pages=${health.counts.pages} items=${health.counts.items}`);

const adminUser = process.env.ADMIN_USERNAME;
const adminPass = process.env.ADMIN_PASSWORD;
if (adminUser && adminPass) {
    const login = await fetch(`${BASE}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Charcot': '1' },
        body: JSON.stringify({ identifier: adminUser, password: adminPass, adminOnly: true }),
    });
    const data = await login.json();
    ok('ورود ادمین با رمز فایل .env', login.status === 200 && data.user && data.user.role === 'admin', 'status=' + login.status);
    const cookie = (login.headers.getSetCookie() || []).map((c) => c.split(';')[0]).join('; ');
    const overview = await fetch(`${BASE}/api/admin/overview`, { headers: { Cookie: cookie } });
    ok('دسترسی به API ادمین', overview.status === 200);
    const role = await fetch(`${BASE}/api/admin/users`, { headers: { Cookie: cookie } });
    const users = await role.json();
    ok('فهرست اعضا از پنل ادمین', role.status === 200, `اعضا=${users.total}`);
} else {
    ok('ورود ادمین (بدون رمز در محیط تست، رد شد)', false, 'ADMIN_PASSWORD تنظیم نشده');
}

// مسیرهای حساس
for (const path of ['/server/index.mjs', '/data/charcot.db', '/.env', '/README.md', '/BACKEND.md']) {
    const res = await fetch(BASE + path);
    ok(`مسیر حساس ${path} بسته است`, res.status !== 200, 'status=' + res.status);
}

console.log(report.join('\n'));
const failed = report.filter((line) => line.startsWith('✘')).length;
console.log(`\n${failed === 0 ? 'همهٔ بررسی‌های زنده موفق ✅' : failed + ' بررسی ناموفق'}`);
process.exit(failed ? 1 : 0);
