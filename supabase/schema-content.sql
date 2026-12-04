-- ============================================================
--  شارکوت | Charcot — بستهٔ «محتوای غنی» (نسخهٔ ۴)
-- ------------------------------------------------------------
--  اجرا: Supabase → SQL Editor → New query → کپی/پیست → Run
--  پیش‌نیاز: schema.sql، schema-study.sql و schema-review.sql اجرا شده باشند.
--  اجرای دوبارهٔ این فایل بی‌خطر است.
--
--  چه چیزی اضافه می‌شود؟
--    • سطل «charcot-media» برای آپلود عکس و PDF (۱ گیگابایت رایگان)
--    • ستون publish_at برای زمان‌بندی انتشار مطلب‌ها و صفحه‌ها
--    • جدول content_revisions برای تاریخچهٔ ویرایش + تریگر خودکار
--
--  امنیت:
--    • خواندن فایل‌ها برای همه آزاد است (چون مطلب آموزشی‌اند)
--    • آپلود و حذف فایل فقط برای ادمین
--    • مطلب زمان‌بندی‌شده برای کاربران عادی تا رسیدن زمان دیده نمی‌شود
-- ============================================================

-- ============================================================
--  بخش ۱ — سطل فایل‌ها (عکس و PDF)
-- ============================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
    'charcot-media',
    'charcot-media',
    true,
    10485760, -- ۱۰ مگابایت برای هر فایل
    array['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf']
)
on conflict (id) do update
    set public = true,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists charcot_media_read on storage.objects;
create policy charcot_media_read on storage.objects
    for select using (bucket_id = 'charcot-media');

drop policy if exists charcot_media_insert on storage.objects;
create policy charcot_media_insert on storage.objects
    for insert to authenticated
    with check (bucket_id = 'charcot-media' and public.is_admin());

drop policy if exists charcot_media_update on storage.objects;
create policy charcot_media_update on storage.objects
    for update to authenticated
    using (bucket_id = 'charcot-media' and public.is_admin())
    with check (bucket_id = 'charcot-media' and public.is_admin());

drop policy if exists charcot_media_delete on storage.objects;
create policy charcot_media_delete on storage.objects
    for delete to authenticated
    using (bucket_id = 'charcot-media' and public.is_admin());

-- ============================================================
--  بخش ۲ — زمان‌بندی انتشار
-- ============================================================
alter table public.content_items add column if not exists publish_at timestamptz;
alter table public.content_pages add column if not exists publish_at timestamptz;

create index if not exists content_items_publish_idx
    on public.content_items (publish_at) where publish_at is not null;

-- مطلب زمان‌بندی‌شده تا رسیدن زمان برای کاربران عادی پنهان است
drop policy if exists items_read on public.content_items;
create policy items_read on public.content_items
    for select using (
        (status = 'published' and (publish_at is null or publish_at <= now()))
        or public.is_admin()
    );

drop policy if exists pages_read on public.content_pages;
create policy pages_read on public.content_pages
    for select using (
        (status = 'published' and (publish_at is null or publish_at <= now()))
        or public.is_admin()
    );

-- ============================================================
--  بخش ۳ — تاریخچهٔ ویرایش
-- ============================================================
create table if not exists public.content_revisions (
    id          bigserial primary key,
    page_slug   text not null,
    item_key    text not null,
    snapshot    jsonb not null,
    action      text not null default 'update',
    actor_id    uuid,
    actor_label text,
    created_at  timestamptz not null default now()
);
create index if not exists content_revisions_lookup_idx
    on public.content_revisions (page_slug, item_key, created_at desc);

alter table public.content_revisions enable row level security;

drop policy if exists revisions_admin_read on public.content_revisions;
create policy revisions_admin_read on public.content_revisions
    for select using (public.is_admin());

drop policy if exists revisions_admin_delete on public.content_revisions;
create policy revisions_admin_delete on public.content_revisions
    for delete using (public.is_admin());

-- ثبت خودکار نسخهٔ قبلی هنگام هر ویرایش محتوایی
create or replace function public.log_content_revision()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_label text;
begin
    select coalesce(nullif(p.fullname, ''), p.username)
      into v_label
      from public.profiles p
     where p.id = auth.uid();

    insert into public.content_revisions (page_slug, item_key, snapshot, action, actor_id, actor_label)
    values (old.page_slug, old.item_key, to_jsonb(old), 'update', auth.uid(), v_label);

    -- فقط ۲۰ نسخهٔ آخر هر مطلب نگه داشته می‌شود
    delete from public.content_revisions r
     where r.page_slug = old.page_slug
       and r.item_key = old.item_key
       and r.id not in (
           select id
             from public.content_revisions
            where page_slug = old.page_slug and item_key = old.item_key
            order by created_at desc, id desc
            limit 20
       );

    return new;
end;
$$;

drop trigger if exists items_revision on public.content_items;
create trigger items_revision
    after update on public.content_items
    for each row
    when (
        old.body_html is distinct from new.body_html
        or old.title is distinct from new.title
        or old.subtitle is distinct from new.subtitle
        or old.icon is distinct from new.icon
        or old.status is distinct from new.status
    )
    execute function public.log_content_revision();

-- ============================================================
--  بخش ۴ — نمایش سریع‌تر مطلب‌های منتشرشده
-- ============================================================
create index if not exists content_items_published_idx
    on public.content_items (page_slug, sort_order)
    where status = 'published';

-- ============================================================
--  پایان — آزمایش:
--    select count(*) from storage.buckets where id = 'charcot-media';
--    select count(*) from public.content_revisions;
-- ============================================================