// ระบบตารางอันดับรวม Top 10 ของเกมกำจัดหนู (Cloudflare Worker + D1)
//   GET  /top     -> ตาราง Top 10
//   POST /start   -> ออกตั๋วเล่นเกม 1 ใบ (เรียกตอนกดเริ่มเกม)
//   POST /submit  -> ส่งชื่อ + คะแนน พร้อมตั๋ว (หลังเล่นจบ)

const ORIGINS = [
  'https://jyocryptocorp-cmd.github.io', // เว็บจริง
  'http://127.0.0.1:8766',               // ทดสอบในคอม
  'http://192.168.1.100:8765',           // เว็บชั่วคราวในบ้าน
];
const TOP_N = 10;
const MIN_PLAY_MS = 85000;       // ต้องเล่นอย่างน้อยเท่านี้ (เผื่อเน็ตช้า)
const TICKET_TTL_MS = 30 * 60000; // ตั๋วใช้ได้ 30 นาทีหลังกดเริ่ม
const MAX_SCORE = 4500000;       // จำลองผู้เล่นทุบไม่พลาดเลยได้ราว 2.6 ล้าน + ฉากบอส 4 ตัว (200,000 + โบนัส 1,000,000) เผื่อไว้
const STEP = 5000;               // คะแนนทุกตัวเป็นทวีคูณ 5,000
const STARTS_PER_10MIN = 30;     // กันยิงขอตั๋วรัวๆ
const NAME_MAX = 10;
// คำหยาบ: ใส่เฉพาะคำที่ไม่ไปตรงกับคำสุภาพ (เช่น ไม่ใส่ "สัด" เพราะชน "สัดส่วน")
const BAD = ['ควย', 'เหี้ย', 'สัส', 'เย็ด', 'แตด', 'fuck', 'shit', 'bitch', 'cunt', 'pussy'];

const json = (data, status, cors) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...cors },
});

function corsFor(req) {
  const o = req.headers.get('origin') || '';
  if (!ORIGINS.includes(o)) return {};
  return { 'access-control-allow-origin': o, 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400', vary: 'origin' };
}

async function who(req, env) {
  const ip = req.headers.get('cf-connecting-ip') || 'unknown';
  const data = new TextEncoder().encode((env.SALT || 'kamjatnu') + '|' + ip);
  const h = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(h)].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join('');
}

function cleanName(raw) {
  let n = String(raw ?? '').normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁯﻿]/g, '').replace(/\s+/g, ' ').trim();
  n = [...n].slice(0, NAME_MAX).join('');
  const low = n.toLowerCase().replace(/[\s._\-*]/g, '');
  if (BAD.some(w => low.includes(w))) return 'ชื่อไม่เหมาะสม';
  return n || 'ไม่ระบุชื่อ';
}

async function topList(env) {
  const { results } = await env.DB.prepare('SELECT id, name, score FROM scores ORDER BY score DESC, created ASC LIMIT ?').bind(TOP_N).all();
  return results.map(r => ({ id: r.id, n: r.name, s: r.score }));
}

export default {
  async fetch(req, env) {
    const cors = corsFor(req);
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    try {
      if (req.method === 'GET' && url.pathname === '/top') {
        return json({ top: await topList(env) }, 200, cors);
      }

      if (req.method === 'POST' && url.pathname === '/start') {
        const now = Date.now(), w = await who(req, env);
        const c = await env.DB.prepare('SELECT COUNT(*) AS n FROM plays WHERE who = ? AND created > ?').bind(w, now - 600000).first();
        if (c && c.n >= STARTS_PER_10MIN) return json({ error: 'too_many' }, 429, cors);
        const token = crypto.randomUUID();
        await env.DB.batch([
          env.DB.prepare('DELETE FROM plays WHERE created < ?').bind(now - 86400000),
          env.DB.prepare('INSERT INTO plays (token, who, created) VALUES (?, ?, ?)').bind(token, w, now),
        ]);
        return json({ token }, 200, cors);
      }

      if (req.method === 'POST' && url.pathname === '/submit') {
        const body = await req.json().catch(() => ({}));
        const token = String(body.token || ''), score = Number(body.score);
        if (!Number.isInteger(score) || score <= 0 || score > MAX_SCORE || score % STEP) return json({ error: 'bad_score' }, 400, cors);
        const now = Date.now();
        const play = await env.DB.prepare('SELECT created, used FROM plays WHERE token = ?').bind(token).first();
        if (!play || play.used) return json({ error: 'bad_ticket' }, 400, cors);
        const age = now - play.created;
        const minPlay = Number(env.TEST_MIN_PLAY_MS) || MIN_PLAY_MS; // TEST_ ใช้เฉพาะตอนทดสอบในคอม (.dev.vars)
        if (age < minPlay || age > TICKET_TTL_MS) return json({ error: 'bad_time' }, 400, cors);
        const name = cleanName(body.name);
        const upd = await env.DB.prepare('UPDATE plays SET used = 1 WHERE token = ? AND used = 0').bind(token).run();
        if (!upd.meta || upd.meta.changes !== 1) return json({ error: 'bad_ticket' }, 400, cors);
        const ins = await env.DB.prepare('INSERT INTO scores (name, score, created) VALUES (?, ?, ?)').bind(name, score, now).run();
        return json({ id: ins.meta.last_row_id, name, top: await topList(env) }, 200, cors);
      }

      return json({ error: 'not_found' }, 404, cors);
    } catch (e) {
      return json({ error: 'server' }, 500, cors);
    }
  },
};
