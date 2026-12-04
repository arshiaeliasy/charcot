/* ============================================================
   شارکوت | Charcot — راه‌اندازی اولیهٔ بک‌اند (npm run init)
   ------------------------------------------------------------
   ۱) اگر فایل .env نبود، می‌سازد و برای ادمین رمز قوی می‌گذارد.
   ۲) دیتابیس را می‌سازد و محتوای صفحه‌ها را بذر می‌پاشد.
   ۳) حساب ادمین، تنظیمات پیش‌فرض و ایندکس جستجو را آماده می‌کند.
   ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function randomPassword(length = 18) {
    const alphabet = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#%*?';
    let out = '';
    while (out.length < length) {
        for (const byte of crypto.randomBytes(length * 2)) {
            if (out.length >= length) break;
            if (byte >= Math.floor(256 / alphabet.length) * alphabet.length) continue;
            out += alphabet[byte % alphabet.length];
        }
    }
    return out;
}

async function main() {
    const envFile = path.join(ROOT, '.env');
    let credentials = null;

    if (!fs.existsSync(envFile)) {
        const username = 'arshia_admin';
        const password = randomPassword(18);
        const content = [
            '# شارکوت | Charcot — تنظیمات سرور (این فایل محرمانه است و در گیت ذخیره نمی‌شود)',
            'PORT=8080',
            'HOST=127.0.0.1',
            'TRUST_PROXY=0',
            '',
            `ADMIN_USERNAME=${username}`,
            `ADMIN_PASSWORD=${password}`,
            'ADMIN_FULLNAME=مدیر سایت شارکوت',
            'ADMIN_EMAIL=admin@charcot.local',
            '',
            'SESSION_TTL_DAYS=30',
            'ALLOW_REGISTRATION=true',
            '',
        ].join('\n');
        fs.writeFileSync(envFile, content, { mode: 0o600 });
        credentials = { username, password };
        console.log('[charcot] فایل .env ساخته شد.');
    } else {
        console.log('[charcot] فایل .env از قبل وجود دارد؛ دست‌نخورده ماند.');
    }

    const { config, ensureDataDirs } = await import('./config.mjs');
    const { openDatabase } = await import('./db.mjs');
    const { seedContent } = await import('./seed.mjs');
    const { writeSearchIndex } = await import('./search-index.mjs');
    const { ensureAdmin } = await import('./index.mjs');

    ensureDataDirs();
    const db = openDatabase(config.dbFile);
    seedContent(db, config.root, { verbose: true });
    const admin = await ensureAdmin(db, { silent: false });
    const stats = writeSearchIndex(db, config.root, { verbose: true });

    console.log('');
    console.log('  ✅ راه‌اندازی کامل شد');
    console.log(`  ➜ فایل دیتابیس: ${path.relative(ROOT, config.dbFile)}`);
    console.log(`  ➜ صفحه‌ها/بخش‌های محتوا: ${db.prepare('SELECT COUNT(*) AS n FROM pages').get().n} / ${db.prepare('SELECT COUNT(*) AS n FROM items').get().n}`);
    console.log(`  ➜ ایندکس جستجو: ${stats.sections} بخش`);
    if (admin.created) {
        console.log(`  ➜ نام کاربری ادمین: ${admin.username}`);
        if (credentials) console.log(`  ➜ رمز عبور ادمین:   ${credentials.password}`);
        else if (admin.password) console.log(`  ➜ رمز عبور ادمین:   ${admin.password}`);
    } else {
        console.log(`  ➜ حساب ادمین از قبل وجود دارد: ${admin.username}`);
    }
    console.log('  ➜ اجرای سرور: npm start');
    console.log('');
    db.close();
}

main().catch((err) => {
    console.error('[charcot] راه‌اندازی ناموفق بود:', err);
    process.exit(1);
});
