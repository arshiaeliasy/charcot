# 🗄️ دیتابیس شارکوت (SQLite)

سایت شارکوت از **SQLite داخلی خود Node.js** (`node:sqlite`) استفاده می‌کند؛ نه سرور دیتابیس جداگانه لازم است و نه `npm install`.
همهٔ داده‌ها در یک فایل است:

```
data/charcot.db
```

> ⚠️ نسخهٔ قبلی سایت از **Supabase** استفاده می‌کرد. آن روش کنار گذاشته شده و فایل‌هایش
> (`supabase/schema.sql` و `js/vendor/supabase.js`) از پروژه **پاک شده‌اند**.
> برای راهنمای کامل بک‌اند جدید، [BACKEND.md](BACKEND.md) را ببین.

---

## جداول

| جدول | کاربرد | ستون‌های مهم |
|---|---|---|
| `users` | اعضا و مدیر | `fullname`, `username` (یکتا), `email` (یکتا), `phone` (یکتا), `university`, `password_hash`, `role` (`user`/`admin`), `status` (`active`/`disabled`), `failed_attempts`, `locked_until`, `last_login_at`, `created_at`, `updated_at` |
| `sessions` | نشست‌های فعال | `token` (هش SHA-256 توکن کوکی), `user_id`, `created_at`, `expires_at`, `ip`, `user_agent` |
| `password_resets` | صف بازیابی رمز | `user_id`, `token_hash`, `status` (`pending`/`approved`/`used`/`expired`/`rejected`), `expires_at`, `used_at` |
| `pages` | صفحه‌های محتوایی | `slug` (کلید اصلی), `title`, `description`, `sort_order`, `status` |
| `items` | مطلب‌های هر صفحه | `page_slug`, `item_key` (لنگر یکتا در صفحه), `kind` (`accordion`/`section`), `level`, `ordinal`, `title`, `icon`, `subtitle`, `body_html`, `sort_order`, `status`, `origin` (`static`/`admin`), `edited` |
| `settings` | تنظیمات سایت | `key` (`site`, `announcement`, `hero`, `stats`, `faq`, `footer`), `value` (JSON) |
| `bookmarks` | نشان‌شده‌های اعضا | `user_id`, `page_slug`, `item_key`, `title`, `created_at` |
| `audit_log` | گزارش رویدادها | `actor_id`, `actor_label`, `action`, `target`, `detail`, `ip`, `created_at` |
| `meta` | فراداده | `schema_version`, `content_hash`, `content_seeded_at`, `search_index_at` |

نکته‌های طراحی:

* **رمز عبور** با `scrypt` و نمک یکتا هش می‌شود (`scrypt$N$r$p$salt$hash`).
* **توکن نشست و توکن بازیابی** هرگز خام ذخیره نمی‌شوند؛ فقط هش SHA-256 آن‌ها ذخیره می‌شود. پس اگر فایل دیتابیس لو برود، کسی نمی‌تواند با آن‌ها وارد شود.
* `items.origin = 'static'` یعنی مطلب از فایل HTML آمده؛ `'admin'` یعنی ادمین ساخته است. حذف مطلب `static` فقط `status` را `hidden` می‌کند (قابل بازگردانی)، ولی مطلب `admin` واقعاً حذف می‌شود.
* `items.edited` نشان می‌دهد ادمین متن را دست‌کاری کرده است؛ در همگام‌سازی با فایل‌ها (`npm run seed`) این مطلب‌ها دست‌نخورده می‌مانند.

---

## دستورهای کار با دیتابیس

```bash
npm run init                    # ساخت دیتابیس + بذرپاشی محتوا + ساخت ادمین
npm run seed                    # همگام‌سازی محتوا با فایل‌های HTML (ویرایش‌های ادمین حفظ می‌شود)
npm run reindex                 # بازسازی ایندکس جستجو
npm run stats                   # آمار سریع جدول‌ها
npm run admin:password          # تغییر رمز ادمین
```

بررسی سریع با Node:

```bash
node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('data/charcot.db');console.log(db.prepare('select count(*) n from users').get())"
```

---

## پشتیبان‌گیری و بازگردانی

```bash
# پشتیبان (سرور را متوقف کن)
copy data\charcot.db backup\charcot-1405-01-01.db      # ویندوز
cp data/charcot.db backup/charcot-$(date +%F).db       # لینوکس/مک
```

* `data/` و `*.db` در `.gitignore` هستند و روی گیت نمی‌روند (اطلاعات اعضا محرمانه است).
* پشتیبان JSON محتوا و تنظیمات: پنل ادمین → **نمای کلی** → «دریافت پشتیبان JSON».
* بازگردانی: فایل `data/charcot.db` را سر جایش برگردان و سرور را دوباره اجرا کن.

---

## تغییر اسکیما در آینده

اسکیمای فعلی در `server/db.mjs` (ثابت `SCHEMA`) تعریف شده و با `CREATE TABLE IF NOT EXISTS` ساخته می‌شود؛ پس اجرای دوبارهٔ سرور روی دیتابیس موجود، داده‌ها را پاک نمی‌کند.
برای تغییر جدی اسکیما: پشتیبان بگیر، `server/db.mjs` را ویرایش کن، و در صورت نیاز یک اسکریپت مهاجرت کوچک در `server/cli.mjs` اضافه کن (`node server/cli.mjs ...`).
