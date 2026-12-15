/**
 * Signed-in users, for the operator's own analysis.
 *
 *   user:<sub>              {email, since, lastSeen, days, logins}  (same in metadata)
 *   snap:<sub>              {at, profile}   the latest profile summary the page sent
 *   use:<sub>:<YYYY-MM-DD>  {tag: count}    feature use that day (same in metadata)
 *   qlog:<iso>:<id>         one AI 咨询 question: who, what, the answer, how it was built
 *
 * <sub> is the account's HMAC (auth.js emailKey), same as acct: and prefs:.
 * KV writes are the scarce thing on this plan, so a user record is rewritten
 * at most once a day unless they sign in, a snapshot only when it changed,
 * and usage arrives batched from the page.
 *
 * Read it back with POST /admin/export (ADMIN_TOKEN) or scripts/users.sh.
 */

export const QLOG_TTL = 365 * 86400;
const USE_TTL = 400 * 86400;
const SNAP_MAX = 4000;

const meta = u => ({ e: u.email, s: u.since, l: u.lastSeen, d: u.days, n: u.logins });

/** Note that this account was here. login:true on a code redeem. */
export async function seen(env, p, { login = false } = {}) {
  if (!p || !p.sub || p.sub === "dev") return;
  const key = "user:" + p.sub;
  const raw = await env.RATE.get(key);
  const now = new Date().toISOString();
  const u = raw ? JSON.parse(raw)
    : { email: p.eml || null, since: now, lastSeen: null, days: 0, logins: 0 };
  const newDay = !u.lastSeen || u.lastSeen.slice(0, 10) !== now.slice(0, 10);
  if (!login && !newDay && u.email) return;
  if (p.eml) u.email = p.eml;
  if (newDay) u.days += 1;
  if (login) u.logins += 1;
  u.lastSeen = now;
  await env.RATE.put(key, JSON.stringify(u), { metadata: meta(u) });
}

/** Keep the latest profile summary, if it is a real one and it changed. */
export async function snapshot(env, sub, profile) {
  if (!sub || sub === "dev" || !profile || typeof profile !== "object") return;
  if (!("现行规则分数" in profile || "出生年月" in profile || "目标职业" in profile)) return;
  const s = JSON.stringify(profile);
  if (s.length > SNAP_MAX) return;
  const key = "snap:" + sub;
  const old = await env.RATE.get(key);
  if (old && JSON.stringify(JSON.parse(old).profile) === s) return;
  await env.RATE.put(key, JSON.stringify({ at: new Date().toISOString(), profile }));
}

/** Add a batch of {tag: n} to today's counts for this account. */
export async function addUse(env, sub, uses) {
  if (!sub || sub === "dev" || !uses || typeof uses !== "object") return;
  const add = {};
  for (const [k, v] of Object.entries(uses).slice(0, 30)) {
    const tag = String(k).replace(/[^\w-]/g, "").slice(0, 24);
    const n = Math.max(0, Math.min(500, Math.round(+v || 0)));
    if (tag && n) add[tag] = n;
  }
  if (!Object.keys(add).length) return;
  const key = `use:${sub}:${new Date().toISOString().slice(0, 10)}`;
  const raw = await env.RATE.get(key);
  const cur = raw ? JSON.parse(raw) : {};
  for (const [k, n] of Object.entries(add)) cur[k] = (cur[k] || 0) + n;
  const m = JSON.stringify(cur).length < 900 ? cur : {};
  await env.RATE.put(key, JSON.stringify(cur), { expirationTtl: USE_TTL, metadata: m });
}

/** One AI 咨询 exchange. */
export async function logAsk(env, p, q, out, ms, error) {
  if (!p || p.sub === "dev") return;
  const at = new Date().toISOString();
  const rec = {
    at, email: p.eml || null, sub: p.sub, ms,
    question: q.question, history: q.history.length,
    profileShared: !("说明" in (q.profile || {})),
    answer: out ? out.text : null,
    unverified: out ? out.unverified : null,
    fill: out ? out.fill : null,
    sources: out ? (out.sources || []).map(s => s.label) : null,
    tools: out ? (out.trace || []).map(t => t.tool) : null,
    usage: out ? out.usage : null,
    error: error || null,
  };
  await env.RATE.put(`qlog:${at}:${crypto.randomUUID().slice(0, 8)}`, JSON.stringify(rec), {
    expirationTtl: QLOG_TTL,
    metadata: { at, e: rec.email, q: String(q.question).slice(0, 60), bad: (rec.unverified || []).length, err: !!error },
  });
}

/**
 * Operator export, one page at a time: {kind, cursor}.
 * users / usage come from list metadata alone; snaps / asks read each value,
 * so their pages are kept small enough to stay under the per-request KV cap.
 */
export async function exportPage(env, body) {
  const kinds = { users: ["user:", 1000, false], usage: ["use:", 1000, false],
                  snaps: ["snap:", 100, true], asks: ["qlog:", 100, true] };
  const k = kinds[body.kind];
  if (!k) return { error: "kind must be users | usage | snaps | asks" };
  const [prefix, limit, values] = k;
  const l = await env.RATE.list({ prefix, limit, cursor: body.cursor || undefined });
  const rows = await Promise.all(l.keys.map(async key => {
    const row = { key: key.name };
    if (!values) return { ...row, ...(key.metadata || {}) };
    const raw = await env.RATE.get(key.name);
    return raw ? { ...row, ...JSON.parse(raw) } : null;
  }));
  return { ok: true, kind: body.kind, rows: rows.filter(Boolean),
           cursor: l.list_complete ? null : l.cursor };
}
