/* ============================================================
   شارکوت | Charcot — تست قرارداد API
   ------------------------------------------------------------
   همهٔ مسیرهای `/api/...` که در فایل‌های جاوااسکریپت فرانت‌اند
   صدا زده می‌شوند، با مسیرهای ثبت‌شده در سرور مقایسه می‌شوند تا
   هیچ درخواستی به آدرس اشتباه یا حذف‌شده نرود.
   ============================================================ */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'charcot-contract-'));

process.env.DATA_DIR = tmp;
process.env.NODE_ENV = 'test';
process.env.ADMIN_USERNAME = 'contract_admin';
process.env.ADMIN_PASSWORD = 'ContractAdmin!2345';

const { config } = await import('../server/config.mjs');
const { openDatabase } = await import('../server/db.mjs');
const { seedContent } = await import('../server/seed.mjs');
const { createApp } = await import('../server/index.mjs');

const db = openDatabase(config.dbFile);
seedContent(db, ROOT, { verbose: false });
const app = createApp({ db, root: ROOT });

/* ---------- الگوهای مسیر سرور ---------- */
function patternToRegex(pattern) {
    const source = pattern
        .split('/')
        .map((part) => (part.startsWith(':') ? '[^/]+' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
        .join('/');
    return new RegExp('^' + source + '/?$');
}

const routes = app.router.routes.map((route) => ({
    method: route.method,
    pattern: route.pattern,
    regex: patternToRegex(route.pattern),
}));

/* ---------- استخراج مسیرهای مصرف‌شده در فرانت‌اند ---------- */
const frontFiles = ['js/charcot-api.js', 'js/auth.js', 'js/admin.js', 'js/panel.js', 'js/site-content.js', 'js/main.js'];
const calls = [];
for (const file of frontFiles) {
    const full = path.join(ROOT, file);
    if (!fs.existsSync(full)) continue;
    const text = fs.readFileSync(full, 'utf8');
    const re = /['"`](\/api\/[A-Za-z0-9_\-/{}.:]*)['"`]/g;
    let m;
    while ((m = re.exec(text)) !== null) {
        // مسیرهای پویا مثل '/api/admin/items/' + id را به الگوی :id تبدیل کن
        calls.push({ file, path: m[1] });
    }
}

let failures = 0;
const seen = new Set();
console.log('\nتست قرارداد API (فرانت‌اند ↔ سرور)');
console.log('─'.repeat(50));
for (const call of calls) {
    const key = call.path;
    const normalized = key.replace(/\/$/, '');
    const matched = routes.some((route) => route.regex.test(normalized) || route.regex.test(normalized + '/1'));
    const dynamic = routes.some((route) => {
        const base = normalized.replace(/\/+$/, '');
        return route.pattern.startsWith(base + '/:') || route.pattern === base || route.pattern === base + '/:id';
    });
    const ok = matched || dynamic;
    if (!ok) {
        failures += 1;
        console.log(`  ✘ ${call.file}: مسیر ${call.path} در سرور ثبت نشده است`);
    } else if (!seen.has(key)) {
        seen.add(key);
        console.log(`  ✔ ${call.path}`);
    }
}

/* ---------- بررسی معکوس: هر مسیر ادمین باید گارد داشته باشد ---------- */
const adminRoutes = routes.filter((route) => route.pattern.startsWith('/api/admin/'));
console.log(`\n  مسیرهای ادمین ثبت‌شده: ${adminRoutes.length}`);
const apiAdminSource = fs.readFileSync(path.join(ROOT, 'server/api-admin.mjs'), 'utf8');
const guardCount = (apiAdminSource.match(/requireAdmin\(c\)/g) || []).length;
if (guardCount < adminRoutes.length) {
    failures += 1;
    console.log(`  ✘ تعداد گاردهای requireAdmin (${guardCount}) کمتر از تعداد مسیرهای ادمین (${adminRoutes.length}) است`);
} else {
    console.log(`  ✔ همهٔ ${adminRoutes.length} مسیر ادمین گارد requireAdmin دارند (${guardCount} گارد)`);
}

db.close();
fs.rmSync(tmp, { recursive: true, force: true });

console.log('─'.repeat(50));
if (failures) {
    console.log(`نتیجه: ${failures} ایراد در قرارداد API`);
    process.exit(1);
}
console.log('نتیجه: قرارداد API سالم است ✅');
