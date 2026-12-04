-- ============================================================
--  شارکوت | Charcot — بستهٔ «مرور هوشمند» (نسخهٔ ۳)
-- ------------------------------------------------------------
--  اجرا: Supabase → SQL Editor → New query → کپی/پیست → Run
--  پیش‌نیاز: schema.sql و schema-study.sql قبلاً اجرا شده باشند.
--  اجرای دوبارهٔ این فایل بی‌خطر است.
--
--  چه چیزی اضافه می‌شود؟
--    • content_reviews   : جعبهٔ مرور فاصله‌دار برای خودِ مطالب خوانده‌شده
--    • review_content()  : ثبت نتیجهٔ مرور یک مطلب (جعبه/زمان مرور بعدی)
--    • content_review_due(): مطلب‌هایی که امروز وقت مرورشان است
--    • mistake_questions(): سؤال‌هایی که آخرین پاسخ کاربر به آن‌ها غلط بوده
--    • study_calendar()  : تقویم مطالعه (خوانده‌شده، آزمون، فلش‌کارت)
--    • weak_pages()      : نقاط ضعف به تفکیک بخش
--    • random_quiz()     : انتخاب تصادفی سؤال برای آزمون ترکیبی
--    • submit_exam()     : تصحیح یک‌جای آزمون + ثبت همهٔ پاسخ‌ها
--
--  امنیت: همهٔ توابع با auth.uid() کار می‌کنند و فقط ردیف‌های خودِ
--  کاربر را برمی‌گردانند؛ کلید پاسخ‌ها هرگز به مرورگر فرستاده نمی‌شود.
-- ============================================================

-- ============================================================
--  بخش ۱ — جعبهٔ مرور مطالب خوانده‌شده
-- ============================================================
create table if not exists public.content_reviews (
    user_id          uuid not null references public.profiles (id) on delete cascade,
    page_slug        text not null,
    item_key         text not null,
    box              smallint not null default 1 check (box between 1 and 5),
    due_on           date not null default current_date,
    reviews          integer not null default 0,
    lapses           integer not null default 0,
    last_reviewed_at timestamptz,
    primary key (user_id, page_slug, item_key)
);
create index if not exists content_reviews_due_idx on public.content_reviews (user_id, due_on);

alter table public.content_reviews enable row level security;

drop policy if exists content_reviews_own on public.content_reviews;
create policy content_reviews_own on public.content_reviews
    for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists content_reviews_admin_read on public.content_reviews;
create policy content_reviews_admin_read on public.content_reviews
    for select using (public.is_admin());

-- ============================================================
--  بخش ۲ — ثبت مرور یک مطلب
-- ============================================================
create or replace function public.review_content(p_page text, p_item text, p_grade text)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
    v_user    uuid := auth.uid();
    v_box     smallint := 0;
    v_reviews integer := 0;
    v_lapses  integer := 0;
    v_due     date;
    v_days    integer[] := array[0, 1, 3, 7, 16, 35];
begin
    if v_user is null then
        raise exception 'برای مرور کردن اول وارد حساب خود شو.' using errcode = '28000';
    end if;
    if coalesce(p_page, '') = '' or coalesce(p_item, '') = '' then
        raise exception 'مطلب نامعتبر است.' using errcode = '22023';
    end if;

    select box, reviews, lapses
      into v_box, v_reviews, v_lapses
      from public.content_reviews
     where user_id = v_user and page_slug = p_page and item_key = p_item;

    v_box := coalesce(v_box, 0);
    v_reviews := coalesce(v_reviews, 0);
    v_lapses := coalesce(v_lapses, 0);

    if p_grade = 'again' then
        v_box := 1;
        v_lapses := v_lapses + 1;
    elsif p_grade = 'easy' then
        v_box := least(5, greatest(1, v_box + 2));
    else
        v_box := least(5, greatest(1, v_box + 1));
    end if;

    v_due := case when p_grade = 'again' then current_date else current_date + v_days[v_box + 1] end;

    insert into public.content_reviews (user_id, page_slug, item_key, box, due_on, reviews, lapses, last_reviewed_at)
    values (v_user, p_page, p_item, v_box, v_due, v_reviews + 1, v_lapses, now())
    on conflict (user_id, page_slug, item_key) do update
        set box = excluded.box,
            due_on = excluded.due_on,
            reviews = public.content_reviews.reviews + 1,
            lapses = excluded.lapses,
            last_reviewed_at = now();

    return jsonb_build_object('box', v_box, 'due_on', v_due, 'reviews', v_reviews + 1);
end;
$$;
revoke all on function public.review_content(text, text, text) from public, anon;
grant execute on function public.review_content(text, text, text) to authenticated;

-- ============================================================
--  بخش ۳ — مطلب‌های سررسیده برای مرور
-- ============================================================
create or replace function public.content_review_due(p_limit integer default 20)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
    select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb)
      from (
        select r.page_slug,
               r.item_key,
               coalesce(p.title, r.page_slug) as page_title,
               coalesce(i.title, r.item_key) as title,
               coalesce(cr.due_on, r.read_at::date + 1) as due_on,
               coalesce(cr.box, 0) as box,
               r.read_at
          from public.reading_progress r
          left join public.content_reviews cr
                 on cr.user_id = r.user_id and cr.page_slug = r.page_slug and cr.item_key = r.item_key
          left join public.content_items i
                 on i.page_slug = r.page_slug and i.item_key = r.item_key
          left join public.content_pages p on p.slug = r.page_slug
         where r.user_id = auth.uid()
           and coalesce(cr.due_on, r.read_at::date + 1) <= current_date
         order by coalesce(cr.due_on, r.read_at::date + 1), r.read_at
         limit greatest(1, least(100, coalesce(p_limit, 20)))
      ) x;
$$;
revoke all on function public.content_review_due(integer) from public, anon;
grant execute on function public.content_review_due(integer) to authenticated;

-- ============================================================
--  بخش ۴ — بانک اشتباه‌ها
-- ============================================================
create or replace function public.mistake_questions(p_limit integer default 20)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
    select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb)
      from (
        select latest.question_id as id,
               latest.page_slug,
               latest.stem,
               latest.options,
               latest.difficulty,
               latest.wrong_at,
               coalesce(p.title, latest.page_slug) as page_title
          from (
            select distinct on (a.question_id)
                   a.question_id,
                   a.is_correct,
                   a.created_at as wrong_at,
                   q.page_slug,
                   q.stem,
                   q.options,
                   q.difficulty
              from public.quiz_attempts a
              join public.quiz_questions q on q.id = a.question_id and q.status = 'published'
             where a.user_id = auth.uid()
             order by a.question_id, a.created_at desc
          ) latest
          left join public.content_pages p on p.slug = latest.page_slug
         where latest.is_correct = false
         order by latest.wrong_at desc
         limit greatest(1, least(100, coalesce(p_limit, 20)))
      ) x;
$$;
revoke all on function public.mistake_questions(integer) from public, anon;
grant execute on function public.mistake_questions(integer) to authenticated;

-- ============================================================
--  بخش ۵ — تقویم مطالعه
-- ============================================================
create or replace function public.study_calendar(p_days integer default 120)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
    with span as (
        select generate_series(
            current_date - (greatest(7, least(365, coalesce(p_days, 120))) - 1),
            current_date,
            interval '1 day'
        )::date as day
    )
    select coalesce(
        jsonb_agg(
            jsonb_build_object(
                'day', s.day,
                'reads', (select count(*) from public.reading_progress r
                           where r.user_id = auth.uid() and r.read_at::date = s.day),
                'quiz', (select count(*) from public.quiz_attempts a
                          where a.user_id = auth.uid() and a.created_at::date = s.day),
                'cards', (select count(*) from public.flashcard_reviews f
                           where f.user_id = auth.uid() and f.last_reviewed_at::date = s.day)
            )
            order by s.day
        ),
        '[]'::jsonb
    )
    from span s;
$$;
revoke all on function public.study_calendar(integer) from public, anon;
grant execute on function public.study_calendar(integer) to authenticated;

-- ============================================================
--  بخش ۶ — نقاط ضعف به تفکیک بخش
-- ============================================================
create or replace function public.weak_pages()
returns jsonb
language sql
stable
security invoker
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
         where a.user_id = auth.uid()
         group by q.page_slug, p.title
      ) x;
$$;
revoke all on function public.weak_pages() from public, anon;
grant execute on function public.weak_pages() to authenticated;

-- ============================================================
--  بخش ۷ — آزمون ترکیبی و زمان‌دار
-- ============================================================
create or replace function public.random_quiz(p_limit integer default 10, p_pages text[] default null)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
    select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb)
      from (
        select q.id, q.page_slug, q.stem, q.options, q.difficulty
          from public.quiz_questions q
         where q.status = 'published'
           and (p_pages is null or q.page_slug = any (p_pages))
         order by random()
         limit greatest(1, least(50, coalesce(p_limit, 10)))
      ) x;
$$;
revoke all on function public.random_quiz(integer, text[]) from public, anon;
grant execute on function public.random_quiz(integer, text[]) to authenticated;

-- تصحیح یک‌جای آزمون: همهٔ پاسخ‌ها یک‌جا ثبت و برگردانده می‌شوند
create or replace function public.submit_exam(p_answers jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_user    uuid := auth.uid();
    v_item    jsonb;
    v_q       uuid;
    v_choice  integer;
    v_answer  smallint;
    v_expl    text;
    v_correct boolean;
    v_out     jsonb := '[]'::jsonb;
begin
    if v_user is null then
        raise exception 'برای شرکت در آزمون اول وارد حساب خود شو.' using errcode = '28000';
    end if;

    for v_item in select * from jsonb_array_elements(coalesce(p_answers, '[]'::jsonb)) loop
        begin
            v_q := (v_item ->> 'q')::uuid;
        exception when others then
            continue;
        end;
        v_choice := coalesce((v_item ->> 'c')::integer, -1);

        select a.answer_index, a.explanation
          into v_answer, v_expl
          from public.quiz_answers a
          join public.quiz_questions q on q.id = a.question_id
         where a.question_id = v_q and q.status = 'published';

        if v_answer is null then
            continue;
        end if;

        v_correct := (v_choice = v_answer);

        insert into public.quiz_attempts (user_id, question_id, chosen, is_correct)
        values (v_user, v_q, v_choice::smallint, v_correct);

        v_out := v_out || jsonb_build_array(
            jsonb_build_object(
                'id', v_q,
                'correct', v_correct,
                'answer_index', v_answer,
                'explanation', coalesce(v_expl, '')
            )
        );
    end loop;

    return v_out;
end;
$$;
revoke all on function public.submit_exam(jsonb) from public, anon;
grant execute on function public.submit_exam(jsonb) to authenticated;

-- ============================================================
--  پایان — برای آزمایش:
--    select public.study_calendar(7);
-- ============================================================