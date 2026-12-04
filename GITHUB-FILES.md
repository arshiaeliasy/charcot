# 📦 فایل‌هایی که روی گیت‌هاب می‌روند

این سند دقیقاً می‌گوید چه چیزی روی **GitHub Pages** منتشر می‌شود، چه چیزی فقط در مخزن می‌ماند
و در پاک‌سازی اخیر چه چیزهایی حذف شد.

---

## ۱) فایل‌هایی که سایت به آن‌ها نیاز دارد (منتشر می‌شوند) — ۴۸ فایل

```
index.html
basic-sciences.html
pathophysiology.html
externship.html
pre-internship.html
internship.html
clinical-cases.html
clinical-notes.html
case-stroke.html
case-acs.html
case-sepsis.html
about-us.html

css/style.css

js/main.js                 جستجو، تم، آکاردئون، فهرست، Toast
js/config.js               آدرس و کلید Supabase (تو پر می‌کنی)
js/supabase-lite.js        کلاینت سبک Supabase (خودمیزبان، بدون CDN)
js/charcot-api.js          لایهٔ دادهٔ دوحالته (Supabase / بک‌اند Node)
js/auth.js                 فرم ورود/ثبت‌نام/بازیابی رمز
js/site-content.js         اعمال محتوا و تنظیمات روی صفحه‌ها
js/search-index.json       ایندکس جستجوی متن کامل

supabase/seed-content.json محتوای اولیه برای وارد کردن در پنل ادمین

img/logo-96.png
img/favicon-32.png
img/favicon-180.png
img/og-image.jpg
img/qr.png
img/qr.svg
img/og/*.jpg               تصویر پیش‌نمایش اختصاصی هر ۱۲ صفحه

fonts/vazirmatn-arabic-400-normal.woff2
fonts/vazirmatn-arabic-700-normal.woff2
fonts/vazirmatn-arabic-800-normal.woff2
fonts/vazirmatn-latin-400-normal.woff2
fonts/vazirmatn-latin-700-normal.woff2
fonts/vazirmatn-latin-800-normal.woff2

favicon.ico
robots.txt
sitemap.xml
```

> برای اطمینان از اینکه فقط همین‌ها منتشر شوند، فایل `_config.yml` ساخته شد و بقیهٔ
> مسیرها در فهرست `exclude` آن هستند.

---

## ۲) فایل‌هایی که در مخزن می‌مانند ولی **منتشر نمی‌شوند**

| مسیر | چیست |
|---|---|
| `supabase/schema.sql` | اسکیمای دیتابیس Supabase (یک‌بار در SQL Editor اجرا می‌شود) |
| `server/` | بک‌اند اختیاری Node + SQLite (برای اجرای محلی) |
| `admin.html` + `js/admin.js` | پنل ادمین |
| `panel.html` + `js/panel.js` + `css/panel.css` | پنل کاربری اعضا |
| `package.json` | تعریف اسکریپت‌های اجرا/تست |
| `tools/` | اسکریپت‌های ساخت، تست و راستی‌آزمایی (پایتون و Node) |
| `deploy/`, `Dockerfile`, `docker-compose.yml`, `render.yaml`, `.dockerignore` | بستهٔ اجرا/انتشار روی سرور |
| `.env.example`, `.env.production.example` | نمونهٔ تنظیمات سرور |
| `README.md`, `BACKEND.md`, `DATABASE.md`, `DEPLOY.md`, `SETUP-SUPABASE.md`, `GITHUB-FILES.md` | مستندات |
| `data/`, `.env`, `backup-charcot/`, `.vscode/` | دادهٔ محلی و پیکربندی شخصی (در `.gitignore`) |

این‌ها با فهرست `exclude` در `_config.yml` از انتشار کنار گذاشته شده‌اند؛ خودِ فایل‌ها سالم در مخزن می‌مانند
تا هر وقت خواستی سرور را روی سیستم خودت یا یک هاست اجرا کنی.

---

## ۳) چه چیزهایی در پاک‌سازی حذف شد

| فایل/پوشه | چرا |
|---|---|
| `10990.jpg` (۷۴KB) | تصویر قدیمی و بدون هیچ ارجاعی در سایت |
| `js/vendor/supabase.js` (۲۲۰KB) | کتابخانهٔ Supabase که دیگر استفاده نمی‌شود |
| `supabase/schema.sql` | اسکیمای قدیمی Supabase (جای آن SQLite آمده) |
| `data/test-runs/` | خروجی موقت تست‌ها |
| `tools/__pycache__/` | فایل‌های موقت پایتون |

---

## ۴) دستورهای آپلود روی گیت‌هاب

> نکته: در گیت، از فایل‌های سایت فقط ۲۷ فایل ردیابی شده‌اند؛ پوشهٔ `img/` و چند فایل `js/`
> هنوز اضافه نشده‌اند. با دستورهای زیر همهٔ فایل‌های لازم اضافه می‌شوند:

```bash
cd C:\Users\DanaLaptop\Desktop\ai\charcote

git add -A
git status                 # یک نگاه بینداز: نه .env باید باشد، نه data/

git commit -m "سایت + بک‌اند: افزودن تصاویر، اسکریپت‌های ورود و محتوای به‌روز"
git push origin main
```

بعد از push، GitHub Pages خودش سایت را به‌روز می‌کند (چند دقیقه).
آدرس سایت همان قبلی می‌ماند: `https://arshiaeliasy.github.io/charcot/`

> اگر خواستی مطمئن شوی چه چیزی commit می‌شود:
> `git status --short` و `git ls-files` را ببین. فایل‌های `.env` و `data/` با `.gitignore`
> کنار گذاشته شده‌اند و هرگز آپلود نمی‌شوند.

---

## ۵) وضعیت کارکرد روی GitHub Pages

| بخش | وضعیت |
|---|---|
| محتوا، جستجوی متن کامل، تم روز/شب، چاپ | ✅ کار می‌کند |
| ثبت‌نام، ورود، پنل کاربری، پنل ادمین، نشان‌ها | ✅ کار می‌کند — به شرط انجام مراحل [SETUP-SUPABASE.md](SETUP-SUPABASE.md): ساخت پروژهٔ رایگان Supabase، اجرای `supabase/schema.sql` و گذاشتن دو کلید در `js/config.js` |
| بدون Supabase | فرم‌ها پیام «سرور سایت در دسترس نیست» می‌دهند و بقیهٔ سایت کامل کار می‌کند |

با حالت Supabase، سایت و دیتابیس **همیشه روشن** هستند، هیچ سروری لازم نیست و
به روشن‌بودن لپ‌تاپ شما هیچ وابستگی وجود ندارد.

اگر خواستی نسخهٔ Node (سرور خودمان) را هم اجرا کنی، کافی است `js/config.js` را خالی بگذاری
و `npm start` را بزنی؛ راهنما: [BACKEND.md](BACKEND.md) و [DEPLOY.md](DEPLOY.md).
