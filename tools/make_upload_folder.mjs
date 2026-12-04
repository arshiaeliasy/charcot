/* ============================================================
   شارکوت | Charcot — ساخت پوشهٔ آمادهٔ آپلود
   ------------------------------------------------------------
   اجرا:
     node tools/make_upload_folder.mjs
     node tools/make_upload_folder.mjs --list      (فقط گزارش، بدون کپی)

   چه می‌کند؟
     کل فایل‌های پروژه را در پوشهٔ upload-to-github آینه می‌کند
     (به‌جز پوشه‌های داده/توسعه) و در پایان فهرست فایل‌هایی را
     می‌گوید که «تازه» یا «تغییرکرده» هستند؛ همان‌ها را کاربر
     باید در گیت‌هاب آپلود کند.
   ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TARGET = path.join(ROOT, 'upload-to-github');
const LIST_ONLY = process.argv.includes('--list');

/** پوشه‌هایی که هرگز منتقل نمی‌شوند */
const SKIP_DIRS = new Set([
    '.git',
    'node_modules',
    'data',
    'upload-to-github',
    'backup-charcot',
    '.vscode',
    '.idea',
    'coverage',
]);

/** فایل‌های موقتی/محرمانه */
const SKIP_FILES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini', '.env', '.env.local', '.env.production']);
const SKIP_EXT = new Set(['.log', '.tmp', '.zip', '.bak']);

/** هر فایل مخفیِ محیطی، به‌جز نمونه‌های بی‌خطر */
function isSecretEnv(name) {
    return name.startsWith('.env') && !name.endsWith('.example');
}

function hash(file) {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16);
}

function walk(dir, base = '') {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const rel = base ? base + '/' + entry.name : entry.name;
        if (entry.isDirectory()) {
            if (SKIP_DIRS.has(entry.name)) continue;
            out.push(...walk(path.join(dir, entry.name), rel));
            continue;
        }
        if (!entry.isFile()) continue;
        if (SKIP_FILES.has(entry.name)) continue;
        if (isSecretEnv(entry.name)) continue;
        if (SKIP_EXT.has(path.extname(entry.name).toLowerCase())) continue;
        out.push(rel);
    }
    return out;
}

const sourceFiles = walk(ROOT).sort();
const targetFiles = fs.existsSync(TARGET)
    ? walk(TARGET).sort()
    : [];

const added = [];
const updated = [];
let unchanged = 0;

for (const rel of sourceFiles) {
    const from = path.join(ROOT, rel);
    const to = path.join(TARGET, rel);
    const exists = fs.existsSync(to);
    const same = exists && fs.statSync(from).size === fs.statSync(to).size && hash(from) === hash(to);

    if (same) {
        unchanged += 1;
        continue;
    }
    (exists ? updated : added).push(rel);
    if (!LIST_ONLY) {
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
    }
}

const removed = targetFiles.filter((rel) => !sourceFiles.includes(rel));
if (!LIST_ONLY) {
    for (const rel of removed) {
        const target = path.join(TARGET, rel);
        if (fs.existsSync(target)) fs.unlinkSync(target);
    }
}

/* ---------- گزارش ---------- */
console.log('پوشهٔ آمادهٔ آپلود: ' + path.relative(ROOT, TARGET).replace(/\\/g, '/'));
console.log('کل فایل‌های سایت: ' + sourceFiles.length);
console.log('بدون تغییر: ' + unchanged);
console.log('تازه: ' + added.length);
console.log('تغییرکرده: ' + updated.length);
console.log('حذف‌شده از پوشه: ' + removed.length);

if (added.length) {
    console.log('\n--- فایل‌های تازه ---');
    added.forEach((rel) => console.log('  + ' + rel));
}
if (updated.length) {
    console.log('\n--- فایل‌های تغییرکرده ---');
    updated.forEach((rel) => console.log('  ~ ' + rel));
}
if (removed.length) {
    console.log('\n--- فایل‌های حذف‌شده ---');
    removed.forEach((rel) => console.log('  - ' + rel));
}

const bytes = fs
    .readdirSync(TARGET, { withFileTypes: true })
    .reduce((acc) => acc, 0);
void bytes;
