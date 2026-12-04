/* ============================================================
   شارکوت | Charcot — نمونهٔ فایل تنظیمات (js/config.js)
   ------------------------------------------------------------
   این فایل فقط نمونه است. فایل واقعی `js/config.js` در همین پوشه
   ساخته شده و باید دو مقدار زیر را در آن بگذاری:

     Supabase → Project Settings → API
        • Project URL      →  url
        • anon public key  →  anonKey

   با پر شدن این دو مقدار:
     • ثبت‌نام/ورود/پنل‌ها با Supabase کار می‌کنند (بدون سرور و بدون لپ‌تاپ)
     • سایت روی GitHub Pages کامل کار می‌کند
   اگر خالی بماند، سایت با بک‌اند Node خودمان (پوشهٔ server) کار می‌کند.

   حالت اختیاری دیگر (سایت روی دامنه‌ای جدا و API جای دیگر):
     window.CHARCOT_API_BASE = 'https://api.example.com';
   ============================================================ */

window.CHARCOT_SUPABASE = {
    url: '', // مثال: 'https://abcdefghijklm.supabase.co'
    anonKey: '', // کلید anon عمومی پروژه
};

// window.CHARCOT_API_BASE = 'https://api.example.com';
