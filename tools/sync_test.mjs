/* ============================================================
   شارکوت | Charcot — تست همگام‌سازی با گیت‌هاب (npm run test:sync)
   ------------------------------------------------------------
   یک «گیت‌هاب تقلبی» محلی بالا می‌آوریم تا بدون اینترنت و بدون توکن
   واقعی، رفت‌وبرگشت پشتیبان (push/pull) و رمزنگاری آزمایش شود.
   ============================================================ */

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* ---------- گیت‌هاب تقلبی ---------- */
const store = new Map();
let putCount = 0;
const mock = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const key = url.pathname;
    if (req.method === 'GET') {
        if (!store.has(key)) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ message: 'Not Found' }));
            return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ content: store.get(key), sha: 'sha-' + store.get(key).length }));
        return;
    }
    if (req.method === 'PUT') {
        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', () => {
            const parsed = JSON.parse(body);
            store.set(key, parsed.content);
            putCount += 1;
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ content: { sha: 'sha-' + parsed.content.length } }));
        });
        return;
    }
    res.writeHead(405).end();
});

await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
const mockPort = mock.address().port;

/* ---------- محیط تست (قبل از import تنظیمات) ---------- */
const dataDir = path.join(ROOT, 'data', 'test-runs', 'sync-' + Date.now().toString(36));
fs.mkdirSync(dataDir, { recursive: true });
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';
process.env.ADMIN_USERNAME = 'sync_admin';
process.env.ADMIN_PASSWORD = 'SyncAdmin!2345';
process.env.GITHUB_API_BASE = `http://127.0.0.1:${mockPort}`;
process.env.GITHUB_BACKUP_REPO = 'test/charcot-data';
process.env.GITHUB_BACKUP_TOKEN = 'test-token';
process.env.GITHUB_BACKUP_KEY = 'test-encryption-key-1234567890';
process.env.GITHUB_BACKUP_PATH = 'charcot-backup.json';
process.env.GITHUB_BACKUP_ALLOW_PLAINTEXT = 'true';

const { config } = await import('../server/config.mjs');
const { openDatabase, nowIso } = await import('../server/db.mjs');
const { createSyncManager, packBundle, unpackBundle } = await import('../server/sync.mjs');

/* ---------- گزارش ---------- */
let passed = 0;
let failed = 0;
function ok(name, condition, detail = '') {
    if (condition) {
        passed += 1;
        console.log(`  ✔ ${name}`);
    } else {
        failed += 1;
        console.log(`  ✘ ${name}${detail ? ' — ' + detail : ''}`);
    }
}

console.log('\nتست همگام‌سازی داده با گیت‌هاب');
console.log('─'.repeat(50));

/* ---------- ۱) دادهٔ نمونه ---------- */
const db = openDatabase(config.dbFile);
db.prepare(
    `INSERT INTO users (fullname, username, email, phone, university, password_hash, role, status, created_at, updated_at)
     VALUES ('کاربر همگام‌سازی', 'sync_user', 'sync@example.com', '09120000000', 'دانشگاه', 'scrypt$1$2$3$hash$value', 'user', 'active', ?, ?)`
).run(nowIso(), nowIso());

const manager = createSyncManager({ db });
ok('همگام‌سازی با تنظیمات تست فعال است', manager.state.enabled === true, manager.state.reason || '');

/* ---------- ۲) ذخیره ---------- */
const push = await manager.pushNow({ force: true });
ok('پشتیبان با موفقیت ذخیره شد', push.pushed === true, JSON.stringify(push));
ok('محتوای ذخیره‌شده در مخزن هست', store.size === 1 && store.has('/repos/test/charcot-data/contents/charcot-backup.json'));

const stored = JSON.parse(Buffer.from(store.values().next().value, 'base64').toString('utf8'));
ok('بستهٔ پشتیبان رمزنگاری‌شده است', stored.encrypted === true && stored.alg === 'aes-256-gcm');
ok('هیچ دادهٔ خوانایی از کاربران در بسته نیست', !JSON.stringify(stored).includes('sync@example.com'));
ok('طول بسته معقول است (بیش از ۱ کیلوبایت)', Buffer.from(stored.data, 'base64').length > 1024);

/* ---------- ۳) بازگردانی روی دیسک خالی ---------- */
db.close();
for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(config.dbFile + suffix, { force: true });
}
ok('دیتابیس محلی پاک شد (شبیه‌سازی هاست با دیسک موقت)', !fs.existsSync(config.dbFile));

const restorer = createSyncManager();
const restored = await restorer.restoreIfMissing({ force: true });
ok('بازگردانی از پشتیبان انجام شد', restored.restored === true, JSON.stringify(restored));

const db2 = openDatabase(config.dbFile);
const user = db2.prepare('SELECT username, email FROM users WHERE username = ?').get('sync_user');
ok('حساب کاربری پس از بازگردانی سالم است', !!user && user.email === 'sync@example.com');
const secretRestored = fs.existsSync(path.join(dataDir, 'session-secret'));
ok('کلید نشست هم بازگردانده شد (نشست‌ها باطل نمی‌شوند)', secretRestored === true);
db2.close();

/* ---------- ۴) رمزنگاری: کلید اشتباه ---------- */
const wrongKeyManager = createSyncManager();
const bundlePath = store.values().next().value;
let wrongKeyError = null;
try {
    unpackBundle(Buffer.from(bundlePath, 'base64'), 'a-completely-different-key');
} catch (err) {
    wrongKeyError = err.message;
}
ok('باز کردن بسته با کلید اشتباه ناموفق است', wrongKeyError !== null, wrongKeyError || '');

let missingKeyError = null;
try {
    unpackBundle(Buffer.from(bundlePath, 'base64'), '');
} catch (err) {
    missingKeyError = err.message;
}
ok('بدون کلید، بستهٔ رمزنگاری‌شده باز نمی‌شود', /GITHUB_BACKUP_KEY/.test(missingKeyError || ''), missingKeyError || '');
void wrongKeyManager;

/* ---------- ۵) حالت بدون رمزنگاری ---------- */
const plainBundle = JSON.parse(
    packBundle({ dbFile: config.dbFile, secretFile: path.join(dataDir, 'session-secret'), key: '' }).toString('utf8')
);
ok('در نبود کلید، بسته بدون رمزنگاری ساخته می‌شود', plainBundle.encrypted === false);
const plainRoundTrip = unpackBundle(Buffer.from(JSON.stringify(plainBundle), 'utf8'), '');
ok('بازکردن بستهٔ ساده کار می‌کند', plainRoundTrip.db.length > 0);

/* ---------- ۶) ذخیرهٔ دوباره، و بستن همهٔ اتصال‌ها ---------- */
const before = putCount;
const thirdDb = openDatabase(config.dbFile);
const second = createSyncManager({ db: thirdDb });
const secondResult = await second.pushNow({ force: true });
ok('ذخیرهٔ دوباره هم موفق است', secondResult.pushed === true, JSON.stringify(secondResult));
ok('هر ذخیره یک درخواست PUT تازه می‌فرستد', putCount > before, `put=${putCount} before=${before}`);
thirdDb.close();

/* ---------- ۷) محافظ داده در برابر بازنویسی با نصب خالی ---------- */
for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(config.dbFile + suffix, { force: true });
}
const freshDb = openDatabase(config.dbFile); // فقط ساختار؛ هیچ کاربری ندارد
const freshManager = createSyncManager({ db: freshDb });
const autoPush = await freshManager.pushNow();
ok(
    'ذخیرهٔ خودکار روی نصب خالی متوقف می‌شود (محافظ دادهٔ کاربران)',
    autoPush.pushed === false && autoPush.blocked === true,
    JSON.stringify(autoPush)
);
ok('دلیل توقف به کاربر توضیح داده می‌شود', /پاک‌شدن حساب‌ها/.test(autoPush.reason || ''), autoPush.reason || '');
const forcedPush = await freshManager.pushNow({ force: true });
ok('ذخیرهٔ دستی با force انجام می‌شود', forcedPush.pushed === true, JSON.stringify(forcedPush));
freshDb.close();

/* ---------- پایان ---------- */
mock.close();
try {
    fs.rmSync(dataDir, { recursive: true, force: true });
} catch {
    // در بعضی محیط‌های sandbox حذف پوشهٔ موقت مجاز نیست؛ مهم نیست،
    // پوشه زیر data/test-runs است و در گیت ذخیره نمی‌شود.
}
void ROOT;

console.log('─'.repeat(50));
console.log(`نتیجه: ${passed} موفق / ${failed} ناموفق`);
process.exit(failed ? 1 : 0);
