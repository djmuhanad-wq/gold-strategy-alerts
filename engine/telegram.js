/* Telegram delivery: instant recommendations, level events, price/level alerts, breakout and dashboard changes.
   Uses the user's own bot (token + chat id stored on the device only). Background alerts are sent by the Android job (Telegram.java). */
const TG_KEY = "gs_tg", TG_SENT = "gs_tg_sent", TG_LOG = "gs_tg_log";
const TG_DEF = { token: "", chat: "", on: false, rec: true, events: true, alerts: true, breakout: true, dash: true, smc: true, ict: true, ew: true, astro: false, news: true, cards: true, minScore: 50, quietFrom: -1, quietTo: -1, scan: [], scanOn: false, scanMin: 15 };
const TG_LINE = "━━━━━━━━━━━━━━";
let tgScanTimer = null, tgQueue = Promise.resolve(), tgScanBusy = false;

function tgCfg() { try { return { ...TG_DEF, ...JSON.parse(localStorage.getItem(TG_KEY) || "{}") }; } catch { return { ...TG_DEF }; } }
function tgStore(c) {
  localStorage.setItem(TG_KEY, JSON.stringify(c));
  if (typeof hasNative === "function" && hasNative() && GSNative.setTelegram)
    GSNative.setTelegram(JSON.stringify({ token: c.token, chat: c.chat, on: c.on, alerts: c.alerts, quietFrom: c.quietFrom, quietTo: c.quietTo }));
}
const tgEsc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const tgBar = (s) => "▰".repeat(Math.round(s / 10)) + "▱".repeat(10 - Math.round(s / 10));
const tgTime = () => fmtTime(new Date(), { weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
const tgFoot = (extra) => `\n\n<i>🕒 ${tgEsc(tgTime())}${extra ? " · " + tgEsc(extra) : ""}</i>\n<i>Gold Strategy · ليست نصيحة مالية</i>`;

function tgQuiet(c) {
  const f = +c.quietFrom, t = +c.quietTo;
  if (!(f >= 0 && t >= 0) || f === t) return false;
  const h = +new Date().toLocaleString("en-GB", { hour: "2-digit", hour12: false, timeZone: gsTZ() }).slice(0, 2);
  return f < t ? h >= f && h < t : h >= f || h < t;
}
/* Returns true the first time a key is seen within ttl ms. */
function tgOnce(key, ttl) {
  const now = Date.now(), m = JSON.parse(localStorage.getItem(TG_SENT) || "{}");
  Object.keys(m).forEach((k) => { if (m[k] < now) delete m[k]; });
  if (m[key]) { localStorage.setItem(TG_SENT, JSON.stringify(m)); return false; }
  m[key] = now + ttl; localStorage.setItem(TG_SENT, JSON.stringify(m)); return true;
}
function tgLog(title, ok, err) {
  const l = JSON.parse(localStorage.getItem(TG_LOG) || "[]");
  l.unshift({ t: Date.now(), title, ok, err: err || "" });
  localStorage.setItem(TG_LOG, JSON.stringify(l.slice(0, 25)));
  tgRenderLog();
}

async function tgPost(c, method, body) {
  const res = await fetch(`https://api.telegram.org/bot${c.token}/${method}`, {
    method: body ? "POST" : "GET", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}
/* Queued send (Telegram allows ~1 msg/s per chat); retries once on 429. */
function tgSend(html, title, opts = {}) {
  const c = opts.cfg || tgCfg();
  if (!c.token || !c.chat) return Promise.resolve(false);
  tgQueue = tgQueue.then(() => tgDoText(c, html, title));
  return tgQueue;
}
const tgSleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function tgRetry(fn) {
  let r = await fn();
  if (!r.ok && r.error_code === 429) { await tgSleep(((r.parameters && r.parameters.retry_after) || 3) * 1000); r = await fn(); }
  return r;
}
async function tgDoText(c, html, title, extra = {}) {
  try {
    const r = await tgRetry(() => tgPost(c, "sendMessage", { chat_id: c.chat, text: html, parse_mode: "HTML", disable_web_page_preview: true, ...extra }));
    tgLog(title, r.ok, r.ok ? "" : `${r.error_code} ${r.description}`);
    await tgSleep(1100);
    return r.ok;
  } catch (e) { tgLog(title, false, e.message || String(e)); return false; }
}
/* Image card (sendPhoto) with the text as caption; long text goes as a reply to the card. Falls back to text. */
function tgSendCard(spec, html, title, opts = {}) {
  const c = opts.cfg || tgCfg();
  if (!c.token || !c.chat) return Promise.resolve(false);
  if (!c.cards || typeof drawCard !== "function" || !spec) return tgSend(html, title, opts);
  tgQueue = tgQueue.then(async () => {
    let blob;
    try { blob = await drawCard(spec); } catch { return tgDoText(c, html, title); }
    try {
      const fit = html.replace(/<[^>]+>/g, "").length <= 1000;
      const cap = fit ? html : html.split("\n")[0] + "\n<i>التفاصيل في الرد ⬇️</i>";
      const r = await tgRetry(async () => {
        const fd = new FormData();
        fd.append("chat_id", c.chat); fd.append("caption", cap); fd.append("parse_mode", "HTML"); fd.append("photo", blob, "gold-strategy-card.png");
        return (await fetch(`https://api.telegram.org/bot${c.token}/sendPhoto`, { method: "POST", body: fd })).json();
      });
      tgLog(title + " · بطاقة", r.ok, r.ok ? "" : `${r.error_code} ${r.description}`);
      await tgSleep(1100);
      if (!r.ok) return tgDoText(c, html, title);
      if (!fit) await tgDoText(c, html, title + " · تفاصيل", { reply_to_message_id: r.result.message_id });
      return true;
    } catch (e) { tgLog(title + " · بطاقة", false, e.message || String(e)); return tgDoText(c, html, title); }
  });
  return tgQueue;
}
/* Category gate: on + category enabled + quiet hours (instant recommendations ignore quiet hours). */
function tgAllow(cat) {
  const c = tgCfg();
  return c.on && c.token && c.chat && c[cat] && (cat === "rec" || !tgQuiet(c)) ? c : null;
}

/* ---------- Message builders ---------- */
function tgLot(sym, p) {
  if (sym !== "XAUUSD") return "";
  const s = gsSettings(), risk = s.balance * s.riskPct / 100, lots = risk / (Math.abs(p.entry - p.stop) * s.contract);
  return lots > 0 && isFinite(lots) ? `\n📐 الحجم: <b>${lots.toFixed(2)} لوت</b> (مخاطرة ${s.riskPct}% = $${risk.toFixed(0)})` : "";
}
const tgType = (tf) => { const t = tfType(tf); return `⏱ نوع الصفقة: <b>${t.ar}</b> (${t.hold})`; };
const tgStrip = (s) => String(s).replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&deg;/g, "°").replace(/\s+/g, " ").trim();
const TG_EV_GUIDE = {
  break: "⏳ لا تدخل الآن — انتظر إعادة اختبار المستوى ثم إغلاقًا خلفه.",
  retest: "✅ إعادة اختبار ناجحة — الدخول وفق خطة التوصية مع وقف خلف المستوى.",
  sweep: "🪤 كسر كاذب — احتمال انعكاس، انتظر إغلاق تأكيد قبل الدخول.",
  bounce: "↩️ ارتداد — الدخول فقط مع شمعة تأكيد ووقف خلف المستوى.",
};
const tgEvGuide = (kind) => TG_EV_GUIDE[(kind.match(/^(break|retest|sweep|bounce)/) || [])[1]] || "";
function tgLotN(sym, p) {
  if (sym !== "XAUUSD") return null;
  const s = gsSettings(), risk = s.balance * s.riskPct / 100, lots = risk / (Math.abs(p.entry - p.stop) * s.contract);
  return lots > 0 && isFinite(lots) ? lots : null;
}
function tgPlanLadder(p, opt = {}) {
  const risk = Math.abs(p.entry - p.stop) || 1, rr = (v) => (Math.abs(v - p.entry) / risk).toFixed(1) + "R";
  const L = [{ k: "en", label: opt.en || "الدخول", v: p.entry }, { k: "sl", label: opt.sl || "الوقف", v: p.stop }];
  if (p.tp1 != null) L.push({ k: "tp1", label: opt.tp1 || "الهدف 1", v: p.tp1, rr: rr(p.tp1) });
  if (p.tp2 != null && p.tp2 !== p.tp1) L.push({ k: "tp2", label: opt.tp2 || "الهدف 2", v: p.tp2, rr: rr(p.tp2) });
  return L;
}
function tgRecHtml(m, p) {
  const f = (x) => fmtP(x, m.lv.price), buy = p.dir > 0, l = p.l, t = l.tests;
  const risk = Math.abs(p.entry - p.stop);
  return `${buy ? "🟢" : "🔴"} <b>توصية ${buy ? "شراء BUY" : "بيع SELL"} فورية · ${tgEsc(m.sym)}</b>
${TG_LINE}
🏷 ${tgEsc(LV_NAME[m.sym] || m.sym)} · <b>${tfLabel(m.tf)}</b> · السعر <code>${f(m.lv.price)}</code>
${tgType(m.tf)}
⚡ ${tgEsc(p.why)}
🧱 المستوى <code>${f(l.L)}</code> · ${l.side === "S" ? "دعم" : "مقاومة"} ${l.name}
💪 القوة <b>${l.score}/100</b> ${tgBar(l.score)}
🧩 ${tgEsc([l.tfs.map(tfLabel).join("+"), l.flip ? "تبادل أدوار" : "", l.round ? "رقم دائري" : "", l.hvn || "", ...l.per].filter(Boolean).join(" · "))}${t.tests ? `\n📜 صمد ${t.held} من ${t.tests} اختبارات سابقة` : ""}

🎯 الدخول: <code>${f(p.entry)}</code>
🛑 الوقف: <code>${f(p.stop)}</code> (${f(risk)} = 1R)
✅ TP1: <code>${f(p.tp1)}</code> · <b>${p.rr.toFixed(1)}R</b>${p.t1 ? ` (${p.t1.name})` : ""}
🏆 TP2: <code>${f(p.tp2)}</code> · <b>${p.rr2.toFixed(1)}R</b>${p.t2 ? ` (${p.t2.name})` : ""}${tgLot(m.sym, p)}
💡 عند TP1: أغلق جزءًا وانقل الوقف إلى الدخول.${tgFoot(m.source0)}`;
}
function tgEventsHtml(m, evs) {
  const f = (x) => fmtP(x, m.lv.price);
  const icon = { breakUp: "🚀", breakDn: "📉", retestUp: "🔁", retestDn: "🔁", sweepUp: "🪤", sweepDn: "🪤", bounceUp: "⬆️", bounceDn: "⬇️" };
  return `🎯 <b>حدث على المستويات · ${tgEsc(m.sym)} ${tfLabel(m.tf)}</b>
${TG_LINE}
${evs.map((e) => `${icon[e.kind] || "•"} <b>${tgEsc(LV_EV[e.kind][0])}</b>
   المستوى <code>${f(e.l.L)}</code> · قوة ${e.l.score}/100
   <i>${tgEsc(LV_EV[e.kind][2])}</i>`).join("\n")}
💵 السعر: <code>${f(m.lv.price)}</code>
➡️ التالي: ${m.lv.res[0] ? `مقاومة <code>${f(m.lv.res[0].L)}</code>` : "—"} · ${m.lv.sup[0] ? `دعم <code>${f(m.lv.sup[0].L)}</code>` : "—"}
${tgType(m.tf)}${tgEvGuide(evs[0].kind) ? "\n💡 " + tgEvGuide(evs[0].kind) : ""}${tgFoot("عند إغلاق الشمعة")}`;
}
function tgAlertHtml(x, msg, cur) {
  const dec = x.dec || 2, sym = x.sym || "XAUUSD";
  if (x.kind === "level") {
    const ic = /^✔/.test(msg) ? "✅" : /^✕/.test(msg) ? "⚠️" : /^▲/.test(msg) ? "🚀" : /^▼/.test(msg) ? "📉" : /^↺/.test(msg) ? "🔁" : "🎯";
    return `${ic} <b>تنبيه مستوى · ${tgEsc(sym)}</b>\n${TG_LINE}\n${tgEsc(msg)}\n💵 السعر: <code>${cur.toFixed(dec)}</code>${x.note ? `\n📌 ${tgEsc(x.note)}` : ""}${tgFoot()}`;
  }
  const up = x.dir === "above";
  return `🔔 <b>تنبيه سعر · ${tgEsc(sym)}</b>\n${TG_LINE}\n${up ? "▲ السعر تجاوز" : "▼ السعر نزل تحت"} <code>${fmt(x.price)}</code>\n💵 السعر الآن: <code>${fmt(cur)}</code>${x.note ? `\n📌 ${tgEsc(x.note)}` : ""}${tgFoot()}`;
}

/* ---------- Hooks called by the engines ---------- */
function tgOnLevels(m) {
  const c = tgAllow("rec"), p = m.plan && m.plan.now;
  if (!c || !p || p.l.score < c.minScore) return;
  if (!tgOnce(`rec|${m.sym}|${m.tf}|${p.kind}|${p.l.L.toFixed(5)}`, 3 * TF_MS[m.tf])) return;
  tgSendCard(tgRecSpec(m, p), tgRecHtml(m, p), `توصية ${p.dir > 0 ? "شراء" : "بيع"} ${m.sym} ${tfLabel(m.tf)}`, { cfg: c });
}
function tgOnEvents(m, fresh) {
  const c = tgAllow("events");
  if (!c) return;
  const evs = fresh.filter((e) => e.l.score >= c.minScore && tgOnce(`ev|${m.sym}|${m.tf}|${e.kind}|${e.l.L.toFixed(5)}|${e.t.getTime()}`, 7 * 864e5));
  if (evs.length) tgSendCard(tgEventsSpec(m, evs), tgEventsHtml(m, evs), `حدث مستويات ${m.sym} ${tfLabel(m.tf)}`, { cfg: c });
}
function tgOnAlert(x, msg, cur) {
  const c = tgAllow("alerts");
  if (!c || !x) return;
  tgSendCard(tgAlertSpec(x, msg || "", cur), tgAlertHtml(x, msg || "", cur), `تنبيه ${x.sym || "XAUUSD"}`, { cfg: c });
}
function tgOnBreakout(m) {
  const c = tgAllow("breakout");
  if (!c || m.bNow < 4) return;
  const last = m.bars[m.bars.length - 1];
  const b = m.bucketNow, rate = b && b.n ? b.hit / b.n : NaN;
  if (!(b && b.n >= 10 && rate > m.base && m.aucTest >= 0.55)) return;
  if (!tgOnce(`bo|${m.tf}|${last.t.getTime ? last.t.getTime() : last.t}`, 7 * 864e5)) return;
  const x = tgBreakoutMsg(m);
  tgSendCard(x.spec, x.html, `انفجار سعري ${tfLabel(m.tf)}`, { cfg: c });
}
function tgBreakoutMsg(m) {
  const b = m.bucketNow, rate = b && b.n ? b.hit / b.n : NaN;
  const L = boLevels(m), f = (x) => fmtP(x, L.price), pc = (x) => (x * 100).toFixed(0) + "%";
  const d = m.dirNow, und = Math.abs(d - 0.5) < 0.1, dir = und ? "غير محسوم — انتظر كسر أحد الطرفين" : d > 0.5 ? `صعودي ${pc(d)}` : `هبوطي ${pc(1 - d)}`;
  const lvl = m.bNow >= 5 ? "مرتفع جدًا" : m.bNow >= 4 ? "مرتفع" : "عادي";
  const html = `💥 <b>احتمال انفجار سعري ${lvl} · XAUUSD ${tfLabel(m.tf)}</b>
${TG_LINE}
📊 الحالات المشابهة انفجرت: <b>${isFinite(rate) ? pc(rate) : "—"}</b> مقابل ${pc(m.base)} عادةً (AUC ${m.aucTest.toFixed(2)})
🧭 الاتجاه المرجّح: ${tgEsc(dir)}
⬆️ شراء عند كسر: <code>${f(L.buy)}</code>
⬇️ بيع عند كسر: <code>${f(L.sell)}</code>
📏 الحركة المتوقعة: ±${f(L.move)}
${tgType(m.tf)}
💡 لا تدخل قبل الكسر — أمر معلّق على الطرفين وإلغاء الآخر عند التفعيل.${tgFoot(L.src)}`;
  const spec = { tab: "Breakout", sym: "XAUUSD", name: "الذهب", tf: m.tf, dir: 0, badge: "◆ BREAKOUT", head: `احتمال انفجار سعري ${lvl}`, fmt: f,
    sub: `الحالات المشابهة انفجرت ${isFinite(rate) ? pc(rate) : "—"} مقابل ${pc(m.base)} عادةً · AUC ${m.aucTest.toFixed(2)}`,
    ladder: [{ k: "tp2", label: "هدف الاختراق", v: L.buy + L.move }, { k: "tp1", label: "شراء عند كسر", v: L.buy }, { k: "sl", label: "بيع عند كسر", v: L.sell }, { k: "inv", label: "هدف الكسر", v: L.sell - L.move }],
    chips: [`الاتجاه: ${und ? "غير محسوم" : dir}`, `الحركة ±${f(L.move)}`], guide: "لا تدخل قبل الكسر — أمر معلّق على الطرفين وإلغاء الآخر عند التفعيل.", foot: L.src };
  return { html, spec };
}
function tgOnDash(d) {
  const c = tgAllow("dash");
  if (!c) return;
  const sig = d.nr ? "wait" : d.sig, prev = localStorage.getItem(TG_KEY + "_dash");
  localStorage.setItem(TG_KEY + "_dash", sig);
  if (sig === prev || (sig === "wait" && !prev)) return;
  const ic = sig === "buy" ? "🟢" : sig === "sell" ? "🔴" : "⏸";
  tgSendCard(tgDashSpec(d, sig, prev), `${ic} <b>تغيّر قرار Dashboard · XAUUSD</b>
${TG_LINE}
القرار: <b>${SIG_AR[sig]}</b> · النتيجة <b>${d.score}/100</b> ${tgBar(d.score)}${prev ? ` (كان: ${SIG_AR[prev] || prev})` : ""}
${d.parts.map((p) => `• ${tgEsc(p.k)}: ${tgEsc(p.d)}`).join("\n")}${d.nr ? `\n⚠️ خبر قوي قريب: ${tgEsc(d.nr.title)} ${tgEsc(d.nr.when)}` : ""}${tgFoot()}`, "قرار Dashboard", { cfg: c });
}

/* ---------- Card specs ---------- */
function tgRecSpec(m, p) {
  const f = (x) => fmtP(x, m.lv.price), l = p.l, t = l.tests, lots = tgLotN(m.sym, p);
  return { tab: "Levels", sym: m.sym, name: LV_NAME[m.sym] || "", tf: m.tf, dir: p.dir, fmt: f, foot: m.source0,
    head: `توصية ${p.dir > 0 ? "شراء" : "بيع"} فورية · السعر ${f(m.lv.price)}`,
    sub: `${p.why} · ${l.side === "S" ? "دعم" : "مقاومة"} ${l.name} ${f(l.L)}`,
    ladder: tgPlanLadder(p),
    chips: [`القوة ${l.score}/100`, l.tfs.map(tfLabel).join("+"), t.tests ? `صمد ${t.held}/${t.tests}` : "", lots ? `${lots.toFixed(2)} لوت` : ""].filter(Boolean),
    guide: "عند TP1: أغلق جزءًا وانقل الوقف إلى الدخول." };
}
function tgEventsSpec(m, evs) {
  const f = (x) => fmtP(x, m.lv.price);
  return { tab: "Levels", sym: m.sym, name: LV_NAME[m.sym] || "", tf: m.tf, dir: 0, badge: "● EVENT حدث", fmt: f, foot: "عند إغلاق الشمعة",
    head: `حدث على المستويات · السعر ${f(m.lv.price)}`,
    rows: [...evs.slice(0, 4).map((e) => ({ c: /Up$/.test(e.kind) ? "up" : "down", t: LV_EV[e.kind][0], d: `المستوى ${f(e.l.L)} · قوة ${e.l.score}/100 — ${LV_EV[e.kind][2]}` })),
      { c: "blue", t: "المستويات التالية", d: `مقاومة ${m.lv.res[0] ? f(m.lv.res[0].L) : "—"} · دعم ${m.lv.sup[0] ? f(m.lv.sup[0].L) : "—"}` }],
    guide: tgEvGuide(evs[0].kind).replace(/^\S+\s/, "") };
}
function tgAlertSpec(x, msg, cur) {
  const lvl = x.kind === "level", up = /^(▲|✔|↑)/.test(msg) || (!lvl && x.dir === "above");
  const g = /^▲|^▼/.test(msg) ? TG_EV_GUIDE.break : /^↺/.test(msg) ? "راقب إغلاق الشمعة على المستوى لتأكيد إعادة الاختبار." : /^✕/.test(msg) ? "الكسر فشل — احتمال عودة السعر للنطاق، لا تتمسك بالاتجاه السابق." : /^✔/.test(msg) ? "الحركة تأكدت — المستوى التالي هو الهدف." : "";
  return { tab: lvl ? "تنبيه مستوى" : "تنبيه سعر", sym: x.sym || "XAUUSD", dir: 0, badge: "● ALERT تنبيه", foot: lvl ? "تنبيه مستوى" : "تنبيه سعر",
    head: `السعر الآن ${cur.toFixed(x.dec || 2)}`,
    rows: [{ c: up ? "up" : "down", t: lvl ? "تنبيه مستوى" : up ? "السعر تجاوز المستوى" : "السعر نزل تحت المستوى", d: lvl ? msg : `${fmt(x.price)} · السعر ${fmt(cur)}` }, ...(x.note ? [{ c: "gold", t: "ملاحظة", d: x.note }] : [])],
    guide: g.replace(/^\S+\s/, "") };
}
function tgDashSpec(d, sig, prev) {
  const price = d.tfs.find(Boolean).r.price;
  return { tab: "Dashboard", sym: "XAUUSD", name: "الذهب", dir: sig === "buy" ? 1 : sig === "sell" ? -1 : 0, badge: "● WAIT انتظار", foot: "قرار موحّد",
    head: `قرار Dashboard: ${SIG_AR[sig]} · ${d.score}/100`, sub: `السعر ${fmt(price)}${prev ? ` · كان: ${SIG_AR[prev] || prev}` : ""}`,
    rows: d.parts.map((p) => ({ c: p.v > 0.05 ? "up" : p.v < -0.05 ? "down" : "gold", t: p.k, d: p.d })),
    chips: [`النتيجة ${d.score}/100`], guide: d.nr ? `خبر قوي قريب: ${d.nr.title} ${d.nr.when} — لا دخول قبل الخبر.` : "" };
}
function tgPlanHtml(title, ic, sym, tf, lines, p, f, extra) {
  const risk = p ? Math.abs(p.entry - p.stop) : 0, rr = (v) => (Math.abs(v - p.entry) / (risk || 1)).toFixed(1);
  return `${ic} <b>${tgEsc(title)}</b>
${TG_LINE}
🏷 ${tgEsc(sym)}${tf ? ` · <b>${tfLabel(tf)}</b>` : ""}${tf ? "\n" + tgType(tf) : ""}
${lines.filter(Boolean).map(tgEsc).join("\n")}${p ? `

🎯 الدخول: <code>${f(p.entry)}</code>
🛑 الوقف: <code>${f(p.stop)}</code> (${f(risk)} = 1R)${p.tp1 != null ? `\n✅ TP1: <code>${f(p.tp1)}</code> · <b>${rr(p.tp1)}R</b>` : ""}${p.tp2 != null && p.tp2 !== p.tp1 ? `\n🏆 TP2: <code>${f(p.tp2)}</code> · <b>${rr(p.tp2)}R</b>` : ""}` : ""}${extra ? "\n💡 " + tgEsc(extra) : ""}${tgFoot()}`;
}

/* ---------- SMC / ICT / Elliott / Astro / News / COT ---------- */
function tgSMCMsg(r, tf) {
  const p = r.plan, sig = r.signal, top = r.factors.slice().sort((a, b) => b.pts - a.pts).slice(0, 3).map((x) => (x.side === "bull" ? "▲ " : "▼ ") + tgStrip(x.text));
  if (p && sig !== "wait") {
    const src = p.zone ? (p.zone.model ? "نموذج ICT الحديث" : p.zone.created !== undefined ? "Order Block" : "فجوة FVG") : "الهيكل";
    return { html: tgPlanHtml(`إشارة SMC ${SIG_AR[sig]} · ${r.score}/100`, sig === "buy" ? "🟢" : "🔴", "XAUUSD", tf, [`📍 الدخول من ${src} · السعر ${fmt(r.price)}`, ...top], p, fmt, "عند TP1: أغلق جزءًا وانقل الوقف إلى الدخول."),
      spec: { tab: "SMC / Wyckoff", sym: "XAUUSD", name: "الذهب", tf, dir: p.dir, fmt, foot: r.source || "biquote.io", head: `إشارة ${SIG_AR[sig]} · النتيجة ${r.score}/100`, sub: `الدخول من ${src} · السعر ${fmt(r.price)}`,
        ladder: tgPlanLadder(p), chips: [`شراء ${r.bull} · بيع ${r.bear}`, r.wy.isRange ? r.wy.schematic : ""].filter(Boolean), guide: top[0] || "" } };
  }
  const rows = [{ c: "up", t: "محفّز الشراء", d: `إغلاق فوق ${fmt(r.triggers.up)} — دخول ${fmt(r.buyPlan.entry)} · وقف ${fmt(r.buyPlan.stop)} · هدف ${fmt(r.buyPlan.tp1)}` },
    { c: "down", t: "محفّز البيع", d: `إغلاق تحت ${fmt(r.triggers.down)} — دخول ${fmt(r.sellPlan.entry)} · وقف ${fmt(r.sellPlan.stop)} · هدف ${fmt(r.sellPlan.tp1)}` },
    { c: "gold", t: "Wyckoff", d: `${r.wy.isRange ? r.wy.schematic : "لا يوجد نطاق"} · ${r.wy.phase}` }];
  return { html: tgPlanHtml(`SMC: انتظار · ${r.score}/100`, "⏸", "XAUUSD", tf, [`💵 السعر ${fmt(r.price)}`, ...rows.map((x) => `• ${x.t}: ${x.d}`)], null, fmt, "لا توجد أفضلية واضحة — انتظر أحد المحفّزين."),
    spec: { tab: "SMC / Wyckoff", sym: "XAUUSD", name: "الذهب", tf, dir: 0, badge: "● WAIT انتظار", foot: r.source || "biquote.io", head: `لا أفضلية واضحة · ${r.score}/100`, sub: `السعر ${fmt(r.price)}`, rows, guide: "انتظر إغلاقًا خلف أحد المحفّزين قبل الدخول." } };
}
function tgICTMsg(r, tf) {
  const m = r.ict.model; if (!m) return null;
  const p = { entry: m.ce, stop: m.stop, tp1: m.tp1, tp2: m.dol.p }, st = MODEL_STATUS[m.status] ? MODEL_STATUS[m.status][0] : m.status;
  const lines = [`📍 ${st}`, `🧲 DOL: ${m.dol.name} ${fmt(m.dol.p)}`, `🪤 سحب ${m.swept.name} ${fmt(m.swept.p)}${m.turtle ? " · Turtle Soup" : ""}`, `🔀 ${m.cisd ? "CISD" : m.mss ? m.mss.type : ""}${m.breaker ? " + Unicorn" : ""}${m.smt ? " · SMT مع الفضة" : ""}`];
  return { html: tgPlanHtml(`نموذج ICT الحديث ${m.grade} · ${m.dir > 0 ? "شرائي" : "بيعي"} (${m.score}%)`, m.dir > 0 ? "🟢" : "🔴", "XAUUSD", tf, lines, p, fmt, "أمر معلّق عند CE — يُلغى إذا أُغلق السعر خلف الوقف."),
    spec: { tab: "ICT", sym: "XAUUSD", name: "الذهب", tf, dir: m.dir, fmt, foot: r.source || "biquote.io", head: `نموذج ICT ${m.grade} · ${m.score}%`, sub: st,
      ladder: tgPlanLadder(p, { en: "الدخول CE", sl: "الوقف خلف السحب", tp1: "TP1 · IRL", tp2: `TP2 · DOL ${m.dol.name}` }),
      chips: [`الدرجة ${m.grade}`, m.breaker ? "Unicorn" : "", m.smt ? "SMT" : "", m.turtle ? "Turtle Soup" : ""].filter(Boolean), guide: "أمر معلّق عند CE — يُلغى إذا أُغلق السعر خلف الوقف." } };
}
function tgEWMsg(r, tf) {
  const c = r.best; if (!c) return null;
  const pr = c.proj, sig = pr.sig, p = pr.plan;
  const lines = [`〰 ${pr.state}`, `🎯 دقة العدّة ${c.score}%`, tgStrip(pr.text).slice(0, 220), `⛔ إبطال العدّة: ${fmt(pr.inval)}`];
  const pp = p ? { entry: p.entry, stop: p.stop, tp1: pr.targets[0], tp2: pr.targets[1] } : null;
  const spec = { tab: "Elliott Wave", sym: "XAUUSD", name: "الذهب", tf, dir: p ? p.dir : 0, badge: "● WAIT انتظار", fmt, foot: "عدّ آلي", head: pr.state, sub: `دقة العدّة ${c.score}% · الإبطال ${fmt(pr.inval)}`, chips: [`دقة ${c.score}%`], guide: tgStrip(pr.text) };
  if (pp) { spec.ladder = tgPlanLadder(pp); if (Math.abs(pr.inval - p.stop) > 1e-9) spec.ladder.push({ k: "inv", label: "إبطال العدّة", v: pr.inval }); }
  else spec.guide = "", spec.rows = [{ c: "gold", t: "الإرشاد", d: tgStrip(pr.text) }, ...(pr.zone ? [{ c: "blue", t: "منطقة الدخول", d: `${fmt(pr.zone[0])} – ${fmt(pr.zone[1])}` }] : []), ...pr.targets.slice(0, 2).map((t, k) => ({ c: "up", t: `الهدف ${k + 1}`, d: fmt(t) })), { c: "down", t: "إبطال العدّة", d: fmt(pr.inval) }];
  return { html: tgPlanHtml(`Elliott Wave · ${SIG_AR[sig]}`, sig === "buy" ? "🟢" : sig === "sell" ? "🔴" : "⏸", "XAUUSD", tf, lines, pp, fmt), spec };
}
function tgAstroMsg(r) {
  const lv = r.levels, above = lv.filter((l) => l.p > r.price).sort((a, b) => a.p - b.p), below = lv.filter((l) => l.p < r.price).sort((a, b) => b.p - a.p);
  const A = above.find((l) => l.score >= 4) || above[0], B = below.find((l) => l.score >= 4) || below[0], nx = r.upcoming.find((e) => e.strength >= 2);
  const desc = (l) => `${BODY[l.id].ar} ${l.ag} (${l.method})${l.cluster ? " ⊕ توافق" : ""}`;
  const rows = [B && { c: "up", t: `دعم انعكاسي · شراء ${fmt(B.p)}`, d: desc(B) }, A && { c: "down", t: `مقاومة انعكاسية · بيع ${fmt(A.p)}`, d: desc(A) },
    nx && { c: "gold", t: `نافذة انعكاس: ${fmtDate(nx.d)}`, d: `${nx.text} ${stars(nx.strength)} — راقب الانعكاس ±1–2 يوم` }].filter(Boolean);
  const bt = r.test ? `الاختبار التاريخي: ${(r.test.rate * 100).toFixed(0)}% مقابل ${(r.test.base * 100).toFixed(0)}% عشوائي` : "";
  return { nx, html: tgPlanHtml("Astro · مستويات ونوافذ الانعكاس", "🪐", "XAUUSD", null, [`💵 السعر ${fmt(r.price)} · ${r.phase}`, ...rows.map((x) => `• ${x.t}: ${x.d}`), bt], null, fmt, "أداة توقيت مساعدة فقط — أكّدها بالتحليل الفني."),
    spec: { tab: "Astro", sym: "XAUUSD", name: "الذهب", dir: 0, badge: "● ASTRO فلكي", foot: "حساب فلكي داخلي", head: `مستويات ونوافذ الانعكاس · ${fmt(r.price)}`, sub: r.phase, rows, chips: bt ? [bt] : [], guide: "أداة توقيت مساعدة فقط — أكّدها بالتحليل الفني." } };
}
function tgNewsMsg(rk) {
  const html = `📰 <b>خبر أمريكي قوي قريب</b>\n${TG_LINE}\n🗓 <b>${tgEsc(rk.title)}</b> · ${tgEsc(rk.when)}\n⚠️ تجنّب الدخول قبل الخبر بـ ${gsSettings().newsMin} دقيقة وحتى 15 دقيقة بعده.\n💡 الصفقات المفتوحة: خفّف الحجم أو انقل الوقف إلى الدخول.${tgFoot("ForexFactory")}`;
  return { html, spec: { tab: "Macro · الأخبار", sym: "XAUUSD", name: "الذهب", dir: 0, badge: "● NEWS خبر", foot: "ForexFactory", head: rk.title, sub: rk.when,
    rows: [{ c: "down", t: "لا دخول الآن", d: `قبل الخبر بـ ${gsSettings().newsMin} دقيقة وحتى 15 دقيقة بعده` }, { c: "gold", t: "الصفقات المفتوحة", d: "خفّف الحجم أو انقل الوقف إلى الدخول" }], guide: "التقلب يرتفع وقت الأخبار القوية وتفشل أغلب الإعدادات الفنية." } };
}
function tgMacroMsg(withNews = true) {
  const rows = [], lines = [];
  if (macroLast) { const b = macroLast.bias; rows.push({ c: b > 0.2 ? "up" : b < -0.2 ? "down" : "gold", t: `الارتباطات: ${b > 0.2 ? "داعمة للذهب" : b < -0.2 ? "ضاغطة على الذهب" : "محايدة"} (${(b * 100).toFixed(0)})`, d: macroLast.rows.filter((x) => !x.missing).slice(0, 4).map((x) => `${x.name} ${x.c60 === null ? "—" : x.c60.toFixed(2)}`).join(" · ") }); }
  if (cotLast) rows.push({ c: cotLast.bias > 0 ? "up" : cotLast.bias < 0 ? "down" : "gold", t: `COT ${cotLast.last.date}`, d: `${tgStrip(cotLast.text)} · مؤشر الصناديق ${cotLast.mmIdx}% · صافي ${(cotLast.last.mm / 1000).toFixed(1)}K` });
  const rk = withNews && typeof newsRiskNow === "function" ? newsRiskNow() : null;
  rows.push(rk ? { c: "down", t: `خبر قوي قريب: ${rk.title}`, d: rk.when } : { c: "up", t: "لا يوجد خبر قوي قريب", d: `خلال ${gsSettings().newsMin} دقيقة القادمة` });
  rows.forEach((x) => lines.push(`• ${x.t}: ${x.d}`));
  return { html: tgPlanHtml("Macro · الصورة الكلية للذهب", "🌐", "XAUUSD", null, lines, null, fmt), spec: { tab: "Macro", sym: "XAUUSD", name: "الذهب", dir: 0, badge: "● MACRO", foot: "FRED · CFTC · ForexFactory", head: "الصورة الكلية للذهب", rows } };
}
function tgSMCKey(r, tf) { return r.plan && r.signal !== "wait" ? `smc|${tf}|${r.signal}|${r.plan.entry.toFixed(1)}` : null; }
function tgOnSMC(r, tf) {
  let c = tgAllow("smc"), k = tgSMCKey(r, tf);
  if (c && k && tgOnce(k, 3 * TF_MS[tf])) { const x = tgSMCMsg(r, tf); tgSendCard(x.spec, x.html, `SMC ${SIG_AR[r.signal]} ${tfLabel(tf)}`, { cfg: c }); }
  c = tgAllow("ict"); const m = r.ict && r.ict.model;
  if (c && m && m.tradable && tgOnce(`ict|${tf}|${m.dir}|${m.swept.p.toFixed(2)}|${m.ce.toFixed(2)}`, 5 * TF_MS[tf])) { const x = tgICTMsg(r, tf); tgSendCard(x.spec, x.html, `ICT ${m.grade} ${tfLabel(tf)}`, { cfg: c }); }
}
function tgOnElliott(r, tf) {
  const c = tgAllow("ew"), b = r.best;
  if (!c || !b || !b.proj.plan || b.proj.sig === "wait") return;
  if (!tgOnce(`ew|${tf}|${b.proj.state}|${b.proj.inval.toFixed(1)}`, 5 * TF_MS[tf])) return;
  const x = tgEWMsg(r, tf); tgSendCard(x.spec, x.html, `Elliott ${tfLabel(tf)}`, { cfg: c });
}
function tgOnAstro(r) {
  const c = tgAllow("astro"); if (!c) return;
  const x = tgAstroMsg(r), nx = x.nx;
  if (!nx || dateOf(nx.d).getTime() - Date.now() > 48 * 3600e3 || !tgOnce(`astro|${nx.text}|${nx.d}`, 5 * 864e5)) return;
  tgSendCard(x.spec, x.html, "Astro نافذة انعكاس", { cfg: c });
}
function tgOnNews() {
  const c = tgAllow("news"), rk = c && typeof newsRiskNow === "function" ? newsRiskNow() : null;
  if (!rk || !tgOnce(`news|${rk.title}|${rk.t.getTime()}`, 864e5)) return;
  const x = tgNewsMsg(rk); tgSendCard(x.spec, x.html, `خبر قوي: ${rk.title}`, { cfg: c });
}
function tgOnCOT(cot) {
  const c = tgAllow("news");
  if (!c || !cot || !tgOnce(`cot|${cot.last.date}`, 30 * 864e5)) return;
  const x = tgMacroMsg(false); tgSendCard(x.spec, x.html, `COT ${cot.last.date}`, { cfg: c });
}

/* ---------- Manual share from every tab ---------- */
function tgGannMsg(kind) {
  const g = typeof gannCards !== "undefined" && gannCards[kind]; if (!g) return null;
  const title = kind === "pivot" ? "Pivot √ · مربع التسعة" : "الزوايا السعرية · مربع التسعة";
  const rows = g.lines.slice(0, 6).map(([c, t, d]) => ({ c: c === "up" ? "up" : c === "down" ? "down" : "gold", t: tgStrip(t), d: tgStrip(d) }));
  return { html: tgPlanHtml(title, kind === "pivot" ? "√" : "📐", "الحاسبة", null, [`💵 السعر ${fmt(g.current)} · ${g.baseName} ${fmt(g.base)}`, ...rows.map((x) => `• ${x.t}: ${x.d}`)], null, fmt),
    spec: { tab: title, sym: "SQ9", name: "", dir: 0, badge: "● GUIDE إرشاد", foot: "حساب مربع التسعة", head: `السعر ${fmt(g.current)} · ${g.baseName} ${fmt(g.base)}`, rows } };
}
function tgBTMsg() {
  const r = typeof btLast !== "undefined" ? btLast : null; if (!r) return null;
  const s = (x) => (x.n ? `${x.n} صفقة · نجاح ${x.win.toFixed(1)}% · ${x.avg.toFixed(2)}R · PF ${pfTxt(x.pf)}` : "لا صفقات");
  const a = r.all, ok = a.n >= 30 && a.avg > 0.1 && a.pf > 1.2;
  const rows = [{ c: ok ? "up" : a.avg > 0 ? "gold" : "down", t: "الكل", d: s(a) }, { c: "up", t: "شراء", d: s(r.long) }, { c: "down", t: "بيع", d: s(r.short) }, ...(a.n ? [{ c: "gold", t: "أقصى تراجع", d: `${a.dd.toFixed(1)}R · ${r.steps} شمعة` }] : [])];
  return { html: tgPlanHtml(`Backtest · ${BT_NAME[r.strat]}`, "🧪", r.source, r.tf, rows.map((x) => `• ${x.t}: ${x.d}`), null, fmt, a.n < 30 ? "العينة أقل من 30 صفقة — النتيجة غير موثوقة إحصائيًا." : ""),
    spec: { tab: "Backtest", sym: "XAUUSD", name: BT_NAME[r.strat], tf: r.tf, dir: 0, badge: "● TEST اختبار", foot: r.source, head: ok ? "أداء إيجابي على هذه الفترة" : a.avg > 0 ? "لا أفضلية واضحة" : "أداء سلبي على هذه الفترة", rows } };
}
function tgLevelsShare() {
  const m = lvLast; if (!m) return [];
  if (m.plan.now) return [{ spec: tgRecSpec(m, m.plan.now), html: tgRecHtml(m, m.plan.now), title: `توصية ${m.sym} ${tfLabel(m.tf)}` }];
  const f = (x) => fmtP(x, m.lv.price), P = m.plan;
  const row = (p, t) => p && { c: p.dir > 0 ? "up" : "down", t: `${t} · ${p.why}`, d: `دخول ${f(p.entry)} · وقف ${f(p.stop)} · TP1 ${f(p.tp1)} (${p.rr.toFixed(1)}R)` };
  const rows = [row(P.buy, "شراء من الدعم"), row(P.sell, "بيع من المقاومة"), row(P.brkUp, "سيناريو الاختراق"), row(P.brkDn, "سيناريو الكسر")].filter(Boolean);
  const why = P.nr ? `خبر قوي قريب (${P.nr.title} ${P.nr.when}) — لا دخول قبل الخبر.` : "لا يوجد دخول مؤكد الآن — هذه الخطط المعلّقة.";
  return [{ title: `خطط ${m.sym} ${tfLabel(m.tf)}`, html: tgPlanHtml(`Levels · ${m.sym} · انتظار`, "⏸", LV_NAME[m.sym] || m.sym, m.tf, [`💵 السعر ${f(m.lv.price)}`, ...rows.map((x) => `• ${x.t}: ${x.d}`)], null, f, why),
    spec: { tab: "Levels", sym: m.sym, name: LV_NAME[m.sym] || "", tf: m.tf, dir: 0, badge: "● WAIT انتظار", fmt: f, foot: m.source0, head: `التوصية الآن: انتظار · ${f(m.lv.price)}`, rows, guide: why } }];
}
const TG_SHARE = {
  levels: () => tgLevelsShare(),
  smc: () => { if (!smcLast) return []; const tf = document.getElementById("smc-tf").value, a = tgSMCMsg(smcLast, tf), b = tgICTMsg(smcLast, tf);
    return [{ ...a, title: `SMC ${tfLabel(tf)}` }, ...(b ? [{ ...b, title: `ICT ${tfLabel(tf)}` }] : [])]; },
  elliott: () => { const x = ewLast && tgEWMsg(ewLast, document.getElementById("ew-tf").value); return x ? [{ ...x, title: "Elliott" }] : []; },
  astro: () => (astroLast ? [{ ...tgAstroMsg(astroLast), title: "Astro" }] : []),
  breakout: () => (boLast ? [{ ...tgBreakoutMsg(boLast), title: `Breakout ${tfLabel(boLast.tf)}` }] : []),
  dash: () => { if (!dashLast) return []; const sig = dashLast.nr ? "wait" : dashLast.sig;
    return [{ title: "Dashboard", spec: tgDashSpec(dashLast, sig, null), html: `${sig === "buy" ? "🟢" : sig === "sell" ? "🔴" : "⏸"} <b>قرار Dashboard · XAUUSD: ${SIG_AR[sig]}</b>\n${TG_LINE}\nالنتيجة <b>${dashLast.score}/100</b> ${tgBar(dashLast.score)}\n${dashLast.parts.map((p) => `• ${tgEsc(p.k)}: ${tgEsc(p.d)}`).join("\n")}${tgFoot()}` }]; },
  macro: () => (macroLast || cotLast ? [{ ...tgMacroMsg(), title: "Macro" }] : []),
  pivot: () => { const x = tgGannMsg("pivot"); return x ? [{ ...x, title: "Pivot √" }] : []; },
  angles: () => { const x = tgGannMsg("angles"); return x ? [{ ...x, title: "الزوايا السعرية" }] : []; },
  backtest: () => { const x = tgBTMsg(); return x ? [{ ...x, title: "Backtest" }] : []; },
};
function tgToast(msg, err) {
  let t = document.getElementById("tg-toast");
  if (!t) { t = document.createElement("div"); t.id = "tg-toast"; document.body.appendChild(t); }
  t.textContent = msg; t.className = err ? "err show" : "show";
  clearTimeout(t._h); t._h = setTimeout(() => (t.className = ""), 3500);
}
async function tgShare(tab) {
  const c = tgCfg();
  if (!c.token || !c.chat) { tgToast("أدخل Bot Token وChat ID في الإعدادات أولًا", true); return; }
  let items = [];
  try { items = TG_SHARE[tab](); } catch (e) { items = []; }
  if (!items.length) { tgToast("شغّل التحليل أولًا ثم أرسل البطاقة", true); return; }
  tgToast("جارٍ إرسال البطاقة…");
  let ok = true;
  for (const x of items) ok = (await tgSendCard(x.spec, x.html, x.title, { cfg: c })) && ok;
  tgToast(ok ? "تم الإرسال إلى تيليجرام ✔" : "فشل الإرسال — راجع سجل الإرسال في الإعدادات", !ok);
}

/* ---------- Scanner (foreground) ---------- */
async function tgScanNow(manual = true) {
  const c = tgCfg(), st = document.getElementById("tg-status");
  if (!c.scan.length) { if (manual) st.textContent = "أضف سوقًا واحدًا على الأقل للماسح."; return; }
  if (tgScanBusy) return;
  tgScanBusy = true;
  let recs = 0, done = 0;
  for (const { sym, tf } of c.scan) {
    try {
      const m = await lvAnalyze(sym, tf);
      done++;
      if (m.plan.now) recs++;
      tgOnLevels(m);
      const n = m.base.length;
      tgOnEvents(m, m.ev.filter((e) => e.i === n - 1));
    } catch {}
  }
  tgOnNews();
  tgScanBusy = false;
  st.textContent = `آخر فحص ${fmtTime(new Date(), { hour: "2-digit", minute: "2-digit" })} · ${done}/${c.scan.length} أسواق · توصيات فورية: ${recs}`;
}
function tgScanStart() {
  clearInterval(tgScanTimer);
  const c = tgCfg();
  if (c.scanOn && c.scan.length) tgScanTimer = setInterval(() => tgScanNow(false), Math.max(1, c.scanMin) * 60e3);
}
function tgScanAdd() {
  const c = tgCfg(), sym = document.getElementById("tg-scan-sym").value, tf = document.getElementById("tg-scan-tf").value;
  if (!c.scan.some((x) => x.sym === sym && x.tf === tf)) c.scan.push({ sym, tf });
  c.scan = c.scan.slice(-10);
  tgStore(c); tgRenderScan(); tgScanStart();
}
function tgScanDel(i) { const c = tgCfg(); c.scan.splice(i, 1); tgStore(c); tgRenderScan(); tgScanStart(); }
function tgRenderScan() {
  document.getElementById("tg-scan-list").innerHTML = tgCfg().scan.map((x, i) => `<span>${x.sym} ${tfLabel(x.tf)}<b onclick="tgScanDel(${i})">✕</b></span>`).join("") || `<p class="g-note">لا توجد أسواق في الماسح.</p>`;
}
function tgRenderLog() {
  const el = document.getElementById("tg-log"); if (!el) return;
  const l = JSON.parse(localStorage.getItem(TG_LOG) || "[]");
  el.innerHTML = l.length ? `<h4 class="card-h">سجل الإرسال</h4>` + l.map((x) => `<div class="${x.ok ? "ok" : "er"}">${x.ok ? "✔" : "✕"} ${fmtTime(new Date(x.t), { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })} · ${tgEsc(x.title)}${x.err ? " — " + tgEsc(x.err) : ""}</div>`).join("") : "";
}

/* ---------- Settings UI ---------- */
function tgReadUI() {
  const c = tgCfg(), v = (id) => document.getElementById("tg-" + id);
  c.token = v("token").value.trim(); c.chat = v("chat").value.trim();
  ["on", "rec", "events", "alerts", "breakout", "dash", "smc", "ict", "ew", "astro", "news", "cards", "scanOn"].forEach((k) => (c[k] = v(k).checked));
  const num = (k, lo, hi, d) => { const x = parseInt(v(k).value, 10); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
  c.minScore = num("minScore", 0, 100, 50); c.quietFrom = num("quietFrom", -1, 23, -1); c.quietTo = num("quietTo", -1, 23, -1); c.scanMin = num("scanMin", 1, 240, 15);
  return c;
}
function tgSaveUI() {
  const c = tgReadUI(), st = document.getElementById("tg-status");
  tgStore(c); tgScanStart();
  st.classList.toggle("err", c.on && (!c.token || !c.chat));
  st.textContent = c.on && (!c.token || !c.chat) ? "أدخل Bot Token وChat ID لتفعيل الإرسال." : c.on ? `تم الحفظ · الإرسال مفعّل${c.scanOn && c.scan.length ? ` · الماسح كل ${c.scanMin} دقيقة على ${c.scan.length} أسواق` : ""}` : "تم الحفظ · الإرسال متوقف";
  if (typeof haptic === "function") haptic();
}
async function tgFindChat() {
  const c = tgReadUI(), st = document.getElementById("tg-status");
  if (!c.token) { st.textContent = "أدخل Bot Token أولًا."; return; }
  st.textContent = "جلب آخر رسالة وصلت للبوت…";
  try {
    const r = await tgPost(c, "getUpdates");
    if (!r.ok) throw new Error(`${r.error_code} ${r.description}`);
    const u = [...r.result].reverse().map((x) => x.message || x.channel_post || x.edited_message || (x.my_chat_member && x.my_chat_member)).find((x) => x && x.chat);
    if (!u) { st.textContent = "لم تصل رسائل للبوت بعد: أرسل /start للبوت ثم أعد المحاولة."; return; }
    document.getElementById("tg-chat").value = u.chat.id;
    st.classList.remove("err");
    st.textContent = `تم: ${u.chat.title || [u.chat.first_name, u.chat.last_name].filter(Boolean).join(" ") || u.chat.username || ""} · ${u.chat.id}. اضغط «حفظ».`;
  } catch (e) { st.classList.add("err"); st.textContent = "تعذّر الجلب: " + (e.message || e); }
}
async function tgTest() {
  const c = tgReadUI(), st = document.getElementById("tg-status");
  if (!c.token || !c.chat) { st.textContent = "أدخل Bot Token وChat ID أولًا."; return; }
  st.textContent = "إرسال رسالة تجربة…";
  let px = "";
  try { px = `\n💵 الذهب الآن: <code>${fmtP(await latestPrice("XAUUSD"))}</code> (biquote.io)`; } catch {}
  const on = ["rec", "events", "alerts", "breakout", "dash", "smc", "ict", "ew", "astro", "news"].filter((k) => c[k]).map((k) => ({ rec: "⚡ التوصيات الفورية", events: "🎯 أحداث المستويات", alerts: "🔔 التنبيهات", breakout: "💥 الانفجار السعري", dash: "🧭 قرار Dashboard", smc: "📊 إشارات SMC / Wyckoff", ict: "🎯 نموذج ICT الحديث", ew: "〰 خطط Elliott Wave", astro: "🪐 نوافذ Astro", news: "📰 الأخبار القوية وCOT" })[k]);
  const ok = await tgSendCard({ tab: "تيليجرام", sym: "XAUUSD", name: "Gold Strategy", dir: 0, badge: "✓ CONNECTED", head: "تم ربط Gold Strategy بتيليجرام", sub: px ? tgStrip(px) : "", rows: on.map((t) => ({ c: "gold", t, d: "" })), foot: "رسالة تجربة" }, `✅ <b>تم ربط Gold Strategy بتيليجرام</b>\n${TG_LINE}${px}\nستصلك هنا:\n${on.join("\n")}${tgFoot("رسالة تجربة")}`, "رسالة تجربة", { cfg: c });
  st.classList.toggle("err", !ok);
  st.textContent = ok ? "وصلت رسالة التجربة ✔" : "فشل الإرسال — راجع السجل بالأسفل (Token أو Chat ID غير صحيح؟)";
}
function tgRenderUI() {
  const c = tgCfg(), v = (id) => document.getElementById("tg-" + id);
  if (!v("token")) return;
  v("token").value = c.token; v("chat").value = c.chat;
  ["on", "rec", "events", "alerts", "breakout", "dash", "smc", "ict", "ew", "astro", "news", "cards", "scanOn"].forEach((k) => (v(k).checked = !!c[k]));
  ["minScore", "quietFrom", "quietTo", "scanMin"].forEach((k) => (v(k).value = c[k]));
  const sel = v("scan-sym");
  sel.innerHTML = LV_MARKETS.map(([g, l]) => `<optgroup label="${g}">${l.map(([s, nm]) => `<option value="${s}">${nm} · ${s}</option>`).join("")}</optgroup>`).join("");
  tfOptions("tg-scan-tf", "1h", LV_ORDER);
  tgRenderScan(); tgRenderLog();
}
document.addEventListener("DOMContentLoaded", () => { tgRenderUI(); tgStore(tgCfg()); tgScanStart(); setInterval(tgOnNews, 5 * 60e3); });
