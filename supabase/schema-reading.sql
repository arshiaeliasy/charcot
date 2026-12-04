-- ============================================================
--  شارکوت | Charcot — بستهٔ «راحتی مطالعه» (نسخهٔ ۶ — فاز ۴)
-- ------------------------------------------------------------
--  اجرا: Supabase → SQL Editor → New query → کپی/پیست → Run
--  اجرای دوبارهٔ این فایل بی‌خطر است.
--
--  چه چیزی اضافه می‌شود؟
--    • ستون summary برای هر مطلب: خلاصهٔ یک‌خطی (برای «حالت مرور سریع»)
--
--  اگر خالی بگذاری، سایت خودش جملهٔ اول متن را به‌عنوان خلاصه نشان می‌دهد.
-- ============================================================

alter table public.content_items
    add column if not exists summary text not null default '';

-- محدودیت طول فقط برای ورودی‌های بعدی (داده‌های قبلی دست‌نخورده می‌مانند)
do $$
begin
    if not exists (
        select 1 from pg_constraint where conname = 'content_items_summary_len'
    ) then
        alter table public.content_items
            add constraint content_items_summary_len check (char_length(summary) <= 500);
    end if;
end $$;

-- ============================================================
--  پایان — آزمایش:
--    select count(*) from public.content_items where summary <> '';
-- ============================================================