-- ============================================================
--  شارکوت | Charcot — بستهٔ «آمار پیشرفته» (نسخهٔ ۷ — فاز ۵)
-- ------------------------------------------------------------
--  اجرا: Supabase → SQL Editor → New query → کپی/پیست → Run
--  اجرای دوبارهٔ این فایل بی‌خطر است.
--
--  چه چیزی اضافه می‌شود؟
--    • ستون total_seconds در page_views: مجموع زمان ماندن کاربران
--    • track_time(): ثبت زمان مطالعهٔ هر صفحه (بدون هیچ دادهٔ شخصی)
--    • admin_quiz_stats(): نرخ پاسخ درست هر بخش، مجموع همهٔ اعضا
-- ============================================================

alter table public.page_views
    add column if not exists total_seconds bigint not null default 0;

-- ثبت زمان ماندن: بدون کوکی، بدون هویت، و بدون ذخیرهٔ زمان‌های بی‌معنا
create or replace function public.track_time(p_path text, p_seconds integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v text := lower(coalesce(p_path, ''));
    v_sec integer := greatest(0, least(3600, coalesce(p_seconds, 0)));
begin
    v := regexp_replace(v, '[?#].*$', '');
    v := regexp_replace(v, '^.*/', '');
    if v = '' or v = '.' then
        v := 'index.html';
    end if;
    if v !~ '^[a-z0-9._-]{1,80}$' then
        return;
    end if;
    if v <> 'index.html'
       and v not in ('admin.html', 'panel.html', '404.html', 'whats-new.html', 'print-cases.html')
       and not exists (select 1 from public.content_pages where slug = v) then
        v := 'other';
    end if;
    -- کمتر از ۳ ثانیه معمولاً «باز کردن و بستن تصادفی» است
    if v_sec < 3 then
        return;
    end if;
    insert into public.page_views (day, path, hits, total_seconds)
    values (current_date, v, 0, v_sec)
    on conflict (day, path) do update
        set total_seconds = public.page_views.total_seconds + excluded.total_seconds;
end;
$$;
grant execute on function public.track_time(text, integer) to anon, authenticated;

-- آمار آزمون همهٔ اعضا (فقط ادمین): کدام بخش‌ها سخت‌ترند
create or replace function public.admin_quiz_stats()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
    select coalesce(jsonb_agg(to_jsonb(x) order by x.percent, x.attempts desc), '[]'::jsonb)
      from (
        select q.page_slug,
               coalesce(p.title, q.page_slug) as page_title,
               count(*)::integer as attempts,
               count(*) filter (where a.is_correct)::integer as correct,
               round(100.0 * count(*) filter (where a.is_correct) / greatest(1, count(*)))::integer as percent
          from public.quiz_attempts a
          join public.quiz_questions q on q.id = a.question_id
          left join public.content_pages p on p.slug = q.page_slug
         where public.is_admin()
         group by q.page_slug, p.title
      ) x;
$$;
revoke all on function public.admin_quiz_stats() from public, anon;
grant execute on function public.admin_quiz_stats() to authenticated;

-- ============================================================
--  پایان — آزمایش:
--    select path, hits, total_seconds from public.page_views order by day desc limit 5;
--    select public.admin_quiz_stats();
-- ============================================================