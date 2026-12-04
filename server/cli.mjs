/* ============================================================
   شارکوت | Charcot — ابزار خط فرمان
   ------------------------------------------------------------
     node server/cli.mjs seed                   همگام‌سازی محتوا با فایل‌های HTML
     node server/cli.mjs reindex                بازسازی ایندکس جستجو
     node server/cli.mjs admin-password [رمز]   تغییر رمز ادمین
     node server/cli.mjs stats                  آمار دیتابیس
     node server/cli.mjs backup [فایل]          پشتیبان کامل (JSON)
     node server/cli.mjs restore <فایل> --yes   بازگردانی پشتیبان
   ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import { config, ensureDataDirs } from './config.mjs';
import { openDatabase, nowIso, audit } from './db.mjs';

const command = (process.argv[2] || 'help').toLowerCase();
const arg = process.argv[3];

ensureDataDirs();
const db = openDatabase(config.dbFile);

async function main() {
    if (command === 'seed') {
        const { seedContent } = await import('./seed.mjs');
        const { writeSearchIndex } = await import('./search-index.mjs');
        const stats = seedContent(db, config.root, { verbose: true });
        writeSearchIndex(db, config.root, { verbose: true });
        console.log('[charcot] نتیجه:', stats);
        return;
    }

    if (command === 'reindex') {
        const { writeSearchIndex } = await import('./search-index.mjs');
        console.log('[charcot] ایندکس تازه شد:', writeSearchIndex(db, config.root, { verbose: true }));
        return;
    }

    if (command === 'admin-password') {
        const { generatePassword, hashPassword, checkPasswordStrength } = await import('./passwords.mjs');
        const password = arg && arg.length >= 8 ? arg : generatePassword(18);
        if (arg) {
            const strength = checkPasswordStrength(password, { min: 8, label: 'رمز عبور ادمین' });
            if (!strength.ok) {
                console.error('[charcot] ' + strength.message);
                process.exitCode = 1;
                return;
            }
        }
        const admin = db.prepare("SELECT id, username FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get();
        if (!admin) {
            console.error('[charcot] حساب ادمین پیدا نشد. اول «npm run init» را اجرا کن.');
            process.exitCode = 1;
            return;
        }
        const hash = await hashPassword(password);
        db.prepare(
            'UPDATE users SET password_hash = ?, must_change_password = 0, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?'
        ).run(hash, nowIso(), admin.id);
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(admin.id);
        audit(db, {
            actorId: null,
            actorLabel: 'cli',
            action: 'admin.password_reset_cli',
            target: `user:${admin.id}`,
            detail: 'تغییر رمز ادمین از خط فرمان',
            ip: null,
        });
        console.log(`[charcot] نام کاربری ادمین: ${admin.username}`);
        console.log(`[charcot] رمز عبور جدید: ${password}`);
        console.log('[charcot] این رمز را جای امنی نگه دار. همهٔ نشست‌های ادمین بسته شد.');
        return;
    }

    if (command === 'stats') {
        const one = (sql) => db.prepare(sql).get().n;
        console.log('[charcot] آمار دیتابیس:');
        console.log('  صفحه‌های محتوا :', one('SELECT COUNT(*) AS n FROM pages'));
        console.log('  بخش‌های محتوا  :', one('SELECT COUNT(*) AS n FROM items'));
        console.log('  اعضا           :', one("SELECT COUNT(*) AS n FROM users WHERE role = 'user'"));
        console.log('  نشست‌های فعال  :', one('SELECT COUNT(*) AS n FROM sessions'));
        console.log('  نشان‌ها        :', one('SELECT COUNT(*) AS n FROM bookmarks'));
        return;
    }

    /* ---------- پشتیبان کامل ---------- */
    if (command === 'backup') {
        const TABLES = ['users', 'pages', 'items', 'settings', 'bookmarks', 'sessions', 'password_resets', 'audit_log', 'meta'];
        const payload = { app: 'charcot', version: 1, created_at: nowIso(), tables: {} };
        for (const table of TABLES) {
            payload.tables[table] = db.prepare(`SELECT * FROM ${table}`).all();
        }
        const target =
            arg ||
            path.join(
                config.dataDir,
                'backups',
                'charcot-' + nowIso().replace(/[:.]/g, '-').slice(0, 19) + '.json'
            );
        fs.mkdirSync(path.dirname(path.resolve(target)), { recursive: true });
        fs.writeFileSync(target, JSON.stringify(payload, null, 1), 'utf8');
        const size = (fs.statSync(target).size / 1024).toFixed(1);
        console.log(`[charcot] پشتیبان ساخته شد: ${target} (${size} کیلوبایت)`);
        console.log(
            '  کاربران: %d | صفحه‌ها: %d | بخش‌ها: %d | تنظیمات: %d',
            payload.tables.users.length,
            payload.tables.pages.length,
            payload.tables.items.length,
            payload.tables.settings.length
        );
        return;
    }

    /* ---------- بازگردانی پشتیبان ---------- */
    if (command === 'restore') {
        if (!arg || !fs.existsSync(arg)) {
            console.error('[charcot] مسیر فایل پشتیبان را بده: node server/cli.mjs restore <file.json> --yes');
            process.exitCode = 1;
            return;
        }
        if (!process.argv.includes('--yes')) {
            console.error('[charcot] هشدار: این کار داده‌های فعلی را جایگزین می‌کند.');
            console.error('          اگر مطمئنی، دستور را با --yes اجرا کن.');
            process.exitCode = 1;
            return;
        }
        const payload = JSON.parse(fs.readFileSync(arg, 'utf8'));
        if (!payload || payload.app !== 'charcot' || !payload.tables) {
            console.error('[charcot] این فایل، پشتیبان معتبر شارکوت نیست.');
            process.exitCode = 1;
            return;
        }
        const TABLES = ['users', 'pages', 'items', 'settings', 'bookmarks', 'sessions', 'password_resets', 'audit_log', 'meta'];
        db.exec('BEGIN IMMEDIATE');
        try {
            for (const table of TABLES.slice().reverse()) {
                db.prepare(`DELETE FROM ${table}`).run();
            }
            for (const table of TABLES) {
                const rows = payload.tables[table] || [];
                for (const row of rows) {
                    const keys = Object.keys(row);
                    if (!keys.length) continue;
                    const sql = `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`;
                    db.prepare(sql).run(...keys.map((key) => row[key]));
                }
                console.log(`  ${table}: ${rows.length} ردیف`);
            }
            db.exec('COMMIT');
        } catch (err) {
            db.exec('ROLLBACK');
            console.error('[charcot] بازگردانی ناموفق بود:', err.message);
            process.exitCode = 1;
            return;
        }
        console.log('[charcot] بازگردانی کامل شد. حالا سرور را ری‌استارت کن.');
        return;
    }

    /* ---------- همگام‌سازی با گیت‌هاب ---------- */
    if (command === 'sync' || command === 'sync-pull') {
        const { createSyncManager } = await import('./sync.mjs');
        if (command === 'sync') {
            const manager = createSyncManager({ db });
            if (!manager.state.enabled) {
                console.error('[charcot] همگام‌سازی فعال نیست: ' + (manager.state.reason || ''));
                console.error('          GITHUB_BACKUP_REPO و GITHUB_BACKUP_TOKEN را در .env بگذار.');
                process.exitCode = 1;
                return;
            }
            const result = await manager.pushNow({ force: true });
            if (!result.pushed) {
                console.error('[charcot] ذخیرهٔ پشتیبان ناموفق بود: ' + (result.error || result.reason));
                process.exitCode = 1;
                return;
            }
            console.log(
                `[charcot] پشتیبان در گیت‌هاب ذخیره شد (${Math.round(result.bytes / 1024)} کیلوبایت` +
                    (result.encrypted ? '، رمزنگاری‌شده' : '، بدون رمزنگاری') +
                    ').'
            );
            return;
        }
        // بازگردانی: اول دیتابیس را می‌بندیم (سرور باید خاموش باشد)
        db.close();
        const manager = createSyncManager();
        if (!manager.state.enabled) {
            console.error('[charcot] همگام‌سازی فعال نیست: ' + (manager.state.reason || ''));
            process.exitCode = 1;
            return;
        }
        const result = await manager.restoreIfMissing({ force: true });
        if (!result.restored) {
            console.error('[charcot] بازگردانی انجام نشد: ' + (result.reason || 'نسخه‌ای پیدا نشد'));
            process.exitCode = 1;
            return;
        }
        console.log(
            `[charcot] دیتابیس از پشتیبان گیت‌هاب بازگردانده شد (${result.bytes} بایت، ساخته‌شده در ${result.created_at}).`
        );
        console.log('          حالا سرور را اجرا کن: npm start');
        return;
    }

    console.log('استفاده:');
    console.log('  node server/cli.mjs seed');
    console.log('  node server/cli.mjs reindex');
    console.log('  node server/cli.mjs admin-password [رمز-دلخواه]');
    console.log('  node server/cli.mjs stats');
    console.log('  node server/cli.mjs backup [مسیر-فایل]');
    console.log('  node server/cli.mjs restore <مسیر-فایل> --yes');
    console.log('  node server/cli.mjs sync          (ذخیرهٔ پشتیبان در گیت‌هاب)');
    console.log('  node server/cli.mjs sync-pull     (بازگردانی از گیت‌هاب؛ سرور خاموش باشد)');
}

main()
    .catch((err) => {
        console.error('[charcot] خطا:', err);
        process.exitCode = 1;
    })
    .finally(() => {
        try {
            db.close();
        } catch {
            /* ignore */
        }
    });
