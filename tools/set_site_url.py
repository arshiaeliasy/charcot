# -*- coding: utf-8 -*-
"""
شارکوت | Charcot — تغییر آدرس پایهٔ سایت
-----------------------------------------
    python tools/set_site_url.py https://charcot.onrender.com
    python tools/set_site_url.py https://charcote.com --from https://arshiaeliasy.github.io/charcot

چه چیزی را عوض می‌کند؟
  • canonical و og:url و og:image و twitter:image در همهٔ صفحه‌ها
  • آدرس‌های داخل JSON-LD (url و image)
  • sitemap.xml و robots.txt
  • مقدار ثابت BASE در tools/verify_changes.py و ابزارهای مشابه

اجرای دوباره بی‌خطر است.
"""

import glob
import io
import os
import re
import sys

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

DEFAULT_FROM = "https://arshiaeliasy.github.io/charcot"
SKIP = {"admin.html", "panel.html"}


def read(path):
    return io.open(path, encoding="utf-8", newline="").read()


def write(path, text):
    with io.open(path, "w", encoding="utf-8", newline="") as fh:
        fh.write(text)


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return 1
    to = sys.argv[1].rstrip("/")
    frm = DEFAULT_FROM
    if "--from" in sys.argv:
        frm = sys.argv[sys.argv.index("--from") + 1].rstrip("/")
    if frm == to:
        print("آدرس فعلی و تازه یکی است؛ کاری لازم نیست.")
        return 0
    if not re.match(r"^https?://[^/]+$", to):
        print("آدرس باید بدون اسلش انتهایی و به شکل https://دامنه باشد.")
        return 1

    changed = []

    for path in sorted(glob.glob("*.html")):
        text = read(path)
        if frm not in text:
            continue
        write(path, text.replace(frm, to))
        changed.append(path)

    for extra in ("sitemap.xml", "robots.txt"):
        if os.path.exists(extra):
            text = read(extra)
            if frm in text:
                write(extra, text.replace(frm, to))
                changed.append(extra)

    for path in sorted(glob.glob("tools/*.py")) + sorted(glob.glob("js/*.js")) + ["README.md", "BACKEND.md", "DEPLOY.md"]:
        if not os.path.exists(path):
            continue
        text = read(path)
        if frm in text:
            write(path, text.replace(frm, to))
            changed.append(path)

    print("آدرس پایه از %s به %s تغییر کرد." % (frm, to))
    for path in changed:
        print("  -", path)
    print("\nحالا این‌ها را اجرا کن:")
    print("  python tools/check_site.py")
    print("  python tools/verify_changes.py")
    print("  node tools/search_test.mjs")
    return 0


if __name__ == "__main__":
    sys.exit(main())
