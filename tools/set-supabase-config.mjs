/* ============================================================
   شارکوت | Charcot — ست‌کردن سریع کلیدهای Supabase
   ------------------------------------------------------------
   استفاده (یک خط در PowerShell):

     node tools/set-supabase-config.mjs "https://xxxx.supabase.co" "کلید-عمومی"

   این اسکریپت:
     • فایل js/config.js را با همان دو مقدار می‌نویسد
     • همان فایل را در upload-to-github/js/config.js هم کپی می‌کند
       (تا موقع آپلود، نسخهٔ درست برود)
     • مقدارها را بررسی می‌کند و پیام روشن می‌دهد
   ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [, , rawUrl, rawKey] = process.argv;

function fail(message) {
    console.error('\n❌ ' + message + '\n');
    console.error('روش استفاده:');
    console.error('  node tools/set-supabase-config.mjs "https://xxxx.supabase.co" "کلید-عمومی"\n');
    console.error('مثال (با کوتیشن، چون آدرس و کلید طولانی‌اند):');
    console.error('  node tools/set-supabase-config.mjs "https://abcdefgh.supabase.co" "sb_publishable_abc123..."\n');
    process.exit(1);
}

if (!rawUrl || !rawKey) {
    fail('دو مقدار لازم است: آدرس پروژه و کلید عمومی.');
}

const url = String(rawUrl).trim().replace(/\/+$/, '');
const key = String(rawKey).trim();

if (!/^https:\/\/[^\s/]+$/i.test(url)) {
    fail('آدرس پروژه باید به شکل https://xxxx.supabase.co باشد (بدون اسلش انتهایی).');
}
if (!/\.supabase\.(co|in)$/i.test(url) && !/^https:\/\/[^\s/]+$/i.test(url)) {
    fail('آدرس پروژه معتبر نیست.');
}
if (key.length < 20 || /\s/.test(key)) {
    fail('کلید عمومی معتبر نیست (باید یک رشتهٔ بلند و بدون فاصله باشد).');
}
if (/service_role|sb_secret_/i.test(key)) {
    fail('این کلید «محرمانه» است! هرگز کلید service_role یا sb_secret_ را در سایت نگذار. کلید عمومی (anon یا sb_publishable_) را بده.');
}

const content = `/* ============================================================
   شارکوت | Charcot — تنظیمات سایت
   این فایل با دستور tools/set-supabase-config.mjs پر شده است.
   ============================================================ */
window.CHARCOT_SUPABASE = {
    url: '${url}',
    anonKey: '${key}',
};
`;

const targets = [path.join(ROOT, 'js', 'config.js')];
const uploadCopy = path.join(ROOT, 'upload-to-github', 'js', 'config.js');
if (fs.existsSync(path.dirname(uploadCopy))) targets.push(uploadCopy);

for (const target of targets) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, 'utf8');
    console.log('✅ نوشته شد: ' + path.relative(ROOT, target));
}

console.log('');
console.log('حالا:');
console.log('  ۱) در سایت ثبت‌نام کن (با نام کاربری دلخواه)');
console.log('  ۲) در Supabase → SQL Editor این را اجرا کن:');
console.log("       update public.profiles set role = 'admin' where username = 'نام-کاربری-تو';");
console.log('  ۳) فایل‌های پوشهٔ upload-to-github را در گیت‌هاب آپلود کن');
console.log('  ۴) در پنل ادمین → «وارد کردن محتوای اولیه» را بزن');
console.log('');
