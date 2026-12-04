-- ============================================================
--  شارکوت | Charcot — بستهٔ «یادگیری» (نسخهٔ ۲)
-- ------------------------------------------------------------
--  اجرا: Supabase → SQL Editor → New query → این فایل را کامل
--        کپی/پیست کن → Run
--
--  پیش‌نیاز: فایل supabase/schema.sql قبلاً اجرا شده باشد.
--  اجرای دوبارهٔ این فایل بی‌خطر است (همه‌چیز if not exists / or replace).
--
--  چه چیزی اضافه می‌شود؟
--    • reading_progress  : «این مطلب را خواندم» (پیشرفت مطالعهٔ هر عضو)
--    • notes             : یادداشت و هایلایت شخصی روی متن
--    • quiz_questions    : بانک سوال چهارگزینه‌ای
--    • quiz_answers      : کلید و توضیح پاسخ (از دید کاربران مخفی است)
--    • quiz_attempts     : پاسخ‌های هر عضو (برای کارنامه)
--    • flashcards        : فلش‌کارت
--    • flashcard_reviews : جعبهٔ مرور هر کارت (الگوریتم لایتنر)
--    • glossary          : واژه‌نامهٔ فارسی ↔ انگلیسی
--    • page_views        : آمار بازدید روزانه (بدون هیچ دادهٔ شخصی)
--
--  امنیت:
--    • هر عضو فقط ردیف‌های خودش را می‌بیند/تغییر می‌دهد (RLS).
--    • کلید سؤال‌ها در جدول جدا و بدون هیچ سیاستی است؛ نه anon و نه
--      عضو عادی نمی‌تواند آن را بخواند. تصحیح فقط با تابع submit_answer
--      انجام می‌شود تا تقلب ممکن نباشد.
--    • آمار بازدید فقط برای ادمین خواندنی است؛ نوشتنش از طریق
--      تابع امن track_view انجام می‌شود.
-- ============================================================

-- ============================================================
--  بخش ۱ — پیشرفت مطالعه
-- ============================================================
create table if not exists public.reading_progress (
    user_id   uuid not null references public.profiles (id) on delete cascade,
    page_slug text not null,
    item_key  text not null,
    read_at   timestamptz not null default now(),
    primary key (user_id, page_slug, item_key)
);
create index if not exists reading_progress_page_idx on public.reading_progress (page_slug, item_key);

alter table public.reading_progress enable row level security;

drop policy if exists reading_own on public.reading_progress;
create policy reading_own on public.reading_progress
    for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists reading_admin_read on public.reading_progress;
create policy reading_admin_read on public.reading_progress
    for select using (public.is_admin());

-- ============================================================
--  بخش ۲ — یادداشت و هایلایت شخصی
-- ============================================================
create table if not exists public.notes (
    id         uuid primary key default gen_random_uuid(),
    user_id    uuid not null references public.profiles (id) on delete cascade,
    page_slug  text not null,
    item_key   text not null default '',
    quote      text not null default '' check (char_length(quote) <= 800),
    body       text not null default '' check (char_length(body) <= 5000),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create index if not exists notes_user_idx on public.notes (user_id, created_at desc);

alter table public.notes enable row level security;

drop policy if exists notes_own on public.notes;
create policy notes_own on public.notes
    for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists notes_admin_read on public.notes;
create policy notes_admin_read on public.notes
    for select using (public.is_admin());

drop trigger if exists notes_touch on public.notes;
create trigger notes_touch before update on public.notes
    for each row execute function public.touch_updated_at();

-- ============================================================
--  بخش ۳ — بانک سوال چهارگزینه‌ای
-- ============================================================
create table if not exists public.quiz_questions (
    id           uuid primary key default gen_random_uuid(),
    page_slug    text not null,
    question_key text not null,
    stem         text not null default '',
    options      jsonb not null default '[]'::jsonb,
    difficulty   text not null default 'متوسط',
    sort_order   integer not null default 0,
    status       text not null default 'published' check (status in ('published', 'hidden')),
    origin       text not null default 'static' check (origin in ('static', 'admin')),
    created_at   timestamptz not null default now(),
    updated_at   timestamptz not null default now(),
    unique (page_slug, question_key)
);
create index if not exists quiz_questions_page_idx on public.quiz_questions (page_slug, sort_order);

-- کلید و توضیح پاسخ: هیچ سیاستی ندارد ⇒ هیچ کاربری از بیرون نمی‌تواند بخواند
create table if not exists public.quiz_answers (
    question_id  uuid primary key references public.quiz_questions (id) on delete cascade,
    answer_index smallint not null default 0,
    explanation  text not null default ''
);

create table if not exists public.quiz_attempts (
    id          bigserial primary key,
    user_id     uuid not null references public.profiles (id) on delete cascade,
    question_id uuid not null references public.quiz_questions (id) on delete cascade,
    chosen      smallint not null,
    is_correct  boolean not null,
    created_at  timestamptz not null default now()
);
create index if not exists quiz_attempts_user_idx on public.quiz_attempts (user_id, created_at desc);

alter table public.quiz_questions enable row level security;
alter table public.quiz_answers enable row level security;
alter table public.quiz_attempts enable row level security;

drop policy if exists questions_read on public.quiz_questions;
create policy questions_read on public.quiz_questions
    for select using (status = 'published' or public.is_admin());

drop policy if exists questions_admin_write on public.quiz_questions;
create policy questions_admin_write on public.quiz_questions
    for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists attempts_own on public.quiz_attempts;
create policy attempts_own on public.quiz_attempts
    for select using (user_id = auth.uid() or public.is_admin());

drop policy if exists attempts_insert_own on public.quiz_attempts;
create policy attempts_insert_own on public.quiz_attempts
    for insert with check (user_id = auth.uid());

drop trigger if exists questions_touch on public.quiz_questions;
create trigger questions_touch before update on public.quiz_questions
    for each row execute function public.touch_updated_at();

-- ============================================================
--  بخش ۴ — فلش‌کارت و تکرار فاصله‌دار
-- ============================================================
create table if not exists public.flashcards (
    id         uuid primary key default gen_random_uuid(),
    page_slug  text not null default '',
    card_key   text not null,
    front      text not null default '',
    back       text not null default '',
    hint       text not null default '',
    sort_order integer not null default 0,
    status     text not null default 'published' check (status in ('published', 'hidden')),
    origin     text not null default 'static' check (origin in ('static', 'admin')),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (page_slug, card_key)
);
create index if not exists flashcards_page_idx on public.flashcards (page_slug, sort_order);

create table if not exists public.flashcard_reviews (
    user_id          uuid not null references public.profiles (id) on delete cascade,
    card_id          uuid not null references public.flashcards (id) on delete cascade,
    box              smallint not null default 1 check (box between 1 and 5),
    due_on           date not null default current_date,
    reviews          integer not null default 0,
    lapses           integer not null default 0,
    last_reviewed_at timestamptz,
    primary key (user_id, card_id)
);
create index if not exists flashcard_reviews_due_idx on public.flashcard_reviews (user_id, due_on);

alter table public.flashcards enable row level security;
alter table public.flashcard_reviews enable row level security;

drop policy if exists flashcards_read on public.flashcards;
create policy flashcards_read on public.flashcards
    for select using (status = 'published' or public.is_admin());

drop policy if exists flashcards_admin_write on public.flashcards;
create policy flashcards_admin_write on public.flashcards
    for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists reviews_own on public.flashcard_reviews;
create policy reviews_own on public.flashcard_reviews
    for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists reviews_admin_read on public.flashcard_reviews;
create policy reviews_admin_read on public.flashcard_reviews
    for select using (public.is_admin());

drop trigger if exists flashcards_touch on public.flashcards;
create trigger flashcards_touch before update on public.flashcards
    for each row execute function public.touch_updated_at();

-- ============================================================
--  بخش ۵ — واژه‌نامهٔ پزشکی
-- ============================================================
create table if not exists public.glossary (
    id         uuid primary key default gen_random_uuid(),
    term_en    text not null,
    term_fa    text not null default '',
    definition text not null default '',
    category   text not null default '',
    status     text not null default 'published' check (status in ('published', 'hidden')),
    origin     text not null default 'static' check (origin in ('static', 'admin')),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (term_en)
);

alter table public.glossary enable row level security;

drop policy if exists glossary_read on public.glossary;
create policy glossary_read on public.glossary
    for select using (status = 'published' or public.is_admin());

drop policy if exists glossary_admin_write on public.glossary;
create policy glossary_admin_write on public.glossary
    for all using (public.is_admin()) with check (public.is_admin());

drop trigger if exists glossary_touch on public.glossary;
create trigger glossary_touch before update on public.glossary
    for each row execute function public.touch_updated_at();

-- ============================================================
--  بخش ۶ — آمار بازدید (بدون هیچ دادهٔ شخصی)
-- ============================================================
create table if not exists public.page_views (
    day  date not null,
    path text not null,
    hits bigint not null default 0,
    primary key (day, path)
);
create index if not exists page_views_day_idx on public.page_views (day desc);

alter table public.page_views enable row level security;

drop policy if exists views_admin_read on public.page_views;
create policy views_admin_read on public.page_views
    for select using (public.is_admin());

-- ============================================================
--  بخش ۷ — توابع امن
-- ============================================================

-- ثبت بازدید: ورودی به مسیرهای شناخته‌شده محدود می‌شود تا کسی
-- نتواند جدول را با مسیرهای الکی پر کند.
create or replace function public.track_view(p_path text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v text := lower(coalesce(p_path, ''));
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
       and v not in ('admin.html', 'panel.html', '404.html')
       and not exists (select 1 from public.content_pages where slug = v) then
        v := 'other';
    end if;
    insert into public.page_views (day, path, hits)
    values (current_date, v, 1)
    on conflict (day, path) do update set hits = public.page_views.hits + 1;
end;
$$;
grant execute on function public.track_view(text) to anon, authenticated;

-- تصحیح پاسخ: کلید سؤال هرگز به مرورگر فرستاده نمی‌شود
create or replace function public.submit_answer(p_question uuid, p_chosen integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_user    uuid := auth.uid();
    v_answer  smallint;
    v_expl    text;
    v_correct boolean;
begin
    if v_user is null then
        raise exception 'برای پاسخ‌دادن اول وارد حساب خود شو.' using errcode = '28000';
    end if;
    if p_chosen is null or p_chosen < 0 then
        raise exception 'گزینهٔ نامعتبر.' using errcode = '22023';
    end if;
    select a.answer_index, a.explanation
      into v_answer, v_expl
      from public.quiz_answers a
      join public.quiz_questions q on q.id = a.question_id
     where a.question_id = p_question and q.status = 'published';
    if v_answer is null then
        raise exception 'سؤال پیدا نشد.' using errcode = 'P0002';
    end if;
    v_correct := (p_chosen = v_answer);
    insert into public.quiz_attempts (user_id, question_id, chosen, is_correct)
    values (v_user, p_question, p_chosen::smallint, v_correct);
    return jsonb_build_object(
        'correct', v_correct,
        'answer_index', v_answer,
        'explanation', coalesce(v_expl, '')
    );
end;
$$;
grant execute on function public.submit_answer(uuid, integer) to authenticated;
revoke all on function public.submit_answer(uuid, integer) from public, anon;

-- خلاصهٔ پیشرفت هر صفحه برای عضو جاری
create or replace function public.study_summary()
returns table (page_slug text, total_items integer, read_items integer, last_read timestamptz)
language sql
stable
security invoker
set search_path = public
as $$
    select p.slug as page_slug,
           count(i.id)::integer as total_items,
           count(r.item_key)::integer as read_items,
           max(r.read_at) as last_read
      from public.content_pages p
      left join public.content_items i
             on i.page_slug = p.slug and i.status = 'published'
      left join public.reading_progress r
             on r.page_slug = p.slug and r.item_key = i.item_key and r.user_id = auth.uid()
     group by p.slug;
$$;
grant execute on function public.study_summary() to authenticated;
revoke all on function public.study_summary() from public, anon;

-- فهرست سؤال‌ها همراه کلید (فقط ادمین)
create or replace function public.admin_quiz_list(p_page text default null)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
    select coalesce(
        jsonb_agg(to_jsonb(x) order by x.page_slug, x.sort_order, x.question_key),
        '[]'::jsonb
    )
      from (
        select q.id,
               q.page_slug,
               q.question_key,
               q.stem,
               q.options,
               q.difficulty,
               q.sort_order,
               q.status,
               q.origin,
               coalesce(a.answer_index, 0) as answer_index,
               coalesce(a.explanation, '') as explanation
          from public.quiz_questions q
          left join public.quiz_answers a on a.question_id = q.id
         where public.is_admin()
           and (p_page is null or p_page = '' or q.page_slug = p_page)
      ) x;
$$;
revoke all on function public.admin_quiz_list(text) from public;
grant execute on function public.admin_quiz_list(text) to authenticated;

-- ذخیرهٔ سؤال + کلید به‌صورت اتمیک (فقط ادمین)
create or replace function public.admin_save_question(p_question jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_id      uuid := nullif(p_question->>'id', '')::uuid;
    v_slug    text := nullif(p_question->>'page_slug', '');
    v_key     text := nullif(p_question->>'question_key', '');
    v_options jsonb := coalesce(p_question->'options', '[]'::jsonb);
    v_index   integer := coalesce((p_question->>'answer_index')::integer, 0);
    v_status  text := case when p_question->>'status' = 'hidden' then 'hidden' else 'published' end;
begin
    if not public.is_admin() then
        raise exception 'فقط مدیر سایت اجازهٔ این کار را دارد.' using errcode = '42501';
    end if;
    if v_slug is null or v_key is null then
        raise exception 'صفحه و کلید سؤال الزامی است.' using errcode = '22023';
    end if;
    if jsonb_typeof(v_options) <> 'array' or jsonb_array_length(v_options) < 2 then
        raise exception 'سؤال باید حداقل دو گزینه داشته باشد.' using errcode = '22023';
    end if;
    if v_index < 0 or v_index >= jsonb_array_length(v_options) then
        raise exception 'شمارهٔ پاسخ درست خارج از محدودهٔ گزینه‌هاست.' using errcode = '22023';
    end if;

    if v_id is null then
        insert into public.quiz_questions (page_slug, question_key, stem, options, difficulty, sort_order, status, origin)
        values (v_slug, v_key, coalesce(p_question->>'stem', ''), v_options,
                coalesce(nullif(p_question->>'difficulty', ''), 'متوسط'),
                coalesce((p_question->>'sort_order')::integer, 0), v_status, 'admin')
        returning id into v_id;
    else
        update public.quiz_questions
           set page_slug    = v_slug,
               question_key = v_key,
               stem         = coalesce(p_question->>'stem', stem),
               options      = v_options,
               difficulty   = coalesce(nullif(p_question->>'difficulty', ''), difficulty),
               sort_order   = coalesce((p_question->>'sort_order')::integer, sort_order),
               status       = v_status
         where id = v_id;
        if not found then
            raise exception 'سؤال پیدا نشد.' using errcode = 'P0002';
        end if;
    end if;

    insert into public.quiz_answers (question_id, answer_index, explanation)
    values (v_id, v_index::smallint, coalesce(p_question->>'explanation', ''))
    on conflict (question_id) do update
        set answer_index = excluded.answer_index,
            explanation  = excluded.explanation;

    return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.admin_save_question(jsonb) from public;
grant execute on function public.admin_save_question(jsonb) to authenticated;

-- ============================================================
--  بخش ۸ — تنظیمات پیش‌فرض قابلیت‌ها
-- ============================================================
insert into public.site_settings (key, value)
values ('study', '{"progress":true,"quiz":true,"flashcards":true,"glossary":true,"notes":true}'::jsonb)
on conflict (key) do nothing;

-- ============================================================
--  پایان — بعد از اجرا، «select count(*) from public.quiz_questions;»
--  باید بدون خطا اجرا شود (حتی اگر صفر باشد).
-- ============================================================