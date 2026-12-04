-- ============================================================
--  شارکوت | Charcot — بستهٔ «تعامل کاربران» (نسخهٔ ۵ — فاز ۳)
-- ------------------------------------------------------------
--  اجرا: Supabase → SQL Editor → New query → کپی/پیست → Run
--  پیش‌نیاز: schema.sql، schema-study.sql، schema-review.sql، schema-content.sql
--  اجرای دوبارهٔ این فایل بی‌خطر است.
--
--  چه چیزی اضافه می‌شود؟
--    • content_reports : گزارش خطای محتوایی + صف بررسی ادمین
--    • qna             : پرسش کاربران + پاسخ ادمین (با تأیید قبل از نمایش)
--    • item_ratings    : امتیاز «این مطلب چقدر کمک کرد؟» (۱ تا ۵)
--    • item_ratings_summary() : میانگین امتیاز هر مطلب (عمومی، بدون هویت)
--    • admin_ratings_summary(): گزارش امتیازها برای ادمین
--
--  امنیت:
--    • هر کاربر فقط گزارش/پرسش/امتیاز خودش را می‌بیند (RLS)
--    • پرسش تا تأیید ادمین برای دیگران دیده نمی‌شود
--    • کاربر عادی با تریگر محافظ نمی‌تواند پرسش خودش را «تأییدشده» کند
--    • میانگین امتیازها بدون افشای هویت رأی‌دهندگان برگردانده می‌شود
-- ============================================================

-- ============================================================
--  بخش ۱ — گزارش خطای محتوایی
-- ============================================================
create table if not exists public.content_reports (
    id          uuid primary key default gen_random_uuid(),
    user_id     uuid references public.profiles (id) on delete set null,
    page_slug   text not null,
    item_key    text not null default '',
    item_title  text not null default '',
    kind        text not null default 'error' check (kind in ('error', 'typo', 'suggestion', 'other')),
    message     text not null default '' check (char_length(message) <= 2000),
    contact     text not null default '',
    status      text not null default 'new' check (status in ('new', 'seen', 'done', 'rejected')),
    admin_note  text not null default '',
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now()
);
create index if not exists content_reports_queue_idx on public.content_reports (status, created_at desc);

alter table public.content_reports enable row level security;

drop policy if exists reports_insert_own on public.content_reports;
create policy reports_insert_own on public.content_reports
    for insert to authenticated with check (user_id = auth.uid());

drop policy if exists reports_read_own on public.content_reports;
create policy reports_read_own on public.content_reports
    for select using (user_id = auth.uid() or public.is_admin());

drop policy if exists reports_admin_update on public.content_reports;
create policy reports_admin_update on public.content_reports
    for update using (public.is_admin()) with check (public.is_admin());

drop policy if exists reports_admin_delete on public.content_reports;
create policy reports_admin_delete on public.content_reports
    for delete using (public.is_admin());

drop trigger if exists reports_touch on public.content_reports;
create trigger reports_touch before update on public.content_reports
    for each row execute function public.touch_updated_at();

-- ============================================================
--  بخش ۲ — پرسش و پاسخ زیر هر مطلب
-- ============================================================
create table if not exists public.qna (
    id          uuid primary key default gen_random_uuid(),
    user_id     uuid references public.profiles (id) on delete set null,
    author_label text not null default '',
    page_slug   text not null,
    item_key    text not null default '',
    question    text not null default '' check (char_length(question) <= 2000),
    answer      text not null default '' check (char_length(answer) <= 4000),
    answered_by text not null default '',
    answered_at timestamptz,
    status      text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now()
);
create index if not exists qna_page_idx on public.qna (page_slug, created_at desc);
create index if not exists qna_queue_idx on public.qna (status, created_at desc);

alter table public.qna enable row level security;

drop policy if exists qna_read on public.qna;
create policy qna_read on public.qna
    for select using (status = 'approved' or user_id = auth.uid() or public.is_admin());

drop policy if exists qna_insert_own on public.qna;
create policy qna_insert_own on public.qna
    for insert to authenticated with check (user_id = auth.uid() and status = 'pending');

drop policy if exists qna_update on public.qna;
create policy qna_update on public.qna
    for update using (user_id = auth.uid() or public.is_admin())
    with check (user_id = auth.uid() or public.is_admin());

drop policy if exists qna_admin_delete on public.qna;
create policy qna_admin_delete on public.qna
    for delete using (public.is_admin());

-- کاربر عادی نه می‌تواند پرسش خودش را تأیید کند، نه پاسخ بگذارد
create or replace function public.guard_qna_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if auth.uid() is not null and not public.is_admin() then
        new.status := old.status;
        new.answer := old.answer;
        new.answered_by := old.answered_by;
        new.answered_at := old.answered_at;
        new.user_id := old.user_id;
        new.page_slug := old.page_slug;
        new.item_key := old.item_key;
        new.author_label := old.author_label;
    end if;
    new.updated_at := now();
    return new;
end;
$$;

drop trigger if exists qna_guard on public.qna;
create trigger qna_guard before update on public.qna
    for each row execute function public.guard_qna_update();

-- ============================================================
--  بخش ۳ — امتیاز مفیدبودن هر مطلب
-- ============================================================
create table if not exists public.item_ratings (
    user_id    uuid not null references public.profiles (id) on delete cascade,
    page_slug  text not null,
    item_key   text not null,
    rating     smallint not null check (rating between 1 and 5),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    primary key (user_id, page_slug, item_key)
);
create index if not exists item_ratings_page_idx on public.item_ratings (page_slug, item_key);

alter table public.item_ratings enable row level security;

drop policy if exists ratings_own on public.item_ratings;
create policy ratings_own on public.item_ratings
    for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists ratings_admin_read on public.item_ratings;
create policy ratings_admin_read on public.item_ratings
    for select using (public.is_admin());

-- میانگین امتیاز هر مطلب (بدون افشای هویت رأی‌دهنده‌ها)
create or replace function public.item_ratings_summary(p_page text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
    select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb)
      from (
        select item_key,
               round(avg(rating)::numeric, 1) as average,
               count(*)::integer as votes
          from public.item_ratings
         where page_slug = p_page
         group by item_key
      ) x;
$$;
revoke all on function public.item_ratings_summary(text) from public;
grant execute on function public.item_ratings_summary(text) to anon, authenticated;

-- گزارش امتیازها برای ادمین (کم‌امتیازترین‌ها اول)
create or replace function public.admin_ratings_summary()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
    select coalesce(jsonb_agg(to_jsonb(x) order by x.average, x.votes desc), '[]'::jsonb)
      from (
        select r.page_slug,
               r.item_key,
               coalesce(i.title, r.item_key) as title,
               round(avg(r.rating)::numeric, 1) as average,
               count(*)::integer as votes
          from public.item_ratings r
          left join public.content_items i
                 on i.page_slug = r.page_slug and i.item_key = r.item_key
         where public.is_admin()
         group by r.page_slug, r.item_key, i.title
      ) x;
$$;
revoke all on function public.admin_ratings_summary() from public, anon;
grant execute on function public.admin_ratings_summary() to authenticated;

-- ============================================================
--  بخش ۴ — آمار تازه‌ترین تغییرات (برای صفحهٔ «تازه‌ها»)
-- ============================================================
create or replace function public.recent_updates(p_days integer default 60, p_limit integer default 40)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
    select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb)
      from (
        select i.page_slug,
               i.item_key,
               i.title,
               coalesce(i.subtitle, '') as subtitle,
               i.updated_at,
               coalesce(p.title, i.page_slug) as page_title
          from public.content_items i
          left join public.content_pages p on p.slug = i.page_slug
         where i.status = 'published'
           and (i.publish_at is null or i.publish_at <= now())
           and i.updated_at >= now() - (greatest(1, least(365, coalesce(p_days, 60))) || ' days')::interval
         order by i.updated_at desc
         limit greatest(1, least(100, coalesce(p_limit, 40)))
      ) x;
$$;
grant execute on function public.recent_updates(integer, integer) to anon, authenticated;

-- ============================================================
--  پایان — آزمایش:
--    select count(*) from public.qna;
--    select public.item_ratings_summary('pathophysiology.html');
-- ============================================================