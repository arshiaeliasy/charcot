/* ============================================================
   شارکوت | Charcot — اعمال تغییرات پنل ادمین روی صفحه‌های سایت
   ------------------------------------------------------------
   دو حالت دارد:
     ۱) سرور شارکوت صفحه را سرو می‌کند → بستهٔ تغییرات (window.__CHARCOT__)
        در همان HTML تزریق شده و اینجا بلافاصله و بدون رفت‌وبرگشت
        شبکه اعمال می‌شود.
     ۲) سایت روی هاست استاتیک است ولی API در دسترس است → تغییرات
        از /api/content خوانده و بعد از اعمال، رابط کاربری
        (آکاردئون، فهرست کنار صفحه) با window.charcotRefreshUI
        دوباره ساخته می‌شود.
   اگر هیچ‌کدام در دسترس نباشد، سایت دقیقاً مثل قبل کار می‌کند.
   ============================================================ */
(function () {
    'use strict';

    var payload = window.__CHARCOT__ || null;
    var appliedFromApi = false;

    function currentPage() {
        var file = (window.location.pathname || '').split('/').pop();
        return file && file.indexOf('.html') !== -1 ? file : 'index.html';
    }

    function $(selector, scope) {
        return (scope || document).querySelector(selector);
    }

    function setText(selector, text) {
        if (text === undefined || text === null || text === '') return;
        var el = $(selector);
        if (el) el.textContent = text;
    }

    function setHtml(selector, html) {
        var el = $(selector);
        if (el && typeof html === 'string') el.innerHTML = html;
    }

    /* ---------- تنظیمات سایت ---------- */
    function applyAnnouncement(settings) {
        var data = settings && settings.announcement;
        var existing = document.getElementById('siteAnnounce');
        if (!data || !data.enabled || !data.text) {
            if (existing) existing.remove();
            return;
        }
        var bar = existing || document.createElement('div');
        bar.id = 'siteAnnounce';
        bar.className = 'site-announce' + (data.type === 'warn' ? ' warn' : data.type === 'success' ? ' success' : '');
        bar.setAttribute('role', 'status');
        bar.innerHTML = '';
        var text = document.createElement('span');
        text.textContent = data.text;
        bar.appendChild(text);
        if (data.link) {
            var a = document.createElement('a');
            a.href = data.link;
            a.textContent = data.link_label || 'بیشتر بدانید';
            bar.appendChild(a);
        }
        if (!existing) {
            var header = $('header.site-header') || document.body.firstChild;
            document.body.insertBefore(bar, header);
        }
    }

    function applyFooter(settings) {
        var footer = settings && settings.footer;
        if (!footer) return;
        if (footer.about) setText('[data-cms="footer.about"]', footer.about);
        if (footer.tagline) setText('[data-cms="footer.tagline"]', footer.tagline);
        if (footer.copyright) setText('[data-cms="footer.copyright"]', footer.copyright);
    }

    function applySiteMeta(settings) {
        var site = settings && settings.site;
        if (!site) return;
        if (site.title) document.title = site.title;
        if (site.description) {
            var meta = document.querySelector('meta[name="description"]');
            if (meta) meta.setAttribute('content', site.description);
        }
    }

    function applyHero(settings) {
        var hero = settings && settings.hero;
        if (!hero) return;
        setText('[data-cms="hero.badge"]', hero.badge);
        if (hero.title_html) setHtml('[data-cms="hero.title"]', hero.title_html);
        setText('[data-cms="hero.text"]', hero.text);
        setText('[data-cms="hero.cta_primary"]', hero.cta_primary);
        setText('[data-cms="hero.cta_secondary"]', hero.cta_secondary);

        var noteBox = $('[data-cms="hero.notes"]');
        if (noteBox && Array.isArray(hero.notes) && hero.notes.length) {
            noteBox.innerHTML = '';
            hero.notes.forEach(function (note) {
                var span = document.createElement('span');
                span.textContent = note;
                noteBox.appendChild(span);
            });
        }
    }

    function applyStats(settings) {
        var grid = $('[data-cms="stats"]');
        if (!grid || !settings || !Array.isArray(settings.stats)) return;
        grid.innerHTML = '';
        settings.stats.forEach(function (row) {
            var item = document.createElement('div');
            item.className = 'stat-item';
            var num = document.createElement('div');
            num.className = 'stat-num';
            num.textContent = row.value || '';
            var label = document.createElement('div');
            label.className = 'stat-label';
            label.textContent = row.label || '';
            item.appendChild(num);
            item.appendChild(label);
            grid.appendChild(item);
        });
    }

    function applyFaq(settings) {
        var box = $('[data-cms="faq"]');
        if (!box || !settings || !Array.isArray(settings.faq)) return;
        box.innerHTML = '';
        settings.faq.forEach(function (row, index) {
            var item = document.createElement('div');
            item.className = 'accordion-item';
            item.setAttribute('data-faq', String(index + 1));

            var button = document.createElement('button');
            button.className = 'accordion-header';
            button.type = 'button';
            button.setAttribute('aria-expanded', 'false');

            var title = document.createElement('span');
            title.textContent = row.q || '';
            var icon = document.createElement('span');
            icon.className = 'accordion-icon';
            icon.setAttribute('aria-hidden', 'true');
            icon.textContent = '▼';

            button.appendChild(title);
            button.appendChild(icon);

            var content = document.createElement('div');
            content.className = 'accordion-content';
            var p = document.createElement('p');
            p.textContent = row.a || '';
            content.appendChild(p);

            item.appendChild(button);
            item.appendChild(content);
            box.appendChild(item);
        });
    }

    function applySettings(settings) {
        if (!settings) return;
        applySiteMeta(settings);
        applyAnnouncement(settings);
        applyFooter(settings);
        applyHero(settings);
        applyStats(settings);
        applyFaq(settings);
    }

    /* ---------- محتوای بخش‌ها ---------- */
    function headingList(main) {
        return Array.prototype.slice.call(main.querySelectorAll('h2, h3, h4'));
    }

    function buildSectionBlocks(main) {
        var headings = headingList(main);
        var blocks = [];
        headings.forEach(function (heading, index) {
            var stop = headings[index + 1] || null;
            var nodes = [];
            var node = heading.nextSibling;
            while (node && node !== stop) {
                nodes.push(node);
                node = node.nextSibling;
            }
            blocks.push({
                heading: heading,
                level: parseInt(heading.tagName.slice(1), 10) || 3,
                ordinal: index,
                nodes: nodes,
                added: false,
            });
        });
        return { headings: headings, blocks: blocks };
    }

    function makeHeading(level, icon, title, key) {
        var heading = document.createElement('h' + (level || 3));
        heading.textContent = (icon ? icon + ' ' : '') + title;
        if (key) heading.id = key;
        return heading;
    }

    function makeBodyWrapper(html) {
        var wrapper = document.createElement('div');
        wrapper.className = 'cms-section-body';
        wrapper.innerHTML = html || '';
        return wrapper;
    }

    function rebuildSections(main, meta, bodies) {
        var built = buildSectionBlocks(main);
        if (!built.blocks.length) return false;

        var blocks = built.blocks;
        // ۱) پنهان‌ها
        meta.filter(function (item) {
            return item.status === 'hidden' && item.kind === 'section';
        }).forEach(function (item) {
            var block = blocks[item.ordinal];
            if (block) block.removed = true;
        });

        // ۲) ویرایش‌ها
        meta.filter(function (item) {
            return item.status === 'published' && item.kind === 'section' && Object.prototype.hasOwnProperty.call(bodies, item.item_key);
        }).forEach(function (item) {
            var block = blocks[item.ordinal];
            if (!block) return;
            block.heading.textContent = (item.icon ? item.icon + ' ' : '') + item.title;
            block.nodes = [makeBodyWrapper(bodies[item.item_key])];
        });

        // ۳) بخش‌های تازه (خارج از محدودهٔ سکشن‌های استاتیک، به انتهای صفحه اضافه می‌شوند)
        var added = meta
            .filter(function (item) {
                return item.status === 'published' && item.kind === 'section' && item.origin === 'admin';
            })
            .sort(function (a, b) {
                return (a.sort_order || 0) - (b.sort_order || 0);
            })
            .map(function (item) {
                return {
                    heading: makeHeading(item.level, item.icon, item.title, item.item_key),
                    nodes: [makeBodyWrapper(bodies[item.item_key] || '')],
                    added: true,
                    sort_order: item.sort_order || 0,
                };
            });

        var first = blocks[0].heading;
        var parent = first.parentNode;
        var marker = first;

        // حذف همهٔ گره‌ها از نخستین سرفصل تا انتهای main
        var removed = [];
        var node = first;
        while (node) {
            removed.push(node);
            node = node.nextSibling;
        }
        removed.forEach(function (n) {
            parent.removeChild(n);
        });

        var sequence = blocks.filter(function (block) {
            return !block.removed;
        }).concat(added);

        sequence.forEach(function (block) {
            parent.appendChild(block.heading);
            (block.nodes || []).forEach(function (n) {
                parent.appendChild(n);
            });
        });

        // اگر heading سکشن‌ها id داشته‌اند، لینک‌های لنگر سالم می‌مانند (گره‌ها همان‌ها هستند)
        void marker;
        return true;
    }

    function createAccordionItem(item, bodyHtml) {
        var wrapper = document.createElement('div');
        wrapper.className = 'accordion-item';
        wrapper.id = item.item_key;

        var button = document.createElement('button');
        button.className = 'accordion-header';
        button.type = 'button';
        button.setAttribute('aria-expanded', 'false');

        var title = document.createElement('span');
        title.textContent = (item.icon ? item.icon + ' ' : '') + item.title;
        var icon = document.createElement('span');
        icon.className = 'accordion-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.textContent = '▼';

        button.appendChild(title);
        button.appendChild(icon);

        var content = document.createElement('div');
        content.className = 'accordion-content';
        content.innerHTML = bodyHtml || '';

        wrapper.appendChild(button);
        wrapper.appendChild(content);
        return wrapper;
    }

    function applyAccordions(main, meta, bodies) {
        var changed = false;
        var accordionMeta = meta.filter(function (item) {
            return item.kind === 'accordion';
        });

        // پنهان‌کردن بخش‌هایی که ادمین برداشته است
        accordionMeta
            .filter(function (item) {
                return item.status === 'hidden';
            })
            .forEach(function (item) {
                var el = document.getElementById(item.item_key);
                if (el && el.classList.contains('accordion-item')) {
                    el.remove();
                    changed = true;
                }
            });

        // اعمال متن ویرایش‌شده و ساخت بخش‌های تازه
        accordionMeta
            .filter(function (item) {
                return item.status === 'published';
            })
            .forEach(function (item) {
                var el = document.getElementById(item.item_key);
                var hasBody = Object.prototype.hasOwnProperty.call(bodies, item.item_key);

                if (!el) {
                    if (item.origin === 'admin') {
                        main.appendChild(createAccordionItem(item, bodies[item.item_key] || ''));
                        changed = true;
                    }
                    return;
                }
                if (!el.classList.contains('accordion-item')) return;

                if (hasBody) {
                    var content = el.querySelector('.accordion-content');
                    if (content) {
                        content.innerHTML = bodies[item.item_key];
                        changed = true;
                    }
                }
                if (item.origin === 'admin' || item.edited) {
                    var headerSpan = el.querySelector('.accordion-header > span');
                    if (headerSpan) headerSpan.textContent = (item.icon ? item.icon + ' ' : '') + item.title;
                }
            });

        // ترتیب نهایی
        var order = accordionMeta
            .filter(function (item) {
                return item.status === 'published';
            })
            .sort(function (a, b) {
                return (a.sort_order || 0) - (b.sort_order || 0);
            });

        var reference = null;
        // بخش‌های تازه به انتهای main اضافه شده‌اند؛ ترتیب را از انتها می‌چینیم
        for (var i = order.length - 1; i >= 0; i -= 1) {
            var el2 = document.getElementById(order[i].item_key);
            if (!el2 || !el2.classList.contains('accordion-item')) continue;
            if (reference && reference.parentNode === el2.parentNode) {
                if (el2.nextSibling !== reference) {
                    el2.parentNode.insertBefore(el2, reference);
                    changed = true;
                }
            } else if (!reference) {
                // آخرین بخش باید انتهای لیست باشد (فقط اگر بعد از آن عنصر آکاردئونی نباشد)
            }
            reference = el2;
        }
        return changed;
    }

    function applyContent(content) {
        if (!content || !content.page) return;
        var page = content.page;
        if (page.status && page.status !== 'published') {
            showUnavailablePage();
            return;
        }
        var items = Array.isArray(content.items) ? content.items : [];
        var bodies = content.bodies || {};

        setText('.page-title', page.title);
        var desc = $('.page-desc');
        if (desc && page.description) desc.textContent = page.description;
        var crumbs = $('.crumbs strong');
        if (crumbs) crumbs.textContent = page.title.replace(/^[^\p{L}\p{N}]+/u, '');

        var main = $('main');
        if (!main) return;

        var hasSections = items.some(function (item) {
            return item.kind === 'section';
        });
        var hasAccordions = items.some(function (item) {
            return item.kind === 'accordion';
        });

        if (hasSections) rebuildSections(main, items, bodies);
        if (hasAccordions) applyAccordions(main, items, bodies);
    }

    /* ---------- صفحه‌ای که ادمین پنهان کرده ---------- */
    function showUnavailablePage() {
        var main = $('main');
        if (!main) return;
        main.innerHTML = '';
        var box = document.createElement('div');
        box.className = 'tip-box';
        box.setAttribute('role', 'status');
        var title = document.createElement('h4');
        title.textContent = 'این بخش موقتاً در دسترس نیست';
        var text = document.createElement('p');
        text.textContent = 'این صفحه توسط مدیر سایت پنهان شده است. لطفاً بعداً سر بزن یا از صفحهٔ اصلی ادامه بده.';
        box.appendChild(title);
        box.appendChild(text);
        main.appendChild(box);
        document.title = 'این بخش در دسترس نیست | شارکوت';
    }

    /* ---------- نشان‌کردن بخش‌ها برای اعضا ---------- */
    function paintBookmarks(bookmarks) {
        var saved = {};
        (bookmarks || []).forEach(function (row) {
            saved[row.page_slug + '#' + row.item_key] = true;
        });
        var page = currentPage();
        document.querySelectorAll('.bm-btn').forEach(function (btn) {
            var key = btn.getAttribute('data-key');
            var isSaved = !!saved[page + '#' + key];
            btn.setAttribute('aria-pressed', isSaved ? 'true' : 'false');
            btn.title = isSaved ? 'حذف از نشان‌شده‌ها' : 'ذخیره در نشان‌شده‌ها';
            btn.textContent = isSaved ? '★' : '☆';
        });
    }

    function addBookmarkButtons(user) {
        var main = $('main');
        if (!main) return;
        var page = currentPage();
        main.querySelectorAll('.accordion-item[id]').forEach(function (item) {
            var header = item.querySelector('.accordion-header');
            if (!header || header.querySelector('.bm-btn')) return;
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'bm-btn';
            btn.setAttribute('aria-pressed', 'false');
            btn.setAttribute('aria-label', 'ذخیرهٔ این بخش در نشان‌شده‌ها');
            btn.title = 'ذخیره در نشان‌شده‌ها';
            btn.textContent = '☆';
            btn.setAttribute('data-page', page);
            btn.setAttribute('data-key', item.id);
            btn.addEventListener('click', function (event) {
                event.preventDefault();
                event.stopPropagation();
                var api = window.CharcotAPI;
                if (!api) return;
                if (!api.user) {
                    if (typeof window.showToast === 'function') {
                        window.showToast('برای ذخیرهٔ بخش‌ها اول وارد حساب خود شو.', 'info');
                    }
                    window.location.href = 'index.html#auth';
                    return;
                }
                var isSaved = btn.getAttribute('aria-pressed') === 'true';
                var titleEl = header.querySelector('span');
                var title = titleEl ? titleEl.textContent.trim() : item.id;
                btn.disabled = true;
                var action = isSaved
                    ? api.member.removeBookmark(page, item.id)
                    : api.member.addBookmark({ page_slug: page, item_key: item.id, title: title });
                action
                    .then(function () {
                        btn.setAttribute('aria-pressed', isSaved ? 'false' : 'true');
                        btn.textContent = isSaved ? '☆' : '★';
                        btn.title = isSaved ? 'ذخیره در نشان‌شده‌ها' : 'حذف از نشان‌شده‌ها';
                        if (typeof window.showToast === 'function') {
                            window.showToast(isSaved ? 'از نشان‌شده‌ها حذف شد.' : 'به نشان‌شده‌ها اضافه شد.', 'success');
                        }
                    })
                    .catch(function (err) {
                        if (typeof window.showToast === 'function') {
                            window.showToast(window.CharcotAPI.errorMessage(err), 'error');
                        }
                    })
                    .then(function () {
                        btn.disabled = false;
                    });
            });
            header.appendChild(btn);
        });
    }

    function bindMemberUi() {
        var api = window.CharcotAPI;
        if (!api || typeof api.onUserChange !== 'function') return;
        var lastUserId = null;
        api.onUserChange(function (user) {
            if (!user) {
                if (lastUserId !== null) {
                    document.querySelectorAll('.bm-btn').forEach(function (btn) {
                        btn.remove();
                    });
                    lastUserId = null;
                }
                return;
            }
            if (lastUserId === user.id) return;
            lastUserId = user.id;
            addBookmarkButtons(user);
            api.member
                .profile()
                .then(function (data) {
                    paintBookmarks(data && data.bookmarks);
                })
                .catch(function () {
                    /* نادیده: نشان‌ها اجباری نیستند */
                });
        });
    }

    /* ---------- اجرا ---------- */
    function afterApply(fromServer) {
        if (!fromServer && typeof window.charcotRefreshUI === 'function') {
            window.charcotRefreshUI();
        }
        bindMemberUi();
    }

    function loadFromApi() {
        var api = window.CharcotAPI;
        if (!api || !api.site) return Promise.resolve(false);
        var page = currentPage();
        var contentPromise =
            page === 'index.html' || page === 'panel.html' || page === 'admin.html'
                ? Promise.resolve(null)
                : api.site.content(page).catch(function () {
                      return null;
                  });
        return Promise.all([contentPromise, api.site.settings().catch(function () {
            return null;
        })]).then(function (results) {
            var content = results[0];
            var settings = results[1] && results[1].settings ? results[1].settings : null;
            applySettings(settings);
            if (content) applyContent(content);
            appliedFromApi = true;
            return true;
        });
    }

    function start() {
        if (payload) {
            applySettings(payload.settings);
            if (payload.page) {
                applyContent({ page: payload.page, items: payload.items, bodies: payload.bodies });
            }
            afterApply(true);
            return;
        }
        loadFromApi().then(function (ok) {
            if (ok) afterApply(false);
            else bindMemberUi();
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start);
    } else {
        start();
    }
})();
