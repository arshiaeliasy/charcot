/* ØªÙˆÙ„ÛŒØ¯ ÙØ§ÛŒÙ„ Ø¨Ø°Ø± Ù…Ø­ØªÙˆØ§ Ø¨Ø±Ø§ÛŒ Supabase Ø§Ø² Ø¯ÛŒØªØ§Ø¨ÛŒØ³ Ù…Ø­Ù„ÛŒ */
import fs from 'node:fs';
import { openDatabase } from '../server/db.mjs';

const db = openDatabase();

const pages = db
    .prepare('SELECT slug, title, description, sort_order, status FROM pages ORDER BY sort_order')
    .all();

const items = db
    .prepare(
        `SELECT page_slug, item_key, kind, level, ordinal, title, icon, subtitle, body_html,
                sort_order, status, origin, edited
           FROM items ORDER BY page_slug, sort_order, id`
    )
    .all()
    .map((row) => ({
        ...row,
        // در SQLite این ستون ۰/۱ است، ولی در Supabase نوع boolean است
        edited: row.edited === 1 || row.edited === true,
    }));

const settings = db.prepare('SELECT key, value FROM settings').all().map((row) => ({
    key: row.key,
    value: JSON.parse(row.value),
}));

const out = {
    app: 'charcot',
    version: 1,
    generated_at: new Date().toISOString(),
    pages,
    items,
    settings,
};

fs.mkdirSync('supabase', { recursive: true });
fs.writeFileSync('supabase/seed-content.json', JSON.stringify(out), 'utf8');
const size = fs.statSync('supabase/seed-content.json').size;
console.log(
    `seed-content.json Ø³Ø§Ø®ØªÙ‡ Ø´Ø¯: ${pages.length} ØµÙØ­Ù‡ØŒ ${items.length} Ù…Ø·Ù„Ø¨ØŒ ${settings.length} ØªÙ†Ø¸ÛŒÙ…Ø§Øª â€” ${(size / 1024).toFixed(1)} Ú©ÛŒÙ„ÙˆØ¨Ø§ÛŒØª`
);
db.close();
