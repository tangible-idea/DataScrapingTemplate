import { MODEL, QUESTION, VERSION } from './question.js';

const MAX_BATCH = 8; // 무료 플랜의 요청당 하위 요청 50개 제한 안에 들도록 유지
// 로그인 없이 쓰는 서버라 확장에서 온 요청만 받는다. (Origin은 위조할 수 있으므로 실제 방어는 아래 하루 한도)
const isExt = (o) => /^chrome-extension:\/\/[a-p]{32}$/.test(o || '');
const cors = (origin) => ({
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
  Vary: 'Origin',
});
const json = (data, status = 200) => Response.json(data, { status });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clean = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 120) : '');
const today = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); // 한국 날짜

async function sha256(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

// IP는 원문 대신 날짜와 비밀값을 섞은 해시로만 남긴다 (IPv6는 /64 단위)
async function visitor(req, env) {
  const ip = req.headers.get('cf-connecting-ip') || 'unknown';
  const net = ip.includes(':') ? ip.split('::')[0].split(':').slice(0, 4).join(':') : ip;
  return sha256(`${env.JEV_KEY}|${today()}|${net}`);
}

// 한도 안이면 사용량을 먼저 올리고 true. 한 문장으로 처리해 동시 요청에도 한도를 넘지 않는다
async function reserve(env, hash, n, limit) {
  const row = await env.DB.prepare(
    `INSERT INTO usage (hash, day, n) SELECT ?1, ?2, ?3 WHERE ?3 <= ?4
     ON CONFLICT (hash, day) DO UPDATE SET n = n + ?3 WHERE n + ?3 <= ?4
     RETURNING n`
  ).bind(hash, today(), n, limit).first();
  return !!row;
}

async function askJev(env, merchant) {
  for (let t = 0; ; t++) {
    const res = await fetch(env.JEV_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.JEV_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: MODEL, state: { merchant }, questions: { category: QUESTION } }),
      signal: AbortSignal.timeout(15000),
    });
    if ((res.status === 429 || res.status === 529) && t < 2) {
      await res.body?.cancel();
      await sleep(Math.min(+res.headers.get('retry-after') || 2 ** t, 5) * 1000);
      continue;
    }
    if (!res.ok) throw new Error(`JEV ${res.status}`);
    const a = (await res.json()).answers?.category;
    const p = a?.probabilities?.[a.choice];
    if (!Object.hasOwn(QUESTION.criteria, a?.choice ?? '') || typeof p !== 'number') throw new Error('JEV 응답 형식 오류');
    return { category: a.choice, p };
  }
}

async function classify(req, env, ctx) {
  let body;
  try { body = await req.json(); } catch { return json({ error: '잘못된 요청입니다' }, 400); }
  const list = body?.merchants;
  if (!Array.isArray(list) || !list.length || list.length > MAX_BATCH) return json({ error: '잘못된 요청입니다' }, 400);
  // 이 세 필드 외에는 무엇이 와도 버린다
  const items = await Promise.all(
    list.map(async (m) => {
      const merchant = { name: clean(m?.name), sector: clean(m?.sector), industry: clean(m?.industry) };
      return { merchant, key: await sha256(`${VERSION}|${JSON.stringify(merchant)}`) };
    })
  );
  if (items.some((x) => !x.merchant.name)) return json({ error: '가맹점명이 없습니다' }, 400);

  const { results } = await env.DB.prepare(
    `SELECT key, category, p FROM results WHERE key IN (${items.map(() => '?').join(',')})`
  ).bind(...items.map((x) => x.key)).all();
  const done = new Map(results.map((r) => [r.key, { category: r.category, p: r.p }]));
  const todo = [...new Map(items.filter((x) => !done.has(x.key)).map((x) => [x.key, x])).values()];

  if (todo.length) {
    if (!(await reserve(env, await visitor(req, env), todo.length, +env.DAILY_PER_IP))) return json({ error: '오늘 이용 한도를 다 썼습니다' }, 429);
    if (!(await reserve(env, '*', todo.length, +env.DAILY_TOTAL))) return json({ error: '오늘 서비스 전체 한도를 다 썼습니다' }, 429);
    ctx.waitUntil(env.DB.prepare('DELETE FROM usage WHERE day < ?').bind(today()).run());
    const fresh = [];
    await Promise.all(
      todo.map(async (x) => {
        try {
          const r = await askJev(env, x.merchant);
          done.set(x.key, r);
          fresh.push(env.DB.prepare('INSERT OR REPLACE INTO results (key, category, p) VALUES (?, ?, ?)').bind(x.key, r.category, r.p));
        } catch (e) {
          console.error('classify failed:', e.message); // 가맹점 정보는 로그에 남기지 않는다
          done.set(x.key, { error: '분류에 실패했습니다' });
        }
      })
    );
    if (fresh.length) await env.DB.batch(fresh);
  }
  return json({ results: items.map((x) => done.get(x.key)) });
}

export default {
  async fetch(req, env, ctx) {
    const origin = req.headers.get('origin');
    if (!isExt(origin)) return json({ error: 'forbidden' }, 403);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    let res;
    try {
      const ok = req.method === 'POST' && new URL(req.url).pathname === '/classify';
      res = ok ? await classify(req, env, ctx) : json({ error: 'not found' }, 404);
    } catch (e) {
      console.error(e);
      res = json({ error: '서버 오류' }, 500);
    }
    for (const [k, v] of Object.entries(cors(origin))) res.headers.set(k, v);
    return res;
  },
};
