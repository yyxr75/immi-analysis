/* ---------- 我的 → AI 咨询 ----------
   A chat box in front of the Worker's /ask. The page does the arithmetic it
   already knows how to do -- both points tables, from the visitor's own
   answers -- and sends the result as a profile, so the model never computes
   a score. The Worker answers from the site's data and official websites,
   checks every number against what it was shown, and says what the visitor
   still needs to fill in (as links this page renders, not URLs the model
   writes). Nothing here is stored server-side except feedback the visitor
   chooses to send. */
const ASK = { log: [], busy: false, signedIn: null, quota: null, booted: false };
const ASK_LOG_KEY = "immi.ask.log.v1";
const ASK_SHARE_KEY = "immi.ask.share";
// Local development talks to `wrangler dev`; the published page to the Worker.
// Always the live Worker, unless a local page opts into `wrangler dev` with
// localStorage["immi.ask.local"] = "1".
const ASK_URL = (() => {
  let local = false;
  try { local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && localStorage.getItem("immi.ask.local") === "1"; } catch (e) {}
  return local ? "http://localhost:8787" : (typeof PUBLIC_PROXY_URL === "string" ? PUBLIC_PROXY_URL : "");
})();
const askEsc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const $ask = id => document.getElementById(id);
const askLS = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };

(() => {
  const css = `
#view-ask .ask-grid { display:grid; grid-template-columns:1fr; gap:14px; align-items:start; }
@media (min-width:900px) { #view-ask .ask-grid { grid-template-columns:1fr 300px; } #view-ask .ask-side { order:2; } }
#view-ask .ask-main, #view-ask .ask-side { background:var(--surface); border:1px solid var(--hair); border-radius:12px; padding:17px 15px 15px; }
@media (min-width:700px) { #view-ask .ask-main { padding:20px 22px 18px; } }
#view-ask h2 { font-size:15.5px; margin:0 0 3px; font-weight:600; }
#view-ask .cap { font-size:12.5px; color:var(--ink2); margin:0 0 14px; }
.ask-log { display:flex; flex-direction:column; gap:14px; margin-bottom:12px; }
.ask-msg { display:flex; gap:10px; }
.ask-msg.me { justify-content:flex-end; }
.ask-bub { max-width:86%; padding:10px 13px; border-radius:12px; font-size:14px; line-height:1.7; overflow-wrap:anywhere; }
.ask-msg.me .ask-bub { background:var(--ink); color:var(--surface); border-bottom-right-radius:4px; white-space:pre-wrap; }
.ask-msg.ai .ask-bub { background:var(--plane); border:1px solid var(--hair); border-bottom-left-radius:4px; }
.ask-av { width:28px; height:28px; border-radius:8px; background:var(--acc-soft); color:var(--s1); font-size:11px; font-weight:700;
          display:flex; align-items:center; justify-content:center; flex:none; margin-top:2px; }
.ask-fill { list-style:none; padding:0; margin:9px 0 2px; display:flex; flex-direction:column; gap:7px; }
.ask-fill a, .ask-gate a { display:inline-block; font-size:12.5px; color:var(--s1); border:1px solid var(--hair); background:var(--surface);
          border-radius:7px; padding:4px 10px; text-decoration:none; }
.ask-srcs { display:flex; flex-wrap:wrap; gap:6px; margin-top:9px; }
.ask-srcs a { font-size:11.5px; color:var(--ink2); background:var(--surface); border:1px solid var(--hair); border-radius:6px; padding:2px 8px; text-decoration:none; }
.ask-ok { font-size:11.5px; color:var(--good); margin-top:7px; }
.ask-bad { font-size:12px; color:var(--bad); margin-top:7px; }
.ask-fb { display:flex; gap:6px; margin-top:6px; }
.ask-fb button { font:inherit; font-size:11.5px; color:var(--muted); background:var(--surface); border:1px solid var(--hair); border-radius:6px; padding:1px 8px; cursor:pointer; }
.ask-fb button[disabled] { opacity:.55; cursor:default; }
.ask-wait { color:var(--muted); font-size:13px; }
.ask-sugs { display:flex; flex-wrap:wrap; gap:7px; margin:2px 0 10px; }
.ask-sugs button { font:inherit; font-size:12.5px; color:var(--ink2); border:1px dashed var(--hair); border-radius:16px; padding:4px 11px; background:var(--plane); cursor:pointer; }
.ask-in { display:flex; gap:8px; border:1px solid var(--hair); border-radius:10px; padding:7px 7px 7px 11px; background:var(--plane); }
.ask-in textarea { flex:1; font:inherit; font-size:14px; border:0; background:transparent; color:var(--ink); resize:none; min-height:44px; outline:none; }
.ask-in button { font:inherit; font-size:13px; font-weight:600; background:var(--ink); color:var(--surface); border:0; border-radius:7px; padding:0 14px; cursor:pointer; }
.ask-in button[disabled] { opacity:.5; cursor:default; }
.ask-meta { display:flex; justify-content:space-between; gap:10px; font-size:11.5px; color:var(--muted); margin-top:6px; flex-wrap:wrap; }
.ask-meta button { font:inherit; font-size:11.5px; color:var(--muted); background:none; border:0; text-decoration:underline; cursor:pointer; padding:0; }
.ask-gate { border:1px dashed var(--hair); border-radius:10px; padding:14px; text-align:center; font-size:13px; color:var(--ink2); background:var(--plane); }
.ask-disc { font-size:11.5px; color:var(--muted); margin:12px 0 0; line-height:1.6; }
.ask-side summary { cursor:pointer; font-weight:600; font-size:14px; list-style:none; }
.ask-side summary::-webkit-details-marker { display:none; }
.ask-side summary small { font-weight:400; color:var(--muted); font-size:12px; margin-left:6px; }
.ask-bar { height:6px; border-radius:3px; background:var(--grid); margin:8px 0 4px; overflow:hidden; }
.ask-bar i { display:block; height:100%; background:var(--s3); }
.ask-prof { list-style:none; margin:6px 0 0; padding:0; }
.ask-prof li { display:grid; grid-template-columns:18px 1fr auto; gap:8px; align-items:start; padding:9px 0; border-top:1px solid var(--grid); font-size:13px; }
.ask-prof li:first-child { border-top:0; }
.ask-prof .y { color:var(--good); font-weight:700; } .ask-prof .n { color:var(--s2); font-weight:700; }
.ask-prof small { display:block; color:var(--muted); font-size:11.5px; }
.ask-prof a { font-size:12px; color:var(--s1); white-space:nowrap; }
.ask-share { display:flex; align-items:center; gap:8px; font-size:12px; color:var(--ink2); margin-top:10px; padding-top:10px; border-top:1px solid var(--grid); }
`;
  const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
})();

/* ---- the profile: computed here with the calculator's own code ---- */
function askProfile() {
  const birth = typeof birthGet === "function" ? birthGet() : "";
  const age = birth && typeof ageNow === "function" ? ageNow(birth) : null;
  const out = { 已登录: !!ASK.signedIn };
  const items = [];   // for the side panel

  out.出生年月 = birth || "未填";
  if (age != null) out.现在年龄 = age;
  items.push({ ok: !!birth, t: "出生年月", d: birth ? `${birth} · 现在 ${age} 岁` : "用来算年龄分", hash: "#/points" });

  // current table: the saved answers, run through calcBreakdown
  const saved = askLS(typeof CALC_KEY === "string" ? CALC_KEY : "immi.points.v1", {});
  const filled = Object.keys(saved).some(k => k !== "age" && (saved[k] | 0) > 0);
  let oldTotal = null, newBase = null;
  if (filled && typeof calcBreakdown === "function") {
    const prev = CALC; CALC = Object.assign({}, saved);
    if (age != null && typeof ageBand === "function") CALC.age = ageBand(age);
    try {
      const b = calcBreakdown(); oldTotal = b.total;
      out.现行规则分数 = { 说明: "Schedule 6D，2027-06-30 前递交的申请", "189": b.total, "190（含州担保5分）": b.total + 5,
        "491（含偏远担保15分）": b.total + 15, 明细: b.rows.filter(r => r.pts).map(r => `${r.label}：${r.text}，${r.pts}分`) };
    } finally { CALC = prev; }
  } else out.现行规则分数 = "未填";

  const c2 = askLS(typeof CALC2_KEY === "string" ? CALC2_KEY : "immi.points.v2", null);
  if (c2 && typeof calcBreakdownNew === "function") {
    const c = Object.assign({}, c2);
    if (birth && typeof ageOn === "function") c.age = ageBandNew(ageOn(birth, newAgeDay()));
    const b = calcBreakdownNew(c); newBase = b.base;
    const grp = b.group ? RULES_NEW.fields[8].options[b.group].v : null;
    out.新规则分数 = { 说明: "F2026L01742，2027-07-01 起递交的申请", "189": b.base,
      "190/491": grp != null ? b.base + b.state : `${b.base + b.regional + 5}–${b.base + b.regional + 25}（州分组未公布）`,
      明细: b.rows.filter(r => r.pts).map(r => `${r.label}：${r.text}，${r.pts}分`) };
  } else out.新规则分数 = "未填";
  items.push({ ok: filled, t: "我的分数",
    d: filled ? `现行 ${oldTotal} 分` + (newBase != null ? ` · 新规则 ${newBase} 分` : "") : "英语、学历、工作经验等", hash: "#/points" });

  const plan = askLS("immi.plan.v1", {});
  const occ = plan.pinned || (plan.door !== "new" ? plan.cur : null);
  const occCode = occ && typeof occ === "object" ? occ.code : occ;
  out.目标职业 = occCode ? String(occCode) : "未选";
  items.push({ ok: !!occCode, t: "目标职业", d: occCode ? String(occCode) : "在「我的方案」里固定一条路线", hash: "#/plan" });

  const stage = { new: "还没开始学", study: "在读或刚毕业", work: "工作了，想换赛道" }[plan.door];
  out.现在在哪一步 = stage || "未填";
  items.push({ ok: !!stage, t: "现在在哪一步", d: stage || "在读 / 毕业 / 工作，影响建议", hash: "#/plan" });

  const wt = askLS("immi.watch.v1", {});
  const list = Array.isArray(wt.list) ? wt.list.slice(0, 20) : [];
  out.自选职业 = list.length ? list : "未加";
  if (wt.visa) out.关注签证 = wt.visa;
  items.push({ ok: list.length > 0, t: "自选职业", d: list.length ? list.slice(0, 4).join("、") + (list.length > 4 ? " 等" : "") : "还没加", hash: "#/watch" });

  return { profile: out, items };
}

/* ---- talking to the Worker ---- */
function askHeaders() {
  const h = { "content-type": "application/json" };
  const a = typeof aiAuth === "function" ? aiAuth() : null;
  if (a && a.token) h.authorization = "Bearer " + a.token;
  return h;
}
async function askPost(path, body) {
  const r = await fetch(ASK_URL + path, { method: "POST", headers: askHeaders(), body: JSON.stringify(body) });
  let d = {};
  try { d = await r.json(); } catch (e) {}
  if (!r.ok) { const e = new Error(d.error || ("HTTP " + r.status)); e.data = d; e.status = r.status; throw e; }
  return d;
}
async function askPing() {
  if (!ASK_URL) { ASK.signedIn = false; return; }
  try {
    const d = await askPost("/ask", { ping: true });
    ASK.signedIn = !!d.signedIn; ASK.quota = d.quota || null;
  } catch (e) { ASK.signedIn = false; ASK.pingError = e.message; }
}

async function askSend(text) {
  text = String(text || "").trim();
  if (!text || ASK.busy) return;
  ASK.busy = true;
  const share = askLS(ASK_SHARE_KEY, true);
  const history = ASK.log.slice(-6).map(m => ({ role: m.role, text: m.text }));
  ASK.log.push({ role: "user", text });
  askRenderLog(true);
  try {
    const d = await askPost("/ask", { question: text, history,
                                      profile: share ? askProfile().profile : { 说明: "用户选择不发送资料" } });
    ASK.quota = d.quota || ASK.quota;
    ASK.log.push({ role: "assistant", text: d.text || "", fill: d.fill || [], sources: d.sources || [],
                   unverified: d.unverified || [], q: text });
  } catch (e) {
    if (e.data && e.data.needAuth) ASK.signedIn = false;
    if (e.data && e.data.quota) ASK.quota = e.data.quota;
    ASK.log.push({ role: "assistant", text: e.message, error: true, q: text });
  }
  ASK.busy = false;
  try { localStorage.setItem(ASK_LOG_KEY, JSON.stringify(ASK.log.slice(-30))); } catch (e) {}
  askRender();
}

/* ---- rendering ---- */
function askBubble(m, i) {
  if (m.role === "user") return `<div class="ask-msg me"><div class="ask-bub">${askEsc(m.text)}</div></div>`;
  const body = askEsc(m.text).replace(/\n/g, "<br>");
  const fill = (m.fill || []).length ? `<ul class="ask-fill">${m.fill.map(f =>
    `<li><a href="${askEsc(f.href || f.hash)}">${askEsc(f.label)}</a></li>`).join("")}</ul>` : "";
  const srcs = (m.sources || []).length ? `<div class="ask-srcs">${m.sources.map(s => s.href
    ? `<a href="${askEsc(s.href)}" target="_blank" rel="noopener">${askEsc(s.label)} ↗</a>`
    : `<a href="${askEsc(s.hash)}">${askEsc(s.label)}</a>`).join("")}</div>` : "";
  const chk = m.error ? "" : (m.unverified || []).length
    ? `<div class="ask-bad">⚠ 这几个数字没能在出处里核对到，请不要采信：${m.unverified.map(askEsc).join("、")}</div>`
    : (/\d{2,}/.test(m.text) ? `<div class="ask-ok">✓ 回答里的数字都核对过出处</div>` : "");
  const fb = m.error ? "" : `<div class="ask-fb">${m.voted ? `<button disabled>已反馈，谢谢</button>` :
    `<button data-fb="up" data-i="${i}">👍 有用</button><button data-fb="down" data-i="${i}">👎 不对</button><button data-fb="fix" data-i="${i}">✎ 纠错</button>`}</div>`;
  return `<div class="ask-msg ai"><div class="ask-av">AI</div><div class="ask-bub">${body}${fill}${srcs}${chk}${fb}</div></div>`;
}

function askRenderLog(waiting) {
  const el = $ask("askLog"); if (!el) return;
  const intro = `<div class="ask-msg ai"><div class="ask-av">AI</div><div class="ask-bub">你好！可以问我分数、职业行情、政策条款，比如"233411 现在多少分能邀请"。` +
    `涉及你个人情况的问题，我会先看你在本站填的资料，缺什么会告诉你去哪里填。</div></div>`;
  el.innerHTML = intro + ASK.log.map(askBubble).join("") +
    (waiting ? `<div class="ask-msg ai"><div class="ask-av">AI</div><div class="ask-bub ask-wait">正在查本站数据和官网，通常要 10–40 秒……</div></div>` : "");
  const inp = $ask("askInput"), btn = $ask("askSendBtn");
  if (inp) inp.disabled = !!waiting; if (btn) btn.disabled = !!waiting;
  el.lastElementChild && el.lastElementChild.scrollIntoView({ block: "nearest" });
}

function askRenderSide() {
  const el = $ask("askSide"); if (!el) return;
  const { items } = askProfile();
  const n = items.filter(x => x.ok).length;
  const share = askLS(ASK_SHARE_KEY, true);
  const open = el.dataset.open != null ? el.dataset.open === "1" : innerWidth >= 900;
  el.innerHTML = `<details ${open ? "open" : ""}><summary>AI 看到的你的资料<small>已填 ${n} / ${items.length}</small></summary>
    <div class="ask-bar"><i style="width:${Math.round(n / items.length * 100)}%"></i></div>
    <p class="cap" style="margin:0 0 4px">只发下面这些摘要，不发邮箱。资料越全，回答越准。</p>
    <ul class="ask-prof">${items.map(x => `<li><span class="${x.ok ? "y" : "n"}">${x.ok ? "✓" : "!"}</span>
      <span>${askEsc(x.t)}<small>${askEsc(x.d)}</small></span><a href="${x.hash}">${x.ok ? "改" : "去填"}</a></li>`).join("")}</ul>
    <label class="ask-share"><input type="checkbox" id="askShare" ${share ? "checked" : ""}> 把这些资料一起发给 AI</label></details>`;
  el.querySelector("details").addEventListener("toggle", e => { el.dataset.open = e.target.open ? "1" : "0"; });
}

function askRenderInput() {
  const el = $ask("askInputBox"); if (!el) return;
  if (ASK.signedIn === null) { el.innerHTML = `<div class="ask-gate">正在连接……</div>`; return; }
  if (!ASK.signedIn) {
    el.innerHTML = `<div class="ask-gate">AI 咨询要先登录<br><small style="color:var(--muted)">每次回答都要调用付费的 AI，所以按账号限次数（每人每天 ${ASK.quota ? ASK.quota.perDay : 20} 次）</small><br>` +
      `<a href="login.html#/ask" style="margin-top:8px">用邮箱登录</a>` +
      (ASK.pingError ? `<br><small style="color:var(--bad)">连接 AI 服务失败：${askEsc(ASK.pingError)}</small>` : "") + `</div>`;
    return;
  }
  const q = ASK.quota;
  el.innerHTML = `<div class="ask-sugs">${["新打分表对我影响多大？", "233411 现在多少分能邀请？", "QLD 毕业生通道要什么条件？"]
      .map(s => `<button type="button" data-sug="${askEsc(s)}">${askEsc(s)}</button>`).join("")}</div>
    <div class="ask-in"><textarea id="askInput" rows="2" maxlength="600" placeholder="输入你的问题，回车发送（Shift+回车换行）"></textarea>
      <button type="button" id="askSendBtn">发送</button></div>
    <div class="ask-meta"><span>${q ? `今天还能问 ${Math.max(0, q.perDay - q.used)} 次` : ""}</span>
      <span>${ASK.log.length ? `<button type="button" id="askClear">清空对话</button>` : ""}</span></div>`;
}

function askRender() {
  askRenderSide(); askRenderInput(); askRenderLog(ASK.busy);
}

async function askOpen() {
  if (!ASK.booted) {
    ASK.booted = true;
    ASK.log = askLS(ASK_LOG_KEY, []);
    const v = $ask("view-ask");
    v.addEventListener("click", async e => {
      const s = e.target.closest("[data-sug]");
      if (s) { askSend(s.dataset.sug); return; }
      if (e.target.id === "askSendBtn") { const t = $ask("askInput"); askSend(t.value); return; }
      if (e.target.id === "askClear") {
        ASK.log = []; try { localStorage.removeItem(ASK_LOG_KEY); } catch (er) {} askRender(); return; }
      const f = e.target.closest("[data-fb]");
      if (f) {
        const m = ASK.log[+f.dataset.i]; if (!m) return;
        let note = "";
        if (f.dataset.fb === "fix") { note = prompt("哪里不对？正确的应该是什么？（有官方出处更好）") || ""; if (!note) return; }
        try { await askPost("/ask/feedback", { vote: f.dataset.fb, note, question: m.q, answer: m.text }); m.voted = true; askRender(); }
        catch (er) { alert("反馈没发出去：" + er.message); }
      }
    });
    v.addEventListener("keydown", e => {
      if (e.target.id === "askInput" && e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault(); askSend(e.target.value);
      }
    });
    v.addEventListener("change", e => {
      if (e.target.id === "askShare") { try { localStorage.setItem(ASK_SHARE_KEY, JSON.stringify(e.target.checked)); } catch (er) {} }
    });
  }
  askRender();
  await askPing();
  askRender();
}
