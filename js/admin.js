/* ============================================================
   شارکوت | Charcot — منطق پنل مدیریت
   ------------------------------------------------------------
   همهٔ درخواست‌ها از طریق window.CharcotAPI و با کوکی نشست انجام
   می‌شود. سرور در هر درخواست بررسی می‌کند که نقش کاربر «admin»
   باشد؛ پس حتی با دست‌کاری این فایل، عضو عادی به داده‌ای دسترسی
   پیدا نمی‌کند.
   ============================================================ */
(function () {
    'use strict';

    var api = window.CharcotAPI;
    var state = {
        pages: [],
        page: null,
        items: [],
        kind: 'accordion',
        users: { page: 1, limit: 20, q: '', status: '', total: 0 },
        settings: null,
    };

    /* ---------- ابزارهای کوچک ---------- */
    function $(id) {
        return document.getElementById(id);
    }

    function esc(text) {
        return String(text === undefined || text === null ? '' : text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function toast(message, type) {
        if (typeof window.showToast === 'function') window.showToast(message, type || 'info');
    }

    function notify(id, message, kind) {
        var box = $(id);
        if (!box) return;
        if (!message) {
            box.hidden = true;
            return;
        }
        box.textContent = message;
        box.className = 'alert alert-' + (kind || 'info');
        box.hidden = false;
    }

    function busy(btn, isBusy, label) {
        if (!btn) return;
        if (isBusy) {
            if (!btn.dataset.label) btn.dataset.label = btn.textContent;
            btn.textContent = label || 'در حال انجام...';
            btn.disabled = true;
        } else {
            btn.textContent = btn.dataset.label || btn.textContent;
            btn.disabled = false;
        }
    }

    function fail(err, boxId) {
        var message = api ? api.errorMessage(err) : 'خطای نامشخص';
        if (boxId) notify(boxId, message, 'error');
        toast(message, 'error');
    }

    function faDate(iso) {
        if (!iso) return '—';
        var date = new Date(iso);
        if (isNaN(date.getTime())) return '—';
        try {
            return new Intl.DateTimeFormat('fa-IR', {
                dateStyle: 'short',
                timeStyle: 'short',
                calendar: 'persian',
            }).format(date);
        } catch (e) {
            return date.toISOString().slice(0, 16).replace('T', ' ');
        }
    }

    function confirmDialog(text, title) {
        return new Promise(function (resolve) {
            $('confirmTitle').textContent = title || 'تأیید عملیات';
            $('confirmText').textContent = text;
            var modal = $('confirmModal');
            modal.hidden = false;
            function cleanup(result) {
                modal.hidden = true;
                $('confirmOk').removeEventListener('click', onOk);
                $('confirmCancel').removeEventListener('click', onCancel);
                resolve(result);
            }
            function onOk() {
                cleanup(true);
            }
            function onCancel() {
                cleanup(false);
            }
            $('confirmOk').addEventListener('click', onOk);
            $('confirmCancel').addEventListener('click', onCancel);
        });
    }

    /* ---------- سازگاری با حالت Supabase ----------
       بعضی کارها (رمز موقت، صف بازیابی رمز، پشتیبان گیت‌هاب، بازسازی
       ایندکس) فقط در حالت بک‌اند Node معنا دارند؛ در حالت Supabase
       دکمه‌ها/کارت‌های مربوطه پنهان می‌شوند و کارهای جایگزین نشان داده می‌شود. */
    function caps() {
        return (api && api.capabilities) || {};
    }

    function passwordActionButton() {
        var c = caps();
        if (c.passwordResetEmail) {
            return '<button class="btn btn-sm btn-ghost" type="button" data-uaction="resetemail">ایمیل بازیابی</button> ';
        }
        if (c.tempPassword) {
            return '<button class="btn btn-sm btn-ghost" type="button" data-uaction="temp">رمز موقت</button> ';
        }
        return '';
    }

    function applyCapabilities() {
        var c = caps();
        if (!c.sync) {
            var syncCard = $('ovSyncCard');
            if (syncCard) syncCard.hidden = true;
        }
        if (!c.reindex) {
            var reindexBtn = $('ovReindexBtn');
            if (reindexBtn) reindexBtn.hidden = true;
        }
        if (!c.resetQueue) {
            var resetCard = $('resetQueueCard');
            if (resetCard) resetCard.hidden = true;
        }
        var importBtn = $('importBtn');
        if (importBtn) importBtn.hidden = !c.import;
    }

    function onImport(btn) {
        if (!caps().import) return;
        busy(btn, true, 'در حال وارد کردن...');
        api.admin
            .importContent(function (progress) {
                btn.textContent = 'وارد کردن ' + progress.done + ' از ' + progress.total + '...';
            })
            .then(function (data) {
                notify('contentNotice', (data && data.message) || 'محتوا وارد شد.', 'success');
                toast('محتوای اولیه وارد شد.', 'success');
                return loadPages();
            })
            .catch(function (err) {
                notify('contentNotice', api.errorMessage(err), 'error');
            })
            .then(function () {
                busy(btn, false);
            });
    }

    /* ---------- ورود / خروج ---------- */
    function showLogin() {
        $('adminLogin').hidden = false;
        $('adminDash').hidden = true;
    }

    function showDash(user) {
        $('adminLogin').hidden = true;
        $('adminDash').hidden = false;
        $('adminName').textContent = user.fullname || user.username;
        var avatar = $('adminAvatar');
        if (avatar) avatar.textContent = (user.fullname || user.username || 'م').trim().charAt(0);
        loadOverview();
        loadPages();
        loadResetRequests();
        loadAudit();
        loadSettings();
    }

    function onLogin(event) {
        event.preventDefault();
        if (!api) return;
        var btn = $('adminLoginBtn');
        var identifier = $('adminIdentifier').value.trim();
        var password = $('adminPassword').value;
        if (!identifier || !password) {
            notify('adminLoginNotice', 'نام کاربری و رمز عبور را وارد کن.', 'error');
            return;
        }
        busy(btn, true, 'در حال بررسی...');
        notify('adminLoginNotice', '');
        api.auth
            .login(identifier, password, { adminOnly: true })
            .then(function (user) {
                if (!user || user.role !== 'admin') {
                    notify('adminLoginNotice', 'این حساب دسترسی مدیریت ندارد.', 'error');
                    return;
                }
                $('adminPassword').value = '';
                notify('adminLoginNotice', '');
                showDash(user);
                toast('به پنل مدیریت خوش آمدی.', 'success');
            })
            .catch(function (err) {
                notify('adminLoginNotice', api.errorMessage(err), 'error');
            })
            .then(function () {
                busy(btn, false);
            });
    }

    function onLogout() {
        if (!api) return;
        api.auth.logout().then(function () {
            showLogin();
            toast('از پنل مدیریت خارج شدی.', 'info');
        });
    }

    /* ---------- تب‌ها ---------- */
    function selectTab(name) {
        document.querySelectorAll('.dash-tab').forEach(function (tab) {
            var active = tab.getAttribute('data-tab') === name;
            tab.classList.toggle('active', active);
            tab.setAttribute('aria-selected', String(active));
        });
        document.querySelectorAll('.dash-panel').forEach(function (panel) {
            panel.classList.toggle('hidden', panel.getAttribute('data-panel') !== name);
        });
        if (window.history && window.history.replaceState) {
            window.history.replaceState(null, '', '#' + name);
        }
        if (name === 'study') loadStudy();
        if (name === 'views') loadViews();
    }

    /* ---------- نمای کلی ---------- */
    function statBox(value, label) {
        return (
            '<div class="stat-box"><span class="stat-value">' +
            esc(value) +
            '</span><span class="stat-label">' +
            esc(label) +
            '</span></div>'
        );
    }

    function loadOverview() {
        return api.admin
            .overview()
            .then(function (data) {
                var c = data.counts;
                $('ovCounts').innerHTML = [
                    statBox(c.users, 'عضو سایت'),
                    statBox(c.activeUsers, 'عضو فعال'),
                    statBox(c.disabledUsers, 'عضو غیرفعال'),
                    statBox(c.items, 'مطلب آموزشی'),
                    statBox(c.hiddenItems, 'مطلب پنهان'),
                    statBox(c.customItems, 'مطلب افزوده‌شده'),
                    statBox(c.bookmarks, 'نشان‌شده'),
                    statBox(c.resetRequests, 'درخواست بازیابی'),
                ].join('');

                $('ovRecentUsers').innerHTML = (data.recentUsers || [])
                    .map(function (user) {
                        return (
                            '<tr' +
                            (user.status === 'disabled' ? ' class="row-disabled"' : '') +
                            '><td>' +
                            esc(user.fullname) +
                            '</td><td>' +
                            esc(user.username) +
                            '</td><td>' +
                            (user.status === 'active'
                                ? '<span class="badge badge-active">فعال</span>'
                                : '<span class="badge badge-disabled">غیرفعال</span>') +
                            '</td><td>' +
                            esc(faDate(user.created_at)) +
                            '</td></tr>'
                        );
                    })
                    .join('') || '<tr><td colspan="4" class="muted">هنوز عضوی ثبت‌نام نکرده است.</td></tr>';

                $('ovAudit').innerHTML = (data.recentAudit || [])
                    .map(function (row) {
                        return (
                            '<tr><td>' +
                            esc(faDate(row.created_at)) +
                            '</td><td>' +
                            esc(row.action) +
                            '</td><td>' +
                            esc(row.detail || row.target || '') +
                            '</td></tr>'
                        );
                    })
                    .join('') || '<tr><td colspan="3" class="muted">رویدادی ثبت نشده است.</td></tr>';

                $('ovHash').textContent = data.content_hash || '—';
                $('ovSeeded').textContent = faDate(data.seeded_at);
                $('ovIndexAt').textContent = faDate(data.search_index_at);

                var sync = data.sync || { enabled: false };
                $('ovSyncState').textContent = sync.enabled
                    ? sync.pending
                        ? 'فعال — ذخیرهٔ در انتظار'
                        : 'فعال'
                    : 'غیرفعال' + (sync.reason ? ' (' + sync.reason + ')' : '');
                $('ovSyncPush').textContent = sync.last_push_at ? faDate(sync.last_push_at) : 'هنوز ذخیره نشده';
                $('ovSyncPull').textContent = sync.last_pull_at ? faDate(sync.last_pull_at) : '—';
                $('ovSyncCount').textContent = String(sync.pushes || 0);
                if (sync.last_error) {
                    notify('ovSyncNotice', 'آخرین خطای همگام‌سازی: ' + sync.last_error, 'error');
                } else if (sync.enabled) {
                    notify('ovSyncNotice', 'همگام‌سازی فعال است؛ داده‌ها در مخزن گیت‌هاب پشتیبان می‌شوند.', 'success');
                } else {
                    notify('ovSyncNotice', '');
                }
            })
            .catch(function (err) {
                fail(err, 'ovNotice');
            });
    }

    function onSyncNow(btn) {
        busy(btn, true, 'در حال ذخیره...');
        api.admin
            .sync()
            .then(function (data) {
                notify('ovSyncNotice', (data && data.message) || 'پشتیبان ذخیره شد.', 'success');
                toast('پشتیبان در گیت‌هاب ذخیره شد.', 'success');
                loadOverview();
            })
            .catch(function (err) {
                notify('ovSyncNotice', api.errorMessage(err), 'error');
            })
            .then(function () {
                busy(btn, false);
            });
    }

    function onReindex(btn) {
        busy(btn, true, 'در حال بازسازی...');
        api.admin
            .reindex()
            .then(function (data) {
                toast(data.message || 'ایندکس بازسازی شد.', 'success');
                notify('ovNotice', data.message || 'ایندکس بازسازی شد.', 'success');
                loadOverview();
            })
            .catch(function (err) {
                fail(err, 'ovNotice');
            })
            .then(function () {
                busy(btn, false);
            });
    }

    function onExport() {
        api.admin
            .overview()
            .catch(function () {
                return null;
            })
            .then(function () {
                return api.request('GET', '/api/admin/export');
            })
            .then(function (data) {
                var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
                var url = URL.createObjectURL(blob);
                var a = document.createElement('a');
                a.href = url;
                a.download = 'charcot-backup-' + new Date().toISOString().slice(0, 10) + '.json';
                document.body.appendChild(a);
                a.click();
                a.remove();
                URL.revokeObjectURL(url);
                toast('فایل پشتیبان ساخته شد.', 'success');
            })
            .catch(function (err) {
                fail(err, 'ovNotice');
            });
    }

    /* ---------- محتوا ---------- */
    function loadPages() {
        return api.admin
            .pages()
            .then(function (data) {
                state.pages = data.pages || [];
                var select = $('pageSelect');
                select.innerHTML = state.pages
                    .map(function (page) {
                        return (
                            '<option value="' +
                            esc(page.slug) +
                            '">' +
                            esc(page.title) +
                            ' — ' +
                            page.item_count +
                            ' مطلب' +
                            (page.hidden_count ? ' (' + page.hidden_count + ' پنهان)' : '') +
                            '</option>'
                        );
                    })
                    .join('');
                var current = (window.location.hash || '').replace('#content/', '');
                var slug = state.page && state.page.slug;
                if (!slug || !state.pages.some(function (p) { return p.slug === slug; })) {
                    slug = state.pages[0] ? state.pages[0].slug : null;
                }
                if (slug) {
                    select.value = slug;
                    loadPage(slug);
                }
                void current;
            })
            .catch(function (err) {
                fail(err, 'contentNotice');
            });
    }

    function loadPage(slug) {
        if (!slug) return Promise.resolve();
        notify('contentNotice', '');
        return api.admin
            .items(slug)
            .then(function (data) {
                state.items = data.items || [];
                var page = state.pages.filter(function (p) {
                    return p.slug === slug;
                })[0];
                state.page = page || { slug: slug, title: slug, description: '', status: 'published' };
                state.kind = page && page.accordion_count > 0 ? 'accordion' : 'section';

                $('pageTitleInput').value = state.page.title || '';
                $('pageDescInput').value = state.page.description || '';
                $('pageStatusSelect').value = state.page.status || 'published';
                $('pageViewLink').href = state.page.slug;
                $('pageMetaInfo').textContent =
                    (page ? page.item_count : state.items.length) +
                    ' مطلب • نوع صفحه: ' +
                    (state.kind === 'accordion' ? 'آکاردئونی' : 'سرفصل‌محور');
                renderItems();
            })
            .catch(function (err) {
                fail(err, 'contentNotice');
            });
    }

    function itemRow(item, index, total) {
        var badges = [];
        badges.push(
            item.origin === 'admin'
                ? '<span class="badge badge-custom">جدید</span>'
                : '<span class="badge badge-static">اصلی</span>'
        );
        if (item.status === 'hidden') badges.push('<span class="badge badge-hidden">پنهان</span>');
        if (item.edited) badges.push('<span class="badge">ویرایش‌شده</span>');

        var preview = String(item.body_html || '')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 110);

        return (
            '<div class="item-row' +
            (item.status === 'hidden' ? ' is-hidden' : '') +
            '" data-id="' +
            item.id +
            '">' +
            '<div class="ir-title">' +
            esc((item.icon ? item.icon + ' ' : '') + item.title) +
            '</div>' +
            '<div class="ir-meta">' +
            badges.join(' ') +
            ' <span class="muted">#' +
            esc(item.item_key) +
            ' • ' +
            esc(preview) +
            (preview.length >= 110 ? '…' : '') +
            '</span></div>' +
            '<div class="ir-actions">' +
            '<button class="btn btn-sm btn-ghost move-btn" type="button" data-action="up" ' +
            (index === 0 ? 'disabled' : '') +
            ' aria-label="انتقال به بالا">▲</button>' +
            '<button class="btn btn-sm btn-ghost move-btn" type="button" data-action="down" ' +
            (index === total - 1 ? 'disabled' : '') +
            ' aria-label="انتقال به پایین">▼</button>' +
            '<button class="btn btn-sm btn-primary" type="button" data-action="edit">ویرایش</button>' +
            (item.status === 'hidden'
                ? '<button class="btn btn-sm btn-ghost" type="button" data-action="restore">نمایش</button>'
                : '<button class="btn btn-sm btn-ghost" type="button" data-action="hide">پنهان‌کردن</button>') +
            '<button class="btn btn-sm btn-danger" type="button" data-action="delete">حذف</button>' +
            '</div></div>'
        );
    }

    function renderItems() {
        var list = $('itemList');
        var items = state.items;
        list.innerHTML = items
            .map(function (item, index) {
                return itemRow(item, index, items.length);
            })
            .join('');
        $('itemEmpty').hidden = items.length > 0;
    }

    function onItemAction(event) {
        var button = event.target.closest ? event.target.closest('button[data-action]') : null;
        if (!button) return;
        var row = button.closest('.item-row');
        if (!row) return;
        var id = Number(row.getAttribute('data-id'));
        var item = state.items.filter(function (entry) {
            return entry.id === id;
        })[0];
        if (!item) return;
        var action = button.getAttribute('data-action');

        if (action === 'edit') return openItemModal(item);
        if (action === 'up' || action === 'down') return moveItem(id, action, button);
        if (action === 'hide' || action === 'restore') {
            var call = action === 'hide' ? api.admin.deleteItem(id) : api.admin.restoreItem(id);
            return call
                .then(function () {
                    toast(action === 'hide' ? 'مطلب پنهان شد.' : 'مطلب نمایش داده می‌شود.', 'success');
                    return loadPage(state.page.slug);
                })
                .catch(function (err) {
                    fail(err, 'contentNotice');
                });
        }
        if (action === 'delete') {
            var isStatic = item.origin !== 'admin';
            return confirmDialog(
                isStatic
                    ? 'این مطلب بخشی از محتوای اصلی صفحه است. با حذف، فقط پنهان می‌شود و بعداً می‌توانی برگردانی. ادامه می‌دهی؟'
                    : 'این مطلب برای همیشه حذف می‌شود. مطمئنی؟',
                'حذف مطلب'
            ).then(function (ok) {
                if (!ok) return;
                return api.admin
                    .deleteItem(id)
                    .then(function (data) {
                        toast(
                            data.mode === 'hidden' ? 'مطلب پنهان شد (قابل بازگردانی).' : 'مطلب حذف شد.',
                            'success'
                        );
                        return loadPage(state.page.slug);
                    })
                    .catch(function (err) {
                        fail(err, 'contentNotice');
                    });
            });
        }
    }

    function moveItem(id, direction, button) {
        busy(button, true, '...');
        api.admin
            .moveItem(id, direction)
            .then(function (data) {
                if (data && data.items) {
                    state.items = data.items;
                    renderItems();
                } else {
                    return loadPage(state.page.slug);
                }
            })
            .catch(function (err) {
                fail(err, 'contentNotice');
            })
            .then(function () {
                busy(button, false);
            });
    }

    /* ---------- مودال مطلب ---------- */
    function openItemModal(item) {
        var isNew = !item;
        $('itemModalTitle').textContent = isNew ? 'افزودن مطلب تازه' : 'ویرایش مطلب';
        $('itemId').value = item ? item.id : '';
        $('itemTitle').value = item ? item.title : '';
        $('itemIcon').value = item ? item.icon || '' : '';
        $('itemSubtitle').value = item ? item.subtitle || '' : '';
        $('itemStatus').value = item ? item.status : 'published';
        $('itemLevel').value = item && item.level ? String(item.level) : '3';
        $('itemBody').value = item ? item.body_html || '' : '';
        $('itemPreview').hidden = true;
        $('itemForm').querySelectorAll('[aria-invalid]').forEach(function (el) {
            el.removeAttribute('aria-invalid');
        });
        notify('itemNotice', '');
        $('itemModalHint').textContent = isNew
            ? 'مطلب تازه به انتهای همین بخش اضافه می‌شود؛ بعد از ذخیره می‌توانی با ▲ ▼ جایش را عوض کنی.'
            : 'شناسهٔ این مطلب: ' + item.item_key + ' — تغییر متن بلافاصله در سایت دیده می‌شود.';
        $('itemLevelField').hidden = state.kind === 'accordion';
        $('itemModal').hidden = false;
        $('itemTitle').focus();
    }

    function closeItemModal() {
        $('itemModal').hidden = true;
    }

    function insertSnippet(command) {
        var area = $('itemBody');
        var snippets = {
            p: '\n<p>متن پاراگراف</p>',
            h4: '\n<h4>تیتر فرعی</h4>',
            strong: '<strong>متن پررنگ</strong>',
            em: '<em>متن مورب</em>',
            ul: '\n<ul>\n    <li>مورد اول</li>\n    <li>مورد دوم</li>\n</ul>',
            li: '\n<li>مورد فهرست</li>',
            tip: '\n<div class="tip-box"><strong>نکته:</strong> متن نکته</div>',
            info: '\n<div class="info-box"><h4>سرفصل</h4><ul><li>مورد اول</li></ul></div>',
            chips: '\n<div class="chip-row"><span class="chip">مفهوم کلیدی</span><span class="chip">واژهٔ مهم</span></div>',
            link: '<a href="basic-sciences.html" class="link-accent">متن لینک</a>',
        };
        var snippet = snippets[command];
        if (!snippet) return;
        var start = area.selectionStart || area.value.length;
        var end = area.selectionEnd || start;
        area.value = area.value.slice(0, start) + snippet + area.value.slice(end);
        area.focus();
        area.selectionStart = area.selectionEnd = start + snippet.length;
    }

    /* ---------- پاک‌سازی سمت مرورگر برای پیش‌نمایش ----------
       همان سیاست سرور (فهرست مجاز) اینجا هم اجرا می‌شود تا پیش‌نمایشِ
       ویرایشگر هرگز اسکریپت را در همین صفحه اجرا نکند. */
    var PREVIEW_TAGS = {
        p: 1, br: 1, hr: 1, strong: 1, b: 1, em: 1, i: 1, u: 1, s: 1, small: 1, sup: 1, sub: 1,
        mark: 1, code: 1, pre: 1, kbd: 1, blockquote: 1, ul: 1, ol: 1, li: 1, dl: 1, dt: 1, dd: 1,
        h2: 1, h3: 1, h4: 1, h5: 1, h6: 1, a: 1, span: 1, div: 1, section: 1, article: 1, aside: 1,
        figure: 1, figcaption: 1, img: 1, table: 1, caption: 1, thead: 1, tbody: 1, tfoot: 1,
        tr: 1, th: 1, td: 1, details: 1, summary: 1,
    };
    var PREVIEW_ATTRS = {
        href: 1, src: 1, alt: 1, title: 1, class: 1, id: 1, rel: 1, target: 1, scope: 1,
        colspan: 1, rowspan: 1, dir: 1, lang: 1, width: 1, height: 1, loading: 1, start: 1, role: 1,
    };

    function previewUrl(value) {
        var url = String(value || '').replace(/[\u0000-\u001f]/g, '').trim();
        if (!url) return '';
        if (/^(https?:|mailto:|tel:)/i.test(url)) return url;
        if (/^(#|\/|\.\/|\.\.\/)/.test(url)) return url;
        if (/^[a-zA-Z0-9._~%\-]+([/?#][^\s"'<>]*)?$/.test(url)) return url;
        return '';
    }

    function escapePreviewAttr(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/"/g, '&quot;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    function sanitizePreviewHtml(html) {
        var s = String(html || '').replace(/\u0000/g, '');
        s = s.replace(
            /<\s*(script|style|iframe|object|embed|form|template|svg|math|noscript|link|meta|base|input|button|textarea|select|option|label)\b[\s\S]*?(<\s*\/\s*\1\s*>|$)/gi,
            ''
        );
        s = s.replace(/<!--[\s\S]*?-->/g, '');
        var out = [];
        var last = 0;
        var re = /<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
        var m;
        while ((m = re.exec(s)) !== null) {
            out.push(String(s.slice(last, m.index)).replace(/</g, '&lt;'));
            var tag = m[2].toLowerCase();
            if (!PREVIEW_TAGS[tag]) {
                last = re.lastIndex;
                continue;
            }
            if (m[1] === '/') {
                out.push('</' + tag + '>');
                last = re.lastIndex;
                continue;
            }
            var attrs = [];
            var attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]*)))?/g;
            var a;
            while ((a = attrRe.exec(m[3] || '')) !== null) {
                var name = a[1].toLowerCase();
                if (!PREVIEW_ATTRS[name]) continue;
                var value = a[2] !== undefined ? a[2] : a[3] !== undefined ? a[3] : a[4] !== undefined ? a[4] : '';
                if (name === 'href' || name === 'src') {
                    var url = previewUrl(value);
                    if (!url) continue;
                    value = url;
                }
                if (name === 'target' && value !== '_blank' && value !== '_self') continue;
                attrs.push(name + '="' + escapePreviewAttr(value) + '"');
            }
            out.push('<' + tag + (attrs.length ? ' ' + attrs.join(' ') : '') + '>');
            last = re.lastIndex;
        }
        out.push(String(s.slice(last)).replace(/</g, '&lt;'));
        return out.join('').trim();
    }

    function togglePreview() {
        var preview = $('itemPreview');
        if (preview.hidden) {
            preview.innerHTML = sanitizePreviewHtml($('itemBody').value);
            preview.hidden = false;
        } else {
            preview.hidden = true;
        }
    }

    function saveItem() {
        var id = $('itemId').value;
        var title = $('itemTitle').value.trim();
        if (title.length < 2) {
            notify('itemNotice', 'عنوان مطلب باید حداقل ۲ کاراکتر باشد.', 'error');
            $('itemTitle').setAttribute('aria-invalid', 'true');
            return;
        }
        var payload = {
            page_slug: state.page.slug,
            title: title,
            icon: $('itemIcon').value.trim(),
            subtitle: $('itemSubtitle').value.trim(),
            status: $('itemStatus').value,
            level: Number($('itemLevel').value),
            body_html: $('itemBody').value,
        };
        var btn = $('itemSaveBtn');
        busy(btn, true, 'در حال ذخیره...');
        var action = id ? api.admin.updateItem(id, payload) : api.admin.createItem(payload);
        action
            .then(function () {
                toast(id ? 'مطلب ذخیره شد.' : 'مطلب تازه اضافه شد.', 'success');
                closeItemModal();
                return loadPages();
            })
            .catch(function (err) {
                notify('itemNotice', api.errorMessage(err), 'error');
                if (err && err.fields) {
                    Object.keys(err.fields).forEach(function (key) {
                        notify('itemNotice', err.fields[key], 'error');
                    });
                }
            })
            .then(function () {
                busy(btn, false);
            });
    }

    /* ---------- کاربران ---------- */
    function loadUsers() {
        var params = {
            q: state.users.q,
            status: state.users.status,
            page: state.users.page,
            limit: state.users.limit,
        };
        return api.admin
            .users(params)
            .then(function (data) {
                state.users.total = data.total;
                var rows = data.users || [];
                $('userTableBody').innerHTML =
                    rows
                        .map(function (user) {
                            return (
                                '<tr' +
                                (user.status === 'disabled' ? ' class="row-disabled"' : '') +
                                ' data-id="' +
                                user.id +
                                '">' +
                                '<td>' +
                                esc(user.fullname) +
                                '</td>' +
                                '<td>' +
                                esc(user.username) +
                                '</td>' +
                                '<td>' +
                                esc(user.email) +
                                '</td>' +
                                '<td>' +
                                esc(user.phone || '—') +
                                '</td>' +
                                '<td>' +
                                esc(user.university || '—') +
                                '</td>' +
                                '<td>' +
                                (user.status === 'active'
                                    ? '<span class="badge badge-active">فعال</span>'
                                    : '<span class="badge badge-disabled">غیرفعال</span>') +
                                (user.must_change_password ? ' <span class="badge">رمز موقت</span>' : '') +
                                '</td>' +
                                '<td>' +
                                esc(faDate(user.created_at)) +
                                '</td>' +
                                '<td>' +
                                esc(faDate(user.last_login_at)) +
                                '</td>' +
                                '<td>' +
                                user.bookmark_count +
                                '</td>' +
                                '<td class="table-actions">' +
                                '<button class="btn btn-sm btn-primary" type="button" data-uaction="edit">ویرایش</button> ' +
                                passwordActionButton() +
                                '<button class="btn btn-sm btn-ghost" type="button" data-uaction="toggle">' +
                                (user.status === 'active' ? 'غیرفعال' : 'فعال') +
                                '</button> ' +
                                '<button class="btn btn-sm btn-danger" type="button" data-uaction="delete">حذف</button>' +
                                '</td></tr>'
                            );
                        })
                        .join('') || '<tr><td colspan="10" class="muted">کاربری با این مشخصات پیدا نشد.</td></tr>';

                var pages = Math.max(1, Math.ceil(state.users.total / state.users.limit));
                $('userPageInfo').textContent =
                    'صفحهٔ ' + state.users.page + ' از ' + pages + ' — ' + state.users.total + ' کاربر';
                $('userPrevBtn').disabled = state.users.page <= 1;
                $('userNextBtn').disabled = state.users.page >= pages;
            })
            .catch(function (err) {
                fail(err, 'userNotice');
            });
    }

    function onUserAction(event) {
        var button = event.target.closest ? event.target.closest('button[data-uaction]') : null;
        if (!button) return;
        var row = button.closest('tr');
        var id = Number(row.getAttribute('data-id'));
        var action = button.getAttribute('data-uaction');

        if (action === 'edit') return openUserModal(id);
        if (action === 'resetemail') {
            return confirmDialog(
                'ایمیل بازیابی رمز برای این کاربر فرستاده شود؟ او خودش رمز تازه را تعیین می‌کند.',
                'ارسال ایمیل بازیابی'
            ).then(function (ok) {
                if (!ok) return;
                return api.admin
                    .sendPasswordReset(id)
                    .then(function (data) {
                        notify('userNotice', (data && data.message) || 'ایمیل بازیابی فرستاده شد.', 'success');
                        toast('ایمیل بازیابی فرستاده شد.', 'success');
                    })
                    .catch(function (err) {
                        fail(err, 'userNotice');
                    });
            });
        }
        if (action === 'temp') {
            return confirmDialog(
                'برای این کاربر یک رمز موقت ساخته می‌شود، همهٔ نشست‌هایش بسته می‌شود و باید بعد از ورود رمز را عوض کند. ادامه؟',
                'ساخت رمز موقت'
            ).then(function (ok) {
                if (!ok) return;
                return api.admin
                    .resetUserPassword(id)
                    .then(function (data) {
                        notify('userNotice', 'رمز موقت: ' + data.tempPassword + ' — همین حالا آن را به کاربر بده.', 'success');
                        toast('رمز موقت ساخته شد.', 'success');
                        loadUsers();
                    })
                    .catch(function (err) {
                        fail(err, 'userNotice');
                    });
            });
        }
        if (action === 'toggle') {
            var isActive = row.className.indexOf('row-disabled') === -1;
            return api.admin
                .updateUser(id, { status: isActive ? 'disabled' : 'active' })
                .then(function () {
                    toast(isActive ? 'حساب کاربر غیرفعال شد.' : 'حساب کاربر فعال شد.', 'success');
                    loadUsers();
                })
                .catch(function (err) {
                    fail(err, 'userNotice');
                });
        }
        if (action === 'delete') {
            return confirmDialog('این کاربر و همهٔ نشان‌ها و نشست‌هایش برای همیشه حذف می‌شود. مطمئنی؟', 'حذف کاربر').then(
                function (ok) {
                    if (!ok) return;
                    return api.admin
                        .deleteUser(id)
                        .then(function () {
                            toast('کاربر حذف شد.', 'success');
                            loadUsers();
                            loadOverview();
                        })
                        .catch(function (err) {
                            fail(err, 'userNotice');
                        });
                }
            );
        }
    }

    function openUserModal(id) {
        var user = null;
        // اطلاعات ردیف از جدول خوانده می‌شود تا درخواست اضافه نزنیم
        var row = document.querySelector('#userTableBody tr[data-id="' + id + '"]');
        if (!row) return;
        var cells = row.querySelectorAll('td');
        user = {
            id: id,
            fullname: cells[0].textContent.trim(),
            username: cells[1].textContent.trim(),
            email: cells[2].textContent.trim(),
            phone: cells[3].textContent.trim() === '—' ? '' : cells[3].textContent.trim(),
            university: cells[4].textContent.trim() === '—' ? '' : cells[4].textContent.trim(),
            status: row.className.indexOf('row-disabled') === -1 ? 'active' : 'disabled',
        };
        $('userId').value = user.id;
        $('userFullname').value = user.fullname;
        $('userEmail').value = user.email;
        $('userPhone').value = user.phone;
        $('userUniversity').value = user.university;
        $('userStatus').value = user.status;
        $('userMeta').innerHTML =
            '<div class="kv-row"><span class="kv-k">نام کاربری</span><span class="kv-v">' +
            esc(user.username) +
            '</span></div>' +
            '<div class="kv-row"><span class="kv-k">نقش</span><span class="kv-v"><span class="badge badge-user">عضو</span></span></div>';
        notify('userEditNotice', '');
        $('userModal').hidden = false;
        $('userFullname').focus();
    }

    function saveUser() {
        var id = Number($('userId').value);
        var payload = {
            fullname: $('userFullname').value.trim(),
            email: $('userEmail').value.trim(),
            phone: $('userPhone').value.trim(),
            university: $('userUniversity').value.trim(),
            status: $('userStatus').value,
        };
        var btn = $('userSaveBtn');
        busy(btn, true, 'در حال ذخیره...');
        api.admin
            .updateUser(id, payload)
            .then(function () {
                toast('اطلاعات کاربر ذخیره شد.', 'success');
                $('userModal').hidden = true;
                loadUsers();
            })
            .catch(function (err) {
                notify('userEditNotice', api.errorMessage(err), 'error');
            })
            .then(function () {
                busy(btn, false);
            });
    }

    /* ---------- تنظیمات سایت ---------- */
    function statRowHtml(row) {
        return (
            '<div class="form-grid form-grid-2 stat-row" data-row="stat">' +
            '<div class="field"><label>عدد</label><input type="text" class="stat-value-input" maxlength="20" value="' +
            esc(row && row.value ? row.value : '') +
            '"></div>' +
            '<div class="field"><label>برچسب</label><input type="text" class="stat-label-input" maxlength="60" value="' +
            esc(row && row.label ? row.label : '') +
            '"></div>' +
            '<div class="form-actions"><button class="btn btn-sm btn-danger" type="button" data-remove="stat">حذف این آمار</button></div>' +
            '</div>'
        );
    }

    function faqRowHtml(row) {
        return (
            '<div class="faq-row" data-row="faq">' +
            '<div class="field"><label>پرسش</label><input type="text" class="faq-q-input" maxlength="250" value="' +
            esc(row && row.q ? row.q : '') +
            '"></div>' +
            '<div class="field"><label>پاسخ</label><textarea class="faq-a-input" rows="3" maxlength="2000">' +
            esc(row && row.a ? row.a : '') +
            '</textarea></div>' +
            '<div class="form-actions"><button class="btn btn-sm btn-danger" type="button" data-remove="faq">حذف این پرسش</button></div>' +
            '<div class="divider"></div>' +
            '</div>'
        );
    }

    function loadSettings() {
        return api.admin
            .settings()
            .then(function (data) {
                fillSettings(data.settings || {});
            })
            .catch(function (err) {
                fail(err, 'settingsNotice');
            });
    }

    function fillSettings(settings) {
        state.settings = settings;
        var site = settings.site || {};
        var ann = settings.announcement || {};
        var hero = settings.hero || {};
        var footer = settings.footer || {};

        $('setSiteTitle').value = site.title || '';
        $('setSiteDesc').value = site.description || '';
        $('setAnnEnabled').checked = !!ann.enabled;
        $('setAnnType').value = ann.type || 'info';
        $('setAnnText').value = ann.text || '';
        $('setAnnLink').value = ann.link || '';
        $('setAnnLinkLabel').value = ann.link_label || '';
        $('setHeroBadge').value = hero.badge || '';
        $('setHeroTitle').value = hero.title_html || '';
        $('setHeroText').value = hero.text || '';
        $('setHeroNotes').value = (hero.notes || []).join('\n');
        $('setHeroCta1').value = hero.cta_primary || '';
        $('setHeroCta2').value = hero.cta_secondary || '';
        $('setFooterAbout').value = footer.about || '';
        $('setFooterTagline').value = footer.tagline || '';
        $('setFooterCopyright').value = footer.copyright || '';

        $('statsRows').innerHTML = (settings.stats || []).map(statRowHtml).join('');
        $('faqRows').innerHTML = (settings.faq || []).map(faqRowHtml).join('');
        notify('settingsNotice', '');
    }

    function collectSettings() {
        var stats = Array.prototype.slice.call(document.querySelectorAll('#statsRows .stat-row')).map(function (row) {
            return {
                value: row.querySelector('.stat-value-input').value.trim(),
                label: row.querySelector('.stat-label-input').value.trim(),
            };
        });
        var faq = Array.prototype.slice.call(document.querySelectorAll('#faqRows .faq-row')).map(function (row) {
            return {
                q: row.querySelector('.faq-q-input').value.trim(),
                a: row.querySelector('.faq-a-input').value.trim(),
            };
        });
        return {
            site: {
                title: $('setSiteTitle').value.trim(),
                description: $('setSiteDesc').value.trim(),
            },
            announcement: {
                enabled: $('setAnnEnabled').checked,
                type: $('setAnnType').value,
                text: $('setAnnText').value.trim(),
                link: $('setAnnLink').value.trim(),
                link_label: $('setAnnLinkLabel').value.trim(),
            },
            hero: {
                badge: $('setHeroBadge').value.trim(),
                title_html: $('setHeroTitle').value.trim(),
                text: $('setHeroText').value.trim(),
                notes: $('setHeroNotes')
                    .value.split('\n')
                    .map(function (line) {
                        return line.trim();
                    })
                    .filter(Boolean),
                cta_primary: $('setHeroCta1').value.trim(),
                cta_secondary: $('setHeroCta2').value.trim(),
            },
            stats: stats,
            faq: faq,
            footer: {
                about: $('setFooterAbout').value.trim(),
                tagline: $('setFooterTagline').value.trim(),
                copyright: $('setFooterCopyright').value.trim(),
            },
        };
    }

    function saveSettings(event) {
        event.preventDefault();
        var btn = $('settingsSaveBtn');
        busy(btn, true, 'در حال ذخیره...');
        api.admin
            .saveSettings(collectSettings())
            .then(function () {
                notify('settingsNotice', 'تنظیمات ذخیره شد و در سایت اعمال می‌شود.', 'success');
                toast('تنظیمات سایت ذخیره شد.', 'success');
            })
            .catch(function (err) {
                notify('settingsNotice', api.errorMessage(err), 'error');
            })
            .then(function () {
                busy(btn, false);
            });
    }

    /* ---------- امنیت ---------- */
    function loadResetRequests() {
        return api.admin
            .resetRequests()
            .then(function (data) {
                var rows = data.requests || [];
                $('resetReqTable').innerHTML =
                    rows
                        .map(function (row) {
                            var statusBadge =
                                row.status === 'pending'
                                    ? '<span class="badge badge-admin">در انتظار</span>'
                                    : row.status === 'approved'
                                    ? '<span class="badge">لینک صادر شد</span>'
                                    : row.status === 'used'
                                    ? '<span class="badge badge-active">استفاده شد</span>'
                                    : '<span class="badge badge-disabled">' + esc(row.status) + '</span>';
                            var actions =
                                row.status === 'pending'
                                    ? '<button class="btn btn-sm btn-primary" type="button" data-raction="approve" data-id="' +
                                      row.id +
                                      '">صدور لینک</button> <button class="btn btn-sm btn-ghost" type="button" data-raction="reject" data-id="' +
                                      row.id +
                                      '">رد</button>'
                                    : row.status === 'approved'
                                    ? '<button class="btn btn-sm btn-ghost" type="button" data-raction="approve" data-id="' +
                                      row.id +
                                      '">صدور لینک تازه</button>'
                                    : '—';
                            return (
                                '<tr><td>' +
                                esc(row.fullname) +
                                ' <span class="muted">(' +
                                esc(row.username) +
                                ')</span></td><td>' +
                                esc(row.email) +
                                '</td><td>' +
                                statusBadge +
                                '</td><td>' +
                                esc(faDate(row.created_at)) +
                                '</td><td class="table-actions">' +
                                actions +
                                '</td></tr>'
                            );
                        })
                        .join('') || '<tr><td colspan="5" class="muted">درخواستی ثبت نشده است.</td></tr>';
            })
            .catch(function (err) {
                fail(err, 'resetReqNotice');
            });
    }

    function onResetAction(event) {
        var button = event.target.closest ? event.target.closest('button[data-raction]') : null;
        if (!button) return;
        var id = button.getAttribute('data-id');
        var action = button.getAttribute('data-raction');
        busy(button, true, '...');
        var call = action === 'approve' ? api.admin.approveReset(id) : api.admin.rejectReset(id);
        call
            .then(function (data) {
                if (action === 'approve' && data && data.link) {
                    notify('resetReqNotice', 'لینک بازیابی ' + data.user.username + ': ' + data.link, 'success');
                    toast('لینک بازیابی ساخته شد.', 'success');
                } else {
                    toast('درخواست رد شد.', 'info');
                }
                loadResetRequests();
                loadOverview();
            })
            .catch(function (err) {
                fail(err, 'resetReqNotice');
            })
            .then(function () {
                busy(button, false);
            });
    }

    function loadAudit() {
        return api.admin
            .audit(80)
            .then(function (data) {
                $('auditTable').innerHTML =
                    (data.entries || [])
                        .map(function (row) {
                            return (
                                '<tr><td>' +
                                esc(faDate(row.created_at)) +
                                '</td><td>' +
                                esc(row.actor_label || '—') +
                                '</td><td>' +
                                esc(row.action) +
                                '</td><td>' +
                                esc(row.detail || '') +
                                '</td></tr>'
                            );
                        })
                        .join('') || '<tr><td colspan="4" class="muted">رویدادی ثبت نشده است.</td></tr>';
            })
            .catch(function (err) {
                fail(err, null);
            });
    }

    function changeAdminPassword(event) {
        event.preventDefault();
        var btn = $('pwSaveBtn');
        var current = $('curPw').value;
        var next = $('newPw').value;
        var confirm = $('newPw2').value;
        if (next.length < 8) {
            notify('pwNotice', 'رمز جدید باید حداقل ۸ کاراکتر باشد.', 'error');
            return;
        }
        if (next !== confirm) {
            notify('pwNotice', 'رمز جدید و تکرار آن یکسان نیستند.', 'error');
            return;
        }
        busy(btn, true, 'در حال ذخیره...');
        api.auth
            .changePassword(current, next, confirm)
            .then(function () {
                notify('pwNotice', 'رمز عبور مدیر تغییر کرد. نشست‌های دیگر بسته شدند.', 'success');
                toast('رمز عبور تغییر کرد.', 'success');
                $('curPw').value = '';
                $('newPw').value = '';
                $('newPw2').value = '';
            })
            .catch(function (err) {
                notify('pwNotice', api.errorMessage(err), 'error');
            })
            .then(function () {
                busy(btn, false);
            });
    }

    /* ---------- راه‌اندازی ---------- */
    /* ----------------------------------------------------------
       ۱۵) بستهٔ یادگیری: سؤال، فلش‌کارت، واژه‌نامه، آمار بازدید
       ---------------------------------------------------------- */
    var STUDY_PAGES = [
        ['pathophysiology.html', 'فیزیوپاتولوژی'],
        ['basic-sciences.html', 'علوم پایه'],
        ['pre-internship.html', 'پره‌انترنی'],
        ['externship.html', 'استاجری'],
        ['internship.html', 'اینترنی'],
        ['clinical-cases.html', 'کیس‌های بالینی'],
        ['clinical-notes.html', 'یادداشت‌های بالینی'],
        ['case-stroke.html', 'کیس سکتهٔ مغزی'],
        ['case-acs.html', 'کیس سندرم کرونری'],
        ['case-sepsis.html', 'کیس سپسیس']
    ];

    var studyState = { questions: [], cards: [], terms: [], filter: '' };

    function studyApi() {
        return api && api.study ? api.study : null;
    }

    function faNum(value) {
        var n = Number(value);
        if (isNaN(n)) return '۰';
        try {
            return n.toLocaleString('fa-IR');
        } catch (e) {
            return String(n);
        }
    }

    function pageLabel(slug) {
        for (var i = 0; i < STUDY_PAGES.length; i++) {
            if (STUDY_PAGES[i][0] === slug) return STUDY_PAGES[i][1];
        }
        return slug || '—';
    }

    function pageOptions(selected) {
        return STUDY_PAGES.map(function (pair) {
            return (
                '<option value="' +
                esc(pair[0]) +
                '"' +
                (pair[0] === selected ? ' selected' : '') +
                '>' +
                esc(pair[1]) +
                '</option>'
            );
        }).join('');
    }

    function statusBadge(status) {
        return status === 'hidden'
            ? '<span class="badge badge-disabled">پنهان</span>'
            : '<span class="badge badge-active">منتشرشده</span>';
    }

    function showEl(el, visible) {
        if (el) el.hidden = !visible;
    }

    function short(value, max) {
        var text = String(value || '').replace(/\s+/g, ' ').trim();
        return text.length > max ? text.slice(0, max - 1) + '…' : text;
    }

    function actionBtn(label, handler) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-ghost btn-xs';
        btn.textContent = label;
        btn.addEventListener('click', handler);
        return btn;
    }

    function loadStudy() {
        var s = studyApi();
        if (!s) {
            notify('studyNotice', 'بستهٔ یادگیری در این نسخهٔ سایت فعال نیست. ابتدا supabase/schema-study.sql را اجرا کن.', 'error');
            return;
        }
        notify('studyNotice', '');
        fillQuizPageFilter();
        Promise.all([
            s.adminApi.quizList(studyState.filter || null),
            s.adminApi.cardsList(),
            s.adminApi.termsList(),
            s.views.stats(30)
        ])
            .then(function (results) {
                studyState.questions = results[0] || [];
                studyState.cards = results[1] || [];
                studyState.terms = results[2] || [];
                var stats = results[3] || { total: 0, pages: [] };
                var counts = $('studyCounts');
                if (counts) {
                    counts.innerHTML = [
                        statBox(studyState.questions.length, 'سؤال آزمون'),
                        statBox(studyState.cards.length, 'فلش‌کارت'),
                        statBox(studyState.terms.length, 'واژهٔ واژه‌نامه'),
                        statBox(stats.total, 'بازدید ۳۰ روز')
                    ].join('');
                }
                renderQuizTable();
                renderCardTable();
                renderTermTable();
            })
            .catch(function (error) {
                fail(error, 'studyNotice');
            });
    }

    function fillQuizPageFilter() {
        var select = $('quizPageFilter');
        if (!select || select.dataset.ready) return;
        select.innerHTML = '<option value="">همهٔ صفحه‌ها</option>' + pageOptions('');
        select.dataset.ready = '1';
        select.addEventListener('change', function () {
            studyState.filter = select.value;
            loadStudy();
        });
    }

    function renderQuizTable() {
        var body = $('quizTableBody');
        var wrap = $('quizTableWrap');
        var empty = $('quizEmpty');
        if (!body) return;
        body.innerHTML = '';
        if (!studyState.questions.length) {
            showEl(wrap, false);
            showEl(empty, true);
            return;
        }
        showEl(empty, false);
        showEl(wrap, true);
        studyState.questions.forEach(function (question) {
            var tr = document.createElement('tr');
            tr.innerHTML =
                '<td>' +
                esc(pageLabel(question.page_slug)) +
                '</td><td>' +
                esc(short(question.stem, 90)) +
                '</td><td>' +
                faNum((Number(question.answer_index) || 0) + 1) +
                '</td><td>' +
                esc(question.difficulty || '—') +
                '</td><td>' +
                statusBadge(question.status) +
                '</td>';
            var actions = document.createElement('td');
            actions.appendChild(
                actionBtn('✏️ ویرایش', function () {
                    openQuizEditor(question);
                })
            );
            actions.appendChild(
                actionBtn('🗑 حذف', function () {
                    removeQuestion(question);
                })
            );
            tr.appendChild(actions);
            body.appendChild(tr);
        });
    }

    function renderCardTable() {
        var body = $('cardTableBody');
        var wrap = $('cardTableWrap');
        var empty = $('cardEmpty');
        if (!body) return;
        body.innerHTML = '';
        if (!studyState.cards.length) {
            showEl(wrap, false);
            showEl(empty, true);
            return;
        }
        showEl(empty, false);
        showEl(wrap, true);
        studyState.cards.forEach(function (card) {
            var tr = document.createElement('tr');
            tr.innerHTML =
                '<td>' +
                esc(pageLabel(card.page_slug)) +
                '</td><td>' +
                esc(short(card.front, 70)) +
                '</td><td>' +
                esc(short(card.back, 70)) +
                '</td><td>' +
                statusBadge(card.status) +
                '</td>';
            var actions = document.createElement('td');
            actions.appendChild(
                actionBtn('✏️ ویرایش', function () {
                    openCardEditor(card);
                })
            );
            actions.appendChild(
                actionBtn('🗑 حذف', function () {
                    removeCard(card);
                })
            );
            tr.appendChild(actions);
            body.appendChild(tr);
        });
    }

    function renderTermTable() {
        var body = $('termTableBody');
        var wrap = $('termTableWrap');
        var empty = $('termEmpty');
        if (!body) return;
        body.innerHTML = '';
        if (!studyState.terms.length) {
            showEl(wrap, false);
            showEl(empty, true);
            return;
        }
        showEl(empty, false);
        showEl(wrap, true);
        studyState.terms.forEach(function (term) {
            var tr = document.createElement('tr');
            tr.innerHTML =
                '<td><b>' +
                esc(term.term_en) +
                '</b></td><td>' +
                esc(term.term_fa || '—') +
                '</td><td>' +
                esc(short(term.definition, 80)) +
                '</td><td>' +
                esc(term.category || '—') +
                '</td>';
            var actions = document.createElement('td');
            actions.appendChild(
                actionBtn('✏️ ویرایش', function () {
                    openTermEditor(term);
                })
            );
            actions.appendChild(
                actionBtn('🗑 حذف', function () {
                    removeTerm(term);
                })
            );
            tr.appendChild(actions);
            body.appendChild(tr);
        });
    }

    function openEditor(title, bodyHtml, onSave) {
        var modal = $('studyModal');
        if (!modal) return;
        $('studyModalTitle').textContent = title;
        $('studyModalBody').innerHTML = bodyHtml;
        modal.hidden = false;
        var save = $('studyModalSave');
        save.onclick = function () {
            busy(save, true, 'در حال ذخیره...');
            Promise.resolve()
                .then(onSave)
                .then(function (message) {
                    modal.hidden = true;
                    if (message) toast(message, 'success');
                    loadStudy();
                })
                .catch(function (error) {
                    var text = (error && error.message) || (api ? api.errorMessage(error) : 'ذخیره نشد.');
                    toast(text, 'error');
                })
                .then(function () {
                    busy(save, false);
                });
        };
    }

    function closeEditor() {
        var modal = $('studyModal');
        if (modal) modal.hidden = true;
    }

    function openQuizEditor(question) {
        var q =
            question || {
                options: ['', '', '', ''],
                answer_index: 0,
                difficulty: 'متوسط',
                status: 'published',
                page_slug: studyState.filter || STUDY_PAGES[0][0],
                sort_order: 0
            };
        var options = (q.options || []).slice(0, 4);
        while (options.length < 4) options.push('');
        var key = q.question_key || 'adm-' + Date.now().toString(36);

        var html =
            '<div class="form-grid form-grid-2">' +
            '<div class="field"><label for="eqPage">صفحه</label><select id="eqPage">' +
            pageOptions(q.page_slug) +
            '</select></div>' +
            '<div class="field"><label for="eqDifficulty">سطح</label><input id="eqDifficulty" maxlength="20" value="' +
            esc(q.difficulty || 'متوسط') +
            '"></div>' +
            '</div>' +
            '<div class="field"><label for="eqStem">صورت سؤال</label><textarea id="eqStem" rows="3" maxlength="600">' +
            esc(q.stem || '') +
            '</textarea></div>' +
            options
                .map(function (text, index) {
                    return (
                        '<div class="field"><label for="eqOpt' +
                        index +
                        '">گزینهٔ ' +
                        faNum(index + 1) +
                        '</label><input id="eqOpt' +
                        index +
                        '" maxlength="300" value="' +
                        esc(text) +
                        '"></div>'
                    );
                })
                .join('') +
            '<div class="form-grid form-grid-2">' +
            '<div class="field"><label for="eqAnswer">پاسخ درست</label><select id="eqAnswer">' +
            [0, 1, 2, 3]
                .map(function (index) {
                    return (
                        '<option value="' +
                        index +
                        '"' +
                        (Number(q.answer_index) === index ? ' selected' : '') +
                        '>گزینهٔ ' +
                        faNum(index + 1) +
                        '</option>'
                    );
                })
                .join('') +
            '</select></div>' +
            '<div class="field"><label for="eqStatus">وضعیت</label><select id="eqStatus">' +
            '<option value="published"' +
            (q.status !== 'hidden' ? ' selected' : '') +
            '>منتشرشده (در سایت دیده شود)</option>' +
            '<option value="hidden"' +
            (q.status === 'hidden' ? ' selected' : '') +
            '>پنهان</option>' +
            '</select></div>' +
            '</div>' +
            '<div class="field"><label for="eqExplain">توضیح پاسخ (اختیاری)</label><textarea id="eqExplain" rows="3" maxlength="800">' +
            esc(q.explanation || '') +
            '</textarea></div>';

        openEditor(question ? 'ویرایش سؤال' : 'سؤال جدید', html, function () {
            var raw = [0, 1, 2, 3].map(function (index) {
                var input = $('eqOpt' + index);
                return input ? input.value.trim() : '';
            });
            var answerRaw = Number($('eqAnswer').value) || 0;
            var list = [];
            var mapping = {};
            raw.forEach(function (text, index) {
                if (text) {
                    mapping[index] = list.length;
                    list.push(text);
                }
            });
            if (!list.length) throw new Error('حداقل یک گزینه بنویس.');
            if (!(answerRaw in mapping)) throw new Error('گزینه‌ای که به‌عنوان پاسخ درست انتخاب کرده‌ای خالی است.');
            var stem = $('eqStem').value.trim();
            if (stem.length < 3) throw new Error('صورت سؤال را کامل بنویس.');

            return studyApi()
                .adminApi.saveQuestion({
                    id: q.id || null,
                    page_slug: $('eqPage').value,
                    question_key: key,
                    stem: stem,
                    options: list,
                    answer_index: mapping[answerRaw],
                    explanation: $('eqExplain').value.trim(),
                    difficulty: $('eqDifficulty').value.trim() || 'متوسط',
                    sort_order: Number(q.sort_order) || 0,
                    status: $('eqStatus').value
                })
                .then(function () {
                    return 'سؤال ذخیره شد.';
                });
        });
    }

    function openCardEditor(card) {
        var c = card || {
            page_slug: studyState.filter || STUDY_PAGES[0][0],
            front: '',
            back: '',
            hint: '',
            status: 'published',
            sort_order: 0
        };
        var key = c.card_key || 'adm-' + Date.now().toString(36);
        var html =
            '<div class="form-grid form-grid-2">' +
            '<div class="field"><label for="ecPage">صفحه</label><select id="ecPage">' +
            pageOptions(c.page_slug) +
            '</select></div>' +
            '<div class="field"><label for="ecStatus">وضعیت</label><select id="ecStatus">' +
            '<option value="published"' +
            (c.status !== 'hidden' ? ' selected' : '') +
            '>منتشرشده</option>' +
            '<option value="hidden"' +
            (c.status === 'hidden' ? ' selected' : '') +
            '>پنهان</option>' +
            '</select></div>' +
            '</div>' +
            '<div class="field"><label for="ecFront">روی کارت (سؤال)</label><textarea id="ecFront" rows="3" maxlength="500">' +
            esc(c.front || '') +
            '</textarea></div>' +
            '<div class="field"><label for="ecBack">پشت کارت (پاسخ)</label><textarea id="ecBack" rows="4" maxlength="2000">' +
            esc(c.back || '') +
            '</textarea></div>' +
            '<div class="field"><label for="ecHint">راهنما (اختیاری)</label><input id="ecHint" maxlength="200" value="' +
            esc(c.hint || '') +
            '"></div>';

        openEditor(card ? 'ویرایش فلش‌کارت' : 'فلش‌کارت جدید', html, function () {
            var front = $('ecFront').value.trim();
            var back = $('ecBack').value.trim();
            if (front.length < 3) throw new Error('متن روی کارت را بنویس.');
            if (back.length < 2) throw new Error('متن پشت کارت را بنویس.');
            return studyApi()
                .adminApi.saveCard({
                    page_slug: $('ecPage').value,
                    card_key: key,
                    front: front,
                    back: back,
                    hint: $('ecHint').value.trim(),
                    sort_order: Number(c.sort_order) || 0,
                    status: $('ecStatus').value
                })
                .then(function () {
                    return 'فلش‌کارت ذخیره شد.';
                });
        });
    }

    function openTermEditor(term) {
        var t = term || { term_en: '', term_fa: '', definition: '', category: '', status: 'published' };
        var html =
            '<div class="form-grid form-grid-2">' +
            '<div class="field"><label for="etEn">اصطلاح انگلیسی</label><input id="etEn" maxlength="120" value="' +
            esc(t.term_en || '') +
            '"></div>' +
            '<div class="field"><label for="etFa">معادل فارسی</label><input id="etFa" maxlength="120" value="' +
            esc(t.term_fa || '') +
            '"></div>' +
            '</div>' +
            '<div class="field"><label for="etDefinition">تعریف کوتاه</label><textarea id="etDefinition" rows="3" maxlength="600">' +
            esc(t.definition || '') +
            '</textarea></div>' +
            '<div class="form-grid form-grid-2">' +
            '<div class="field"><label for="etCategory">دسته (اختیاری)</label><input id="etCategory" maxlength="60" value="' +
            esc(t.category || '') +
            '"></div>' +
            '<div class="field"><label for="etStatus">وضعیت</label><select id="etStatus">' +
            '<option value="published"' +
            (t.status !== 'hidden' ? ' selected' : '') +
            '>منتشرشده</option>' +
            '<option value="hidden"' +
            (t.status === 'hidden' ? ' selected' : '') +
            '>پنهان</option>' +
            '</select></div>' +
            '</div>';

        openEditor(term ? 'ویرایش واژه' : 'واژهٔ جدید', html, function () {
            var en = $('etEn').value.trim();
            if (en.length < 2) throw new Error('اصطلاح انگلیسی را بنویس.');
            return studyApi()
                .adminApi.saveTerm({
                    term_en: en,
                    term_fa: $('etFa').value.trim(),
                    definition: $('etDefinition').value.trim(),
                    category: $('etCategory').value.trim(),
                    status: $('etStatus').value
                })
                .then(function () {
                    return 'واژه ذخیره شد.';
                });
        });
    }

    function removeQuestion(question) {
        confirmDialog('سؤال «' + short(question.stem, 60) + '» حذف شود؟', 'حذف سؤال').then(function (ok) {
            if (!ok) return;
            studyApi()
                .adminApi.deleteQuestion(question.id)
                .then(function () {
                    toast('سؤال حذف شد.', 'success');
                    loadStudy();
                })
                .catch(function (error) {
                    fail(error, 'studyNotice');
                });
        });
    }

    function removeCard(card) {
        confirmDialog('فلش‌کارت «' + short(card.front, 50) + '» حذف شود؟', 'حذف فلش‌کارت').then(function (ok) {
            if (!ok) return;
            studyApi()
                .adminApi.deleteCard(card.id)
                .then(function () {
                    toast('فلش‌کارت حذف شد.', 'success');
                    loadStudy();
                })
                .catch(function (error) {
                    fail(error, 'studyNotice');
                });
        });
    }

    function removeTerm(term) {
        confirmDialog('واژهٔ «' + term.term_en + '» حذف شود؟', 'حذف واژه').then(function (ok) {
            if (!ok) return;
            studyApi()
                .adminApi.deleteTerm(term.id)
                .then(function () {
                    toast('واژه حذف شد.', 'success');
                    loadStudy();
                })
                .catch(function (error) {
                    fail(error, 'studyNotice');
                });
        });
    }

    function onImportStudy(btn) {
        var s = studyApi();
        if (!s) {
            notify('studyNotice', 'بستهٔ یادگیری در این نسخه فعال نیست.', 'error');
            return;
        }
        notify('studyNotice', '');
        busy(btn, true, 'در حال وارد کردن...');
        s.adminApi
            .importStudy(function (progress) {
                if (progress && progress.total) {
                    btn.textContent = 'در حال وارد کردن ' + progress.done + ' از ' + progress.total + '...';
                }
            })
            .then(function (result) {
                notify('studyNotice', (result && result.message) || 'وارد شد.', 'success');
                toast((result && result.message) || 'وارد شد.', 'success');
                loadStudy();
            })
            .catch(function (error) {
                fail(error, 'studyNotice');
            })
            .then(function () {
                busy(btn, false);
            });
    }

    function loadViews() {
        var s = studyApi();
        if (!s) {
            notify('viewsNotice', 'آمار بازدید در این نسخه فعال نیست.', 'error');
            return;
        }
        notify('viewsNotice', '');
        s.views
            .stats(30)
            .then(function (stats) {
                var counts = $('viewsCounts');
                if (counts) {
                    counts.innerHTML = [
                        statBox(stats.total, 'بازدید کل (۳۰ روز)'),
                        statBox(stats.pages.length, 'صفحهٔ دارای بازدید'),
                        statBox(stats.series.length, 'روز دارای بازدید')
                    ].join('');
                }
                var body = $('viewsPagesBody');
                var wrap = $('viewsPagesWrap');
                var empty = $('viewsEmpty');
                if (!stats.pages.length) {
                    showEl(wrap, false);
                    showEl(empty, true);
                } else {
                    showEl(empty, false);
                    showEl(wrap, true);
                    if (body) {
                        body.innerHTML = stats.pages
                            .slice(0, 25)
                            .map(function (row) {
                                return (
                                    '<tr><td>' +
                                    esc(pageLabel(row.path)) +
                                    '</td><td>' +
                                    faNum(row.hits) +
                                    '</td></tr>'
                                );
                            })
                            .join('');
                    }
                }
                var series = $('viewsSeries');
                if (series) {
                    var max = stats.series.reduce(function (acc, row) {
                        return Math.max(acc, Number(row.hits) || 0);
                    }, 0);
                    if (!max) max = 1;
                    series.innerHTML = stats.series
                        .slice(-14)
                        .map(function (row) {
                            var percent = Math.round((Number(row.hits) / max) * 100);
                            return (
                                '<div class="st-page-row"><div class="st-progress-label"><span>' +
                                esc(row.day) +
                                '</span><strong>' +
                                faNum(row.hits) +
                                '</strong></div><div class="st-bar"><span style="width:' +
                                percent +
                                '%"></span></div></div>'
                            );
                        })
                        .join('');
                }
            })
            .catch(function (error) {
                fail(error, 'viewsNotice');
            });
    }

    function bind() {
        $('adminLoginForm').addEventListener('submit', onLogin);
        $('adminLogoutBtn').addEventListener('click', onLogout);

        document.querySelectorAll('.dash-tab').forEach(function (tab) {
            tab.addEventListener('click', function () {
                selectTab(tab.getAttribute('data-tab'));
            });
        });

        $('ovReindexBtn').addEventListener('click', function () {
            onReindex(this);
        });
        $('ovExportBtn').addEventListener('click', onExport);
        $('ovSyncBtn').addEventListener('click', function () {
            onSyncNow(this);
        });

        $('pageSelect').addEventListener('change', function () {
            loadPage(this.value);
        });
        $('reloadItemsBtn').addEventListener('click', function () {
            loadPages();
        });
        $('addItemBtn').addEventListener('click', function () {
            openItemModal(null);
        });
        var importBtn = $('importBtn');
        if (importBtn) {
            importBtn.addEventListener('click', function () {
                onImport(this);
            });
        }

        var studyImportBtn = $('studyImportBtn');
        if (studyImportBtn) {
            studyImportBtn.addEventListener('click', function () {
                onImportStudy(this);
            });
        }
        var studyReloadBtn = $('studyReloadBtn');
        if (studyReloadBtn) studyReloadBtn.addEventListener('click', loadStudy);
        var quizAddBtn = $('quizAddBtn');
        if (quizAddBtn) {
            quizAddBtn.addEventListener('click', function () {
                openQuizEditor(null);
            });
        }
        var cardAddBtn = $('cardAddBtn');
        if (cardAddBtn) {
            cardAddBtn.addEventListener('click', function () {
                openCardEditor(null);
            });
        }
        var termAddBtn = $('termAddBtn');
        if (termAddBtn) {
            termAddBtn.addEventListener('click', function () {
                openTermEditor(null);
            });
        }
        var studyModalClose = $('studyModalClose');
        if (studyModalClose) studyModalClose.addEventListener('click', closeEditor);
        var studyModalCancel = $('studyModalCancel');
        if (studyModalCancel) studyModalCancel.addEventListener('click', closeEditor);
        $('pageForm').addEventListener('submit', function (event) {
            event.preventDefault();
            var btn = $('pageSaveBtn');
            busy(btn, true, 'در حال ذخیره...');
            api.admin
                .updatePage(state.page.slug, {
                    title: $('pageTitleInput').value.trim(),
                    description: $('pageDescInput').value.trim(),
                    status: $('pageStatusSelect').value,
                })
                .then(function () {
                    toast('مشخصات صفحه ذخیره شد.', 'success');
                    loadPages();
                })
                .catch(function (err) {
                    fail(err, 'contentNotice');
                })
                .then(function () {
                    busy(btn, false);
                });
        });
        $('itemList').addEventListener('click', onItemAction);

        $('itemToolbar').addEventListener('click', function (event) {
            var button = event.target.closest ? event.target.closest('.ed-btn') : null;
            if (!button) return;
            var command = button.getAttribute('data-cmd');
            if (command === 'preview') return togglePreview();
            insertSnippet(command);
        });
        $('itemSaveBtn').addEventListener('click', saveItem);
        $('itemCancelBtn').addEventListener('click', closeItemModal);
        $('itemCloseBtn').addEventListener('click', closeItemModal);

        $('userSearchBtn').addEventListener('click', function () {
            state.users.q = $('userSearch').value.trim();
            state.users.status = $('userStatusFilter').value;
            state.users.page = 1;
            loadUsers();
        });
        $('userSearch').addEventListener('keydown', function (event) {
            if (event.key === 'Enter') {
                event.preventDefault();
                $('userSearchBtn').click();
            }
        });
        $('userPrevBtn').addEventListener('click', function () {
            if (state.users.page > 1) {
                state.users.page -= 1;
                loadUsers();
            }
        });
        $('userNextBtn').addEventListener('click', function () {
            state.users.page += 1;
            loadUsers();
        });
        $('userTableBody').addEventListener('click', onUserAction);
        $('userSaveBtn').addEventListener('click', saveUser);
        $('userCancelBtn').addEventListener('click', function () {
            $('userModal').hidden = true;
        });
        $('userCloseBtn').addEventListener('click', function () {
            $('userModal').hidden = true;
        });

        $('settingsForm').addEventListener('submit', saveSettings);
        $('settingsReloadBtn').addEventListener('click', loadSettings);
        $('addStatBtn').addEventListener('click', function () {
            $('statsRows').insertAdjacentHTML('beforeend', statRowHtml({ value: '', label: '' }));
        });
        $('addFaqBtn').addEventListener('click', function () {
            $('faqRows').insertAdjacentHTML('beforeend', faqRowHtml({ q: '', a: '' }));
        });
        $('settingsForm').addEventListener('click', function (event) {
            var button = event.target.closest ? event.target.closest('button[data-remove]') : null;
            if (!button) return;
            var row = button.closest('[data-row]');
            if (row) row.remove();
        });

        $('reloadResetsBtn').addEventListener('click', loadResetRequests);
        $('resetReqTable').addEventListener('click', onResetAction);
        $('adminPwForm').addEventListener('submit', changeAdminPassword);
        $('reloadAuditBtn').addEventListener('click', loadAudit);

        document.addEventListener('keydown', function (event) {
            if (event.key === 'Escape') {
                if (!$('itemModal').hidden) closeItemModal();
                if (!$('userModal').hidden) $('userModal').hidden = true;
                if (!$('confirmModal').hidden) $('confirmCancel').click();
            }
        });
    }

    function init() {
        if (!api) {
            $('adminLogin').hidden = false;
            notify('adminLoginNotice', 'ارتباط با سرور برقرار نشد؛ صفحه را دوباره باز کن.', 'error');
            return;
        }
        bind();
        applyCapabilities();

        var wanted = (window.location.hash || '').replace('#', '');
        if (['overview', 'content', 'users', 'settings', 'security'].indexOf(wanted) !== -1) {
            selectTab(wanted);
        }

        api.onUserChange(function (user) {
            if (user && user.role === 'admin') {
                if ($('adminDash').hidden) showDash(user);
            } else if (api.isLoaded) {
                showLogin();
                if (user) notify('adminLoginNotice', 'این حساب دسترسی مدیریت ندارد.', 'error');
            }
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
