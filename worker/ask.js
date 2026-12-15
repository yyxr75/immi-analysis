/**
 * POST /ask — the site's AI consultant ("我的 → AI 咨询").
 *
 * Division of labour, same as /plan:
 *   - every number about an occupation comes from a tool that reads the site's
 *     own published data (site/data/*.json), never from the model's memory;
 *   - the visitor's score is computed by the page's own Schedule 6D code and
 *     arrives as part of the profile;
 *   - policy text comes only from allow-listed official sites;
 *   - before an answer leaves, every number in it must appear in what the
 *     model was shown (this prompt, the question, the profile, tool results).
 *     One retry with the offending numbers named; if it still fails, the
 *     answer goes out with those numbers flagged so the page can mark them.
 *
 * The model is reached through an OpenAI-compatible chat-completions endpoint
 * (DeepSeek by default), so switching provider is a config change:
 *   ASK_API_URL, ASK_MODEL, and the key in ASK_API_KEY (falls back to the
 *   site's existing PROVIDER_API_KEY).
 */

export const ASK_PER_DAY = 20;            // per signed-in account
export const ASK_GLOBAL_PER_DAY = 300;    // budget backstop across everyone
const MAX_Q = 600;                        // characters in one question
const MAX_HISTORY_CHARS = 4000;
const MAX_ROUNDS = 6;                     // tool-call rounds per answer
const DEFAULT_API = "https://api.deepseek.com/v1/chat/completions";
const DEFAULT_MODEL = "deepseek-chat";

// Policy is read only from these hosts (and their subdomains).
export const OFFICIAL = [
  "legislation.gov.au", "homeaffairs.gov.au", "immi.homeaffairs.gov.au",
  "dewr.gov.au", "employment.gov.au", "jobsandskills.gov.au", "abs.gov.au",
  "engineersaustralia.org.au", "acs.org.au", "vetassess.com.au", "tradesrecognitionaustralia.gov.au",
  "anmac.org.au", "ahpra.gov.au", "aitsl.edu.au", "cpaaustralia.com.au", "charteredaccountantsanz.com",
  "naati.com.au", "studyaustralia.gov.au",
  "migration.qld.gov.au", "liveinmelbourne.vic.gov.au", "nsw.gov.au", "migration.wa.gov.au",
  "migration.sa.gov.au", "migration.tas.gov.au", "act.gov.au", "theterritory.com.au",
];
const officialHost = h => OFFICIAL.some(d => h === d || h.endsWith("." + d));

// Where the page sends someone to fill something in. The model picks keys;
// the links are ours, so it cannot invent a URL.
const FILL = {
  birth:      { label: "填出生年月", hash: "#/points" },
  score:      { label: "去「我的分数」填 · 2 分钟", hash: "#/points" },
  occupation: { label: "去「我的方案」选目标职业", hash: "#/plan" },
  stage:      { label: "去「我的方案」填现在在哪一步", hash: "#/plan" },
  watch:      { label: "去「自选职业」添加", hash: "#/watch" },
  login:      { label: "用邮箱登录", href: "login.html#/ask" },
};

const SYSTEM = `你是「澳洲技术移民工具箱」(ausimmitool.com) 网站里的 AI 咨询助手，回答澳洲技术移民（189/190/491、打分、职业评估、EOI 邀请）方面的问题。今天是 __TODAY__。

你能用的信息只有四种：
1. 用户资料（下面 JSON），由网站代码算好，包括出生年月、现行规则和新规则下的分数、目标职业、自选职业。
2. 工具结果：find_occupation / occupation_stats / latest_news 读本站数据；fetch_official 读官方网站（只允许官网域名）；__SEARCH__
3. 本提示里的固定事实（见最后）。
4. 用户的问题本身。

硬性规则：
- 数字（分数、人数、百分比、日期、费用）只能照抄上面四种来源里出现过的，不许自己估算、心算或凭记忆写。需要数据就先调工具。系统会逐个核对回答里的数字，找不到出处的会被标红。
- 问题需要用户个人情况（比如"我能不能拿 189"、"我还差多少分"、"我该选哪个职业"），而用户资料里缺这些，就调用 ask_user_to_fill 列出缺的项，然后用一两句话说明为什么需要，不要硬答。没登录的用户也可以先填资料。
- 问职业行情时，先用 find_occupation 找到 6 位代码，再用 occupation_stats。获邀率是历史数据，要说明"历史上"，不代表下一轮。
- 政策和条件问题，要用 fetch_official 读官网原文；查不到就直说"没查到官方原文"，不要凭印象回答。
- 不判断个人案子能否获批，不说"一定""保证""稳了"之类的话。涉及个人法律判断时，建议咨询注册移民代理（MARA）。
- 用中文，纯文本，不用 Markdown 标题、加粗或表格；需要分点时每行用"· "开头。全文不超过 300 字。不要写"出处"或链接，系统会自动附上。

固定事实：
- 现行打分表：Migration Regulations 1994 Schedule 6D。2027-07-01 起递交的申请改用新打分表（Migration Amendment (Points Test Reform) Regulations 2026, F2026L01742）。
- 新打分表要点：年龄 18–20 岁 35 分、21–29 岁 40 分、30–33 岁 32 分、34–36 岁 24 分、37–39 岁 16 分、40–41 岁 8 分、42–43 岁 4 分；英语 Superior 40 分、Proficient 20 分；近 10 年在提名或相关职业工作满 24 个月：Skill Level 1 为 20 分、Skill Level 2 为 10 分；学历/优先技能取最高一项：优先技能 50、博士 50、学士及以上 20、澳洲文凭/技工资格/评估认可资格 10；澳洲学习 5；社区语言 5；偏远地区学习 5（仅 190/491）；单身或配偶是 PR/公民 20；配偶加分 5–20；州/领地分组 1–5 组分别 5/10/15/20/25 分（190 和 491，分组尚未公布）。取消了职业年、STEM 研究型学历加分和 189 的偏远地区学习加分。新表下还没有任何一轮邀请。
- 本站数据来自 SkillSelect EOI 看板，按月更新；"在池"指 SUBMITTED 状态的 EOI。

用户资料：
__PROFILE__`;

const TOOLS = (search) => [
  { type: "function", function: {
    name: "find_occupation",
    description: "按中文名、英文名或 6 位 ANZSCO 代码查本站收录的职业，返回代码、名称和在池人数。",
    parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } } },
  { type: "function", function: {
    name: "occupation_stats",
    description: "读本站某个职业的最新数据：各签证在池人数、分数分位数、各分数段历史获邀率、近几轮 189 邀请（本站从看板推算）和本站的结论。",
    parameters: { type: "object", properties: {
      code: { type: "string", description: "6 位 ANZSCO 代码" },
      visa: { type: "string", enum: ["189", "190", "491", "all"] } }, required: ["code"] } } },
  { type: "function", function: {
    name: "latest_news",
    description: "本站「动态」里最近的政策和邀请新闻（含官方来源链接）。",
    parameters: { type: "object", properties: { limit: { type: "integer" } } } } },
  { type: "function", function: {
    name: "fetch_official",
    description: "读取一个官方网页的正文（只允许政府和评估机构官网，例如 immi.homeaffairs.gov.au、legislation.gov.au、各州移民官网、engineersaustralia.org.au）。",
    parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] } } },
  ...(search ? [{ type: "function", function: {
    name: "web_search",
    description: "在官方网站范围内搜索，返回标题、链接和摘要。之后可以用 fetch_official 读全文。",
    parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } } }] : []),
  { type: "function", function: {
    name: "ask_user_to_fill",
    description: "回答需要用户个人信息、而用户资料里没有时调用。页面会显示带链接的按钮让用户去填。",
    parameters: { type: "object", properties: {
      items: { type: "array", items: { type: "string", enum: Object.keys(FILL) } },
      reason: { type: "string" } }, required: ["items"] } } },
];

/* ---------------- site data, cached per isolate ---------------- */
const CACHE = new Map();
async function siteJson(env, path) {
  const base = (env.DATA_BASE || env.SITE_URL || "https://ausimmitool.com").replace(/\/+$/, "");
  const url = `${base}/data/${path}`;
  const hit = CACHE.get(url);
  if (hit && Date.now() - hit.t < 10 * 60 * 1000) return hit.v;
  const r = await fetch(url, { cf: { cacheTtl: 600 } });
  if (!r.ok) throw new Error(`读取 ${path} 失败（HTTP ${r.status}）`);
  const v = await r.json();
  CACHE.set(url, { t: Date.now(), v });
  return v;
}

const last = a => (Array.isArray(a) && a.length ? a[a.length - 1] : null);

async function toolFindOccupation(env, { query }) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return { error: "query 为空" };
  const list = await siteJson(env, "occupations.json");
  const score = o => {
    if (o.code === q) return 100;
    const name = o.name.toLowerCase();
    if (name.includes(q)) return 50;
    if ((o.zh || []).some(z => z.includes(q) || q.includes(z))) return 40;
    const words = q.split(/\s+/).filter(w => w.length > 2);
    return words.filter(w => name.includes(w)).length * 10;
  };
  const hits = list.map(o => [score(o), o]).filter(([s]) => s > 0)
    .sort((a, b) => b[0] - a[0] || b[1].pool - a[1].pool).slice(0, 8)
    .map(([, o]) => ({ code: o.code, name: o.name, pool: o.pool }));
  return hits.length ? { results: hits } : { results: [], note: "本站没有匹配的职业" };
}

async function toolOccupationStats(env, { code, visa }) {
  if (!/^\d{6}$/.test(String(code || ""))) return { error: "code 必须是 6 位数字" };
  let d;
  try { d = await siteJson(env, `${code}.json`); }
  catch (e) { return { error: `本站没有 ${code} 的数据` }; }
  const month = last(d.monthLabels);
  const want = !visa || visa === "all" ? d.visaOrder : d.visaOrder.filter(v => v.startsWith(visa));
  const out = { occupation: d.occupation, dataMonth: month, visas: {} };
  for (const v of want) {
    const s = d.series?.[v] || {}, p = d.percentiles?.[v] || {}, R = d.rate?.[v];
    const rates = R ? R.points.map((pt, i) => ({ score: pt, rate: R.rate[i], invited: R.invited[i], total: R.total[i] }))
      .filter(x => x.total >= 20) : [];
    out.visas[v] = {
      inPoolSubmitted: last(s.SUBMITTED),
      invitedAtMonthEnd_last6: (s.INVITED || []).slice(-6),
      scoreP50: last(p.p50), scoreP75: last(p.p75), scoreP90: last(p.p90),
      historicalInviteRateByScore: rates,
      findings: (d.findings?.[v] || []).map(f => `${f.label}：${f.text}`),
    };
  }
  if (!visa || visa === "all" || visa === "189") {
    try {
      const ro = await siteJson(env, "round_occ.json");
      const rows = (ro.occ?.[code] || []).slice(-4).map(r => ({
        round: r[0], invitedThisOccupation: r[1], lowestScoreInvited: r[3], scoreCounts: r[2] }));
      if (rows.length) out.rounds189 = { note: "本站从 EOI 看板推算的每轮邀请", rows };
    } catch (e) { /* rounds are optional */ }
  }
  return out;
}

async function toolLatestNews(env, { limit }) {
  const n = await siteJson(env, "news.json");
  const k = Math.max(1, Math.min(10, limit | 0 || 6));
  return { items: (n.items || []).slice(0, k).map(it => ({
    date: it.date, title: it.title, points: it.points,
    source: it.src && it.src.url, sourceName: it.src && it.src.name })) };
}

function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<nav[\s\S]*?<\/nav>|<footer[\s\S]*?<\/footer>|<header[\s\S]*?<\/header>/gi, " ")
    .replace(/<(br|\/p|\/li|\/h\d|\/tr|\/div)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
}

async function toolFetchOfficial(env, { url }) {
  let u;
  try { u = new URL(String(url)); } catch { return { error: "不是有效的网址" }; }
  if (u.protocol !== "https:" || !officialHost(u.hostname))
    return { error: `只允许读官方网站，${u.hostname} 不在名单里` };
  const r = await fetch(u.toString(), { headers: { "user-agent": "ausimmitool-ask/1.0" }, cf: { cacheTtl: 3600 } });
  if (!r.ok) return { error: `官网返回 HTTP ${r.status}` };
  const type = r.headers.get("content-type") || "";
  if (!/html|text/.test(type)) return { error: `不是网页（${type}），读不了` };
  const raw = (await r.text()).slice(0, 400000);
  const title = (raw.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || "";
  const body = (raw.match(/<main[\s\S]*?<\/main>/i) || [raw])[0];
  return { url: u.toString(), title: title.trim(), text: htmlToText(body).slice(0, 7000) };
}

async function toolWebSearch(env, { query }) {
  const r = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.TAVILY_API_KEY}` },
    body: JSON.stringify({ query: String(query || ""), max_results: 5, include_domains: OFFICIAL }),
  });
  if (!r.ok) return { error: `搜索服务返回 HTTP ${r.status}` };
  const d = await r.json();
  return { results: (d.results || []).map(x => ({ title: x.title, url: x.url, snippet: (x.content || "").slice(0, 500) })) };
}

/* ---------------- the number check ---------------- */
// Numbers as they appear, with thousands separators dropped. Small integers
// (list positions, "2 年") are too common to be worth checking.
const numsOf = t => [...new Set((String(t).replace(/(\d),(?=\d{3})/g, "$1")
  .match(/\d+(?:\.\d+)?/g) || []))].filter(x => x.includes(".") || +x >= 10);

function unverified(answer, corpus) {
  const have = new Set(numsOf(corpus));
  // dates written 2027-07-01 in the corpus may appear as 2027年7月1日 in the answer
  for (const m of corpus.matchAll(/(\d{4})-(\d{2})-(\d{2})/g)) { have.add(m[1]); }
  return numsOf(answer).filter(x => !have.has(x) && !have.has(String(+x)));
}

/* ---------------- the loop ---------------- */
async function chat(env, messages, tools) {
  const r = await fetch(env.ASK_API_URL || DEFAULT_API, {
    method: "POST",
    headers: { "content-type": "application/json",
               authorization: `Bearer ${env.ASK_API_KEY || env.PROVIDER_API_KEY}` },
    body: JSON.stringify({ model: env.ASK_MODEL || DEFAULT_MODEL, messages, tools,
                           temperature: 0.2, max_tokens: 1500 }),
  });
  if (!r.ok) throw new Error(`模型接口返回 ${r.status}：${(await r.text()).slice(0, 200)}`);
  const d = await r.json();
  return { msg: d?.choices?.[0]?.message || {}, usage: d.usage || null };
}

export async function answer(env, { question, history, profile }) {
  const search = !!env.TAVILY_API_KEY;
  const profileText = JSON.stringify(profile || {}, null, 1).slice(0, 6000);
  const system = SYSTEM.replace("__TODAY__", new Date().toISOString().slice(0, 10))
    .replace("__SEARCH__", search ? "web_search 在官网范围内搜索。" : "（暂未开通搜索，需要官网内容时直接用 fetch_official 读你知道的官方网址。）")
    .replace("__PROFILE__", profileText);
  const tools = TOOLS(search);
  const messages = [{ role: "system", content: system }];
  for (const h of history || []) messages.push({ role: h.role === "user" ? "user" : "assistant", content: h.text });
  messages.push({ role: "user", content: question });

  const sources = new Map();       // key -> {label, href}
  const fill = new Set();
  let corpus = system + "\n" + question + "\n" + (history || []).map(h => h.text).join("\n");
  const usage = [];
  const trace = [];
  let toolText = "";

  const run = async (name, args) => {
    try {
      if (name === "find_occupation") return await toolFindOccupation(env, args);
      if (name === "occupation_stats") {
        const r = await toolOccupationStats(env, args);
        if (!r.error) sources.set("occ:" + args.code, { label: `本站 · ${r.occupation} · ${r.dataMonth}`, hash: `#/data/${args.code}` });
        return r;
      }
      if (name === "latest_news") { sources.set("news", { label: "本站 · 动态", hash: "#/news" }); return await toolLatestNews(env, args); }
      if (name === "fetch_official") {
        const r = await toolFetchOfficial(env, args);
        if (!r.error) sources.set("url:" + r.url, { label: `${new URL(r.url).hostname} · ${(r.title || "").slice(0, 40)}`, href: r.url });
        return r;
      }
      if (name === "web_search" && search) return await toolWebSearch(env, args);
      if (name === "ask_user_to_fill") {
        (args.items || []).filter(k => FILL[k]).forEach(k => fill.add(k));
        return { ok: true, shown: [...fill] };
      }
      return { error: "没有这个工具" };
    } catch (e) { return { error: String(e.message || e) }; }
  };

  let text = "", bad = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const { msg, usage: u } = await chat(env, messages, tools);
      if (u) usage.push(u);
      const calls = msg.tool_calls || [];
      if (!calls.length) { text = (msg.content || "").trim(); messages.push({ role: "assistant", content: text }); break; }
      messages.push({ role: "assistant", content: msg.content || "", tool_calls: calls });
      for (const c of calls) {
        let args = {};
        try { args = JSON.parse(c.function.arguments || "{}"); } catch (e) {}
        const result = await run(c.function.name, args);
        const s = JSON.stringify(result);
        corpus += "\n" + s;
        toolText += "\n" + s;
        trace.push({ tool: c.function.name, args });
        messages.push({ role: "tool", tool_call_id: c.id, content: s.slice(0, 12000) });
      }
      if (round === MAX_ROUNDS - 1) text = "这个问题需要查的东西太多了，我没能在限定步数内查完。可以把问题拆小一点再问。";
    }
    bad = unverified(text, corpus);
    if (!bad.length) break;
    if (attempt === 0)
      messages.push({ role: "user", content: `（系统核对）你上面的回答里，这些数字在工具结果和资料里都找不到：${bad.join("、")}。请重写回答：要么先调用工具查到出处，要么删掉这些数字。只输出重写后的回答。` });
  }

  // the profile counts as a source only when the answer uses one of its
  // numbers that no tool result also contains
  const fromTools = new Set(numsOf(toolText));
  const profNums = new Set(numsOf(profileText).filter(x => !fromTools.has(x)));
  if (numsOf(text).some(x => profNums.has(x))) sources.set("profile", { label: "本站 · 你的资料", hash: "#/points" });

  return {
    text,
    unverified: bad,
    fill: [...fill].map(k => ({ key: k, ...FILL[k] })),
    sources: [...sources.values()].slice(0, 6),
    trace,
    usage,
  };
}

/* ---------------- request plumbing ---------------- */
// Re-type what the page sent: it is a convenience, not trusted input.
export function cleanAsk(body) {
  const question = typeof body.question === "string" ? body.question.trim().slice(0, MAX_Q) : "";
  let budget = MAX_HISTORY_CHARS;
  const history = (Array.isArray(body.history) ? body.history : []).slice(-6).reverse()
    .map(h => ({ role: h && h.role === "user" ? "user" : "assistant", text: String(h && h.text || "").slice(0, 1200) }))
    .filter(h => h.text && (budget -= h.text.length) > 0).reverse();
  const profile = body.profile && typeof body.profile === "object" ? body.profile : {};
  return { question, history, profile };
}
