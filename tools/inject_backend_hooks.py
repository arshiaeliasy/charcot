# -*- coding: utf-8 -*-
"""
شارکوت | Charcot — افزودن «قلاب‌های» محتوای پویا به صفحه‌های سایت
------------------------------------------------------------------
    python tools/inject_backend_hooks.py

این اسکریپت یک‌بار (و هر زمان صفحهٔ تازه‌ای اضافه شد) اجرا می‌شود و:

  ۱) اسکریپت‌های بک‌اند را قبل از js/main.js به همهٔ صفحه‌ها اضافه می‌کند:
        <script src="js/charcot-api.js"></script>
        <script src="js/site-content.js"></script>
  ۲) به بخش‌های ثابت (هدر هیرو، آمار، پرسش‌های متداول، فوتر) ویژگی
     data-cms می‌دهد تا پنل ادمین بتواند متنشان را تغییر دهد.

اجرای دوبارهٔ اسکریپت بی‌خطر است (کاری که انجام شده، تکرار نمی‌شود).
"""

import io
import os
import re
import sys

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

SKIP_PAGES = {"admin.html", "panel.html", "404.html", "whats-new.html", "print-cases.html"}
MAIN_SCRIPT = '<script src="js/main.js"></script>'
API_SCRIPT = '<script src="js/charcot-api.js"></script>'
CONTENT_SCRIPT = '<script src="js/site-content.js"></script>'
CONFIG_SCRIPT = '<script src="js/config.js"></script>'
LITE_SCRIPT = '<script src="js/supabase-lite.js"></script>'
STUDY_SCRIPT = '<script src="js/study-ui.js"></script>'
STUDY_CSS = '<link rel="stylesheet" href="css/study.css">'
STYLE_LINK = '<link rel="stylesheet" href="css/style.css">'


def read(path):
    return io.open(path, encoding="utf-8", newline="").read()


def write(path, text):
    with io.open(path, "w", encoding="utf-8", newline="") as fh:
        fh.write(text)


def ensure_scripts(text, nl):
    """افزودن (و مرتب‌کردن) اسکریپت‌های داده قبل از js/main.js

    ترتیب مهم است: config → supabase-lite → charcot-api → site-content
    پس هر بار همهٔ نسخه‌های قبلی حذف و یک بلوک مرتب دوباره ساخته می‌شود.
    """
    if MAIN_SCRIPT not in text:
        return text, False
    block = nl.join(
        "    " + s for s in (CONFIG_SCRIPT, LITE_SCRIPT, API_SCRIPT, CONTENT_SCRIPT)
    ) + nl
    cleaned = text
    for script in (CONFIG_SCRIPT, LITE_SCRIPT, API_SCRIPT, CONTENT_SCRIPT):
        cleaned = re.sub(r"[ \t]*" + re.escape(script) + r"\r?\n?", "", cleaned)
    new_text = cleaned.replace(MAIN_SCRIPT, block + MAIN_SCRIPT, 1)
    return new_text, new_text != text


def ensure_study(text, nl):
    """افزودن استایل و اسکریپت «بستهٔ یادگیری» (نسخهٔ ۲)

    - css/study.css بعد از css/style.css
    - js/study-ui.js بعد از js/main.js (چون main.js تابع
      window.charcotRefreshUI را می‌سازد و study-ui آن را می‌پوشاند)
    """
    changed = False
    if STUDY_CSS not in text and STYLE_LINK in text:
        text = text.replace(STYLE_LINK, STYLE_LINK + nl + "    " + STUDY_CSS, 1)
        changed = True
    if STUDY_SCRIPT not in text and MAIN_SCRIPT in text:
        text = text.replace(MAIN_SCRIPT, MAIN_SCRIPT + nl + "    " + STUDY_SCRIPT, 1)
        changed = True
    return text, changed


def hook_footer(text, nl):
    """data-cms روی متن‌های فوتر"""
    changed = False
    fm = re.search(r"(?s)<footer>(.*?)</footer>", text)
    if fm:
        footer = fm.group(1)
        new_footer = footer
        if 'data-cms="footer.about"' not in new_footer:
            new_footer = re.sub(
                r'(<div class="footer-brand">.*?</div>\s*)(<p>)',
                r'\1<p data-cms="footer.about">',
                new_footer,
                count=1,
                flags=re.S,
            )
        if 'data-cms="footer.tagline"' not in new_footer:
            new_footer = new_footer.replace(
                '<span class="fb-tag">', '<span class="fb-tag" data-cms="footer.tagline">', 1
            )
        if 'data-cms="footer.copyright"' not in new_footer:
            new_footer = re.sub(
                r"<span>(&copy;)", r'<span data-cms="footer.copyright">\1', new_footer, count=1
            )
        if new_footer != footer:
            text = text[: fm.start(1)] + new_footer + text[fm.end(1) :]
            changed = True
    return text, changed


def hook_index(text, nl):
    """قلاب‌های صفحهٔ اصلی: هیرو، آمار و پرسش‌های متداول"""
    changed = False

    pairs = [
        ('<span class="hero-badge">', '<span class="hero-badge" data-cms="hero.badge">'),
        ('<h1 class="hero-title">', '<h1 class="hero-title" data-cms="hero.title">'),
        ('<div class="hero-note">', '<div class="hero-note" data-cms="hero.notes">'),
        ('<div class="stats-grid reveal">', '<div class="stats-grid reveal" data-cms="stats">'),
    ]
    for old, new in pairs:
        if new in text:
            continue
        if old in text:
            text = text.replace(old, new, 1)
            changed = True

    if 'data-cms="hero.text"' not in text:
        new_text, count = re.subn(r"(</h1>\s*)<p>", r'\1<p data-cms="hero.text">', text, count=1)
        if count:
            text = new_text
            changed = True

    if 'data-cms="hero.cta_primary"' not in text:
        new_text, count = re.subn(
            r'<a class="btn btn-primary" href="#auth">',
            '<a class="btn btn-primary" href="#auth" data-cms="hero.cta_primary">',
            text,
            count=1,
        )
        if count:
            text = new_text
            changed = True

    if 'data-cms="hero.cta_secondary"' not in text:
        new_text, count = re.subn(
            r'<a class="btn btn-ghost" href="#sections">',
            '<a class="btn btn-ghost" href="#sections" data-cms="hero.cta_secondary">',
            text,
            count=1,
        )
        if count:
            text = new_text
            changed = True

    # پرسش‌های متداول: پیچیدن آکاردئون‌ها در یک ظرف با قلاب data-cms="faq"
    if 'data-cms="faq"' not in text:
        m = re.search(
            r'(<h3 class="features-title">\s*سوالات متداول\s*</h3>)(.*?)(\s*</section>)',
            text,
            re.S,
        )
        if m and "accordion-item" in m.group(2):
            body = m.group(2).strip("\n")
            wrapped = (
                m.group(1)
                + nl
                + '            <div data-cms="faq">'
                + nl
                + "                "
                + body.strip()
                + nl
                + "            </div>"
            )
            text = text[: m.start(1)] + wrapped + text[m.end(2) :]
            changed = True

    return text, changed


def main():
    pages = sorted(p for p in os.listdir(".") if p.endswith(".html") and p not in SKIP_PAGES)
    total = 0
    for page in pages:
        text = read(page)
        nl = "\r\n" if "\r\n" in text else "\n"
        before = text
        text, _ = ensure_scripts(text, nl)
        text, _ = ensure_study(text, nl)
        text, _ = hook_footer(text, nl)
        if page == "index.html":
            text, _ = hook_index(text, nl)
        if text != before:
            write(page, text)
            total += 1
            print("به‌روزرسانی شد: %s" % page)
        else:
            print("بدون تغییر:     %s" % page)
    print("\n%d صفحه تغییر کرد." % total)
    return 0


if __name__ == "__main__":
    sys.exit(main())
