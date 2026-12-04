-- ============================================================
--  شارکوت | Charcot — اسکیمای Supabase
-- ------------------------------------------------------------
--  اجرا: Supabase → SQL Editor → New query → این فایل را کامل
--        کپی/پیست کن → Run
--
--  چه چیزی ساخته می‌شود؟
--    • profiles        : پروفایل اعضا (نام، نام کاربری، موبایل، نقش)
--    • content_pages   : صفحه‌های محتوایی سایت
--    • content_items   : مطلب‌های هر صفحه (آکاردئون/سرفصل)
--    • site_settings   : متن‌های هیرو، آمار، پرسش‌های متداول، فوتر و اطلاعیه
--    • bookmarks       : نشان‌شده‌های هر عضو
--    • audit_log       : گزارش رویدادها
--
--  امنیت: همهٔ جدول‌ها RLS دارند؛
--    • هر عضو فقط دادهٔ خودش را می‌بیند
--    • محتوا برای همه خوانا است، ولی فقط «ادمین» می‌تواند تغییرش دهد
--    • نقش هرگز از سمت سایت قابل تغییر نیست (تریگر محافظ)
--
--  نکته: ترتیب اجرا مهم است (تابع‌ها بعد از جدول‌ها تعریف می‌شوند)
--        و اجرای دوبارهٔ این فایل بی‌خطر است.
-- ============================================================

-- ============================================================
--  بخش ۱ — جدول اعضا
-- ============================================================
create table if not exists public.profiles (
    id            uuid primary key references auth.users (id) on delete cascade,
    fullname      text not null default '',
    username      text not null unique,
    email         text unique,
    phone         text unique,
    university    text,
    role          text not null default 'user' check (role in ('user', 'admin')),
    status        text not null default 'active' check (status in ('active', 'disabled')),
    last_login_at timestamptz,
    created_at    timestamptz not null default now(),
    updated_at    timestamptz not null default now()
);

-- ============================================================
--  بخش ۲ — توابع کمکی (بعد از جدول‌ها)
-- ============================================================

-- آیا کاربر جاری ادمین است؟
-- (زبان plpgsql انتخاب شده تا بدنهٔ تابع هنگام ساخت بررسی نشود و
--  ترتیب تعریف‌ها مشکلی ایجاد نکند)
create or replace function public.is_admin()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
    return exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and p.role = 'admin' and p.status = 'active'
    );
end;
$$;

-- به‌روزرسانی خودکار updated_at
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
    new.updated_at := now();
    return new;
end;
$$;

-- ورود با «نام کاربری»: تبدیل نام کاربری/ایمیل به ایمیل
-- (چون RLS اجازهٔ خواندن پروفایل دیگران را به کاربر مهمان نمی‌دهد)
create or replace function public.email_for_login(identifier text)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    found_email text;
begin
    select p.email into found_email
    from public.profiles p
    where lower(p.username) = lower(identifier)
       or lower(p.email) = lower(identifier)
    limit 1;
    return found_email;
end;
$$;

grant execute on function public.email_for_login(text) to anon, authenticated;

-- ============================================================
--  بخش ۳ — امنیت جدول اعضا (RLS)
-- ============================================================
alter table public.profiles enable row level security;

drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
    for select using (auth.uid() = id or public.is_admin());

drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own on public.profiles
    for insert with check (auth.uid() = id and role = 'user');

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
    for update using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists profiles_delete_own on public.profiles;
create policy profiles_delete_own on public.profiles
    for delete using (auth.uid() = id);

drop policy if exists profiles_admin_all on public.profiles;
create policy profiles_admin_all on public.profiles
    for all using (public.is_admin()) with check (public.is_admin());

-- محافظ: کاربر عادی نمی‌تواند نقش/وضعیت/شناسهٔ خودش را عوض کند.
-- نکتهٔ مهم: وقتی دستور از SQL Editor یا با کلید service_role اجرا می‌شود،
-- auth.uid() خالی (NULL) است؛ آن مسیر «مدیر سرور» است و اجازهٔ تغییر نقش دارد.
-- اما کاربر وارد‌شدهٔ عادی (auth.uid پر، ولی ادمین نیست) نمی‌تواند نقشش را عوض کند.
create or replace function public.guard_profile_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if auth.uid() is not null and not public.is_admin() then
        new.id := old.id;
        new.role := old.role;
        new.status := old.status;
        new.created_at := old.created_at;
    end if;
    new.updated_at := now();
    return new;
end;
$$;

drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard
    before update on public.profiles
    for each row execute function public.guard_profile_update();

-- ساخت خودکار پروفایل هنگام ثبت‌نام
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    insert into public.profiles (id, fullname, username, email, phone, university, role, status)
    values (
        new.id,
        coalesce(new.raw_user_meta_data ->> 'fullname', ''),
        coalesce(new.raw_user_meta_data ->> 'username', split_part(new.email, '@', 1)),
        new.email,
        nullif(new.raw_user_meta_data ->> 'phone', ''),
        nullif(new.raw_user_meta_data ->> 'university', ''),
        'user',
        'active'
    )
    on conflict (id) do nothing;
    return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
    after insert on auth.users
    for each row execute function public.handle_new_user();

-- ============================================================
--  بخش ۴ — صفحه‌ها و مطلب‌های محتوا
-- ============================================================
create table if not exists public.content_pages (
    slug        text primary key,
    title       text not null,
    description text,
    sort_order  integer not null default 0,
    status      text not null default 'published' check (status in ('published', 'hidden')),
    updated_at  timestamptz not null default now()
);

create table if not exists public.content_items (
    id         bigserial primary key,
    page_slug  text not null references public.content_pages (slug) on delete cascade,
    item_key   text not null,
    kind       text not null default 'accordion' check (kind in ('accordion', 'section')),
    level      integer not null default 3,
    ordinal    integer not null default 0,
    title      text not null,
    icon       text default '',
    subtitle   text default '',
    body_html  text not null default '',
    sort_order integer not null default 0,
    status     text not null default 'published' check (status in ('published', 'hidden')),
    origin     text not null default 'static' check (origin in ('static', 'admin')),
    edited     boolean not null default false,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (page_slug, item_key)
);
create index if not exists content_items_page_idx on public.content_items (page_slug, sort_order);

alter table public.content_pages enable row level security;
alter table public.content_items enable row level security;

drop policy if exists pages_read on public.content_pages;
create policy pages_read on public.content_pages
    for select using (status = 'published' or public.is_admin());

drop policy if exists pages_admin_write on public.content_pages;
create policy pages_admin_write on public.content_pages
    for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists items_read on public.content_items;
create policy items_read on public.content_items
    for select using (status = 'published' or public.is_admin());

drop policy if exists items_admin_write on public.content_items;
create policy items_admin_write on public.content_items
    for all using (public.is_admin()) with check (public.is_admin());

drop trigger if exists pages_touch on public.content_pages;
create trigger pages_touch before update on public.content_pages
    for each row execute function public.touch_updated_at();

drop trigger if exists items_touch on public.content_items;
create trigger items_touch before update on public.content_items
    for each row execute function public.touch_updated_at();

-- ============================================================
--  بخش ۵ — تنظیمات سایت
-- ============================================================
create table if not exists public.site_settings (
    key        text primary key,
    value      jsonb not null,
    updated_at timestamptz not null default now()
);

alter table public.site_settings enable row level security;

drop policy if exists settings_read on public.site_settings;
create policy settings_read on public.site_settings for select using (true);

drop policy if exists settings_admin_write on public.site_settings;
create policy settings_admin_write on public.site_settings
    for all using (public.is_admin()) with check (public.is_admin());

drop trigger if exists settings_touch on public.site_settings;
create trigger settings_touch before update on public.site_settings
    for each row execute function public.touch_updated_at();

-- تنظیمات پیش‌فرض (متن‌های صفحهٔ اصلی)
insert into public.site_settings (key, value) values
    ('site', '{"title":"شارکوت | Charcot - مرجع تخصصی دانشجویان پزشکی","description":"پلتفرم هوشمند یادگیری و پژوهش ویژه دانشجویان پزشکی؛ درس‌نامه‌های علوم پایه، کورس‌های استاجری، کیس‌های بالینی و بانک سوالات بر اساس رفرنس‌های روز."}'::jsonb),
    ('announcement', '{"enabled":false,"type":"info","text":"","link":"","link_label":""}'::jsonb),
    ('hero', '{"badge":"🎓 مرجع تخصصی دانشجویان پزشکی","title_html":"از علوم پایه تا <span>کارورزی بالینی</span>، یک مسیر یادگیری کامل","text":"شارکوت؛ درس‌نامه‌های ساختاریافته، کورس‌های استاجری، کیس‌های واقعی بیمارستانی و بانک سوالات — همه در یک جا و بر اساس رفرنس‌های روز پزشکی.","notes":["✅ رایگان و بدون نصب","🔍 جستجوی سریع با Ctrl + K","🌙 حالت روز و شب"],"cta_primary":"🚀 شروع یادگیری رایگان","cta_secondary":"📚 مشاهده بخش‌های آموزشی"}'::jsonb),
    ('stats', '[{"value":"۹","label":"بخش آموزشی جامع"},{"value":"۵۰+","label":"درس و کورس تخصصی"},{"value":"۱۴","label":"کورس بالینی استاجری"},{"value":"۳","label":"کیس تشریحی بالینی"}]'::jsonb),
    ('faq', '[{"q":"💡 آیا استفاده از شارکوت رایگان است؟","a":"بله؛ تمام بخش‌های آموزشی شامل علوم پایه، فیزیوپاتولوژی، راهنمای استاجری و کیس‌های بالینی کاملاً رایگان هستند و هیچ هزینه‌ای دریافت نمی‌شود."},{"q":"📱 آیا باید نرم‌افزار خاصی نصب کنم؟","a":"خیر. شارکوت یک وب‌سایت است و در مرورگر موبایل، تبلت و کامپیوتر اجرا می‌شود."},{"q":"🔎 چطور سریع یک درس یا کیس پیدا کنم؟","a":"روی ذره‌بین بالای صفحه بزن یا کلیدهای Ctrl + K را فشار بده."},{"q":"📚 محتوا بر اساس کدام منابع است؟","a":"محتوا بر اساس رفرنس‌های استاندارد پزشکی مانند هاریسون، دیویدسون، گایتون، رابینز و گایدلاین‌های روز بالینی مرتب شده است."},{"q":"🧠 کیس‌های بالینی شامل چه چیزی هستند؟","a":"هر کیس شامل شرح‌حال و سناریوی واقعی بیمار، یافته‌های معاینه، اقدامات تشخیصی، افتراق‌های مهم و پاسخ تشریحی با طرح درمان استاندارد است."}]'::jsonb),
    ('footer', '{"about":"پلتفرم هوشمند یادگیری و پژوهش ویژه دانشجویان پزشکی؛ از علوم پایه تا کارورزی بالینی.","tagline":"Educate • Research • Inspire","copyright":"© 2026 شارکوت (Charcot) — همه حقوق محفوظ است."}'::jsonb)
on conflict (key) do nothing;

-- ============================================================
--  بخش ۶ — نشان‌شده‌ها
-- ============================================================
create table if not exists public.bookmarks (
    user_id    uuid not null references public.profiles (id) on delete cascade,
    page_slug  text not null,
    item_key   text not null,
    title      text,
    created_at timestamptz not null default now(),
    primary key (user_id, page_slug, item_key)
);

alter table public.bookmarks enable row level security;

drop policy if exists bookmarks_own on public.bookmarks;
create policy bookmarks_own on public.bookmarks
    for all using (auth.uid() = user_id or public.is_admin())
    with check (auth.uid() = user_id);

-- ============================================================
--  بخش ۷ — گزارش رویدادها
-- ============================================================
create table if not exists public.audit_log (
    id          bigserial primary key,
    actor_id    uuid,
    actor_label text,
    action      text not null,
    target      text,
    detail      text,
    created_at  timestamptz not null default now()
);

alter table public.audit_log enable row level security;

drop policy if exists audit_insert on public.audit_log;
create policy audit_insert on public.audit_log
    for insert with check (auth.uid() = actor_id);

drop policy if exists audit_admin_read on public.audit_log;
create policy audit_admin_read on public.audit_log
    for select using (public.is_admin());

-- ============================================================
--  بخش ۸ — بررسی نهایی
-- ============================================================
-- بعد از اجرا: یک حساب با فرم ثبت‌نام سایت بساز، سپس برای ادمین‌کردن آن،
-- این دستور را با نام کاربری خودت اجرا کن:
--
--   update public.profiles set role = 'admin' where username = 'نام-کاربری-تو';
--
select
    'اسکیمای شارکوت با موفقیت ساخته شد ✅' as result,
    (select count(*) from public.profiles) as profiles,
    (select count(*) from public.content_pages) as pages,
    (select count(*) from public.site_settings) as settings;
