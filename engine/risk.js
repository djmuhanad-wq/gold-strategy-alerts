/* Risk tab: position-size calculator, trade journal and price alerts (Android background job via GSNative). */
const JOURNAL_KEY = "gs_journal", ALERTS_KEY = "gs_alerts";
const hasNative = () => typeof window.GSNative !== "undefined";
let alertTimer = null;
const rv = (id) => parseFloat(document.getElementById(id).value);

function calcRisk() {
  const s = gsSettings();
  const bal = rv("rk-balance") || s.balance, pct = rv("rk-risk") || s.riskPct, cs = rv("rk-contract") || s.contract;
  const e = rv("rk-entry"), sl = rv("rk-stop"), tp = rv("rk-tp");
  const out = document.getElementById("rk-out");
  if (!(e > 0 && sl > 0) || e === sl) { out.innerHTML = `<p class="g-note">أدخل سعر الدخول ووقف الخسارة.</p>`; return; }
  const riskUSD = bal * pct / 100, dist = Math.abs(e - sl), perLot = dist * cs;
  const lots = Math.floor(riskUSD / perLot * 100) / 100;
  const real = lots * perLot;
  const dir = e > sl ? 1 : -1;
  const rw = tp > 0 ? dir * (tp - e) * cs * lots : null;
  out.innerHTML = `<table class="levels"><tbody>
    <tr><td>الاتجاه</td><td class="${dir > 0 ? "up" : "down"}">${dir > 0 ? "شراء" : "بيع"}</td></tr>
    <tr><td>المخاطرة المسموحة</td><td>${fmt(riskUSD)} $ (${pct}%)</td></tr>
    <tr><td>مسافة الوقف</td><td>${fmt(dist)} $ للأونصة</td></tr>
    <tr><td>حجم اللوت</td><td class="gold"><b>${lots.toFixed(2)}</b> لوت (${fmt(lots * cs)} أونصة)</td></tr>
    <tr><td>الخسارة الفعلية عند الوقف</td><td class="down">${fmt(real)} $</td></tr>
    ${rw !== null ? `<tr><td>الربح عند الهدف</td><td class="${rw > 0 ? "up" : "down"}">${fmt(rw)} $ · 1:${(Math.abs(tp - e) / dist).toFixed(2)}</td></tr>` : ""}
    <tr><td>قيمة حركة 1$ لكل لوت</td><td>${fmt(cs)} $</td></tr></tbody></table>
    ${lots < 0.01 ? `<p class="g-line sell"><b>الوقف بعيد جدًا على رصيدك — أقل لوت 0.01 يتجاوز المخاطرة المحددة.</b></p>` : ""}
    <p class="g-note">حجم العقد الافتراضي 100 أونصة للوت (المعيار لدى أغلب الوسطاء). تأكد من مواصفات حسابك لدى الوسيط.</p>`;
}

function riskFromPlan() {
  const p = smcLast && (smcLast.plan || (smcLast.signal === "wait" ? null : smcLast.buyPlan));
  if (!p) { document.getElementById("rk-out").innerHTML = `<p class="g-note">لا توجد خطة صفقة حالية — شغّل تحليل SMC أولًا (الإشارة الحالية انتظار أو لم يتم التحليل).</p>`; return; }
  document.getElementById("rk-entry").value = p.entry.toFixed(2);
  document.getElementById("rk-stop").value = p.stop.toFixed(2);
  document.getElementById("rk-tp").value = p.tp1.toFixed(2);
  calcRisk();
}

/* ---- Journal ---- */
const journal = () => JSON.parse(localStorage.getItem(JOURNAL_KEY) || "[]");
function addJournal() {
  const e = rv("jr-entry"), sl = rv("jr-stop"), x = rv("jr-exit"), lots = rv("jr-lots");
  const dir = +document.getElementById("jr-dir").value;
  if (!(e > 0 && x > 0 && lots > 0)) { document.getElementById("jr-msg").textContent = "أدخل الدخول والخروج واللوت"; return; }
  const cs = gsSettings().contract;
  const j = journal();
  j.push({ t: Date.now(), dir, e, sl: sl > 0 ? sl : null, x, lots, pl: dir * (x - e) * lots * cs, R: sl > 0 && sl !== e ? dir * (x - e) / Math.abs(e - sl) : null, note: document.getElementById("jr-note").value.slice(0, 80) });
  localStorage.setItem(JOURNAL_KEY, JSON.stringify(j));
  ["jr-entry", "jr-stop", "jr-exit", "jr-note"].forEach((id) => (document.getElementById(id).value = ""));
  document.getElementById("jr-msg").textContent = "تمت الإضافة";
  renderJournal();
}
function delJournal(i) { const j = journal(); j.splice(i, 1); localStorage.setItem(JOURNAL_KEY, JSON.stringify(j)); renderJournal(); }
function renderJournal() {
  const j = journal();
  const el = document.getElementById("jr-list");
  if (!j.length) { el.innerHTML = `<p class="g-note">لا توجد صفقات مسجلة بعد. سجّل صفقاتك الحقيقية لتعرف أداءك الفعلي.</p>`; return; }
  const wins = j.filter((t) => t.pl > 0), net = j.reduce((s, t) => s + t.pl, 0);
  const gp = wins.reduce((s, t) => s + t.pl, 0), gl = -j.filter((t) => t.pl <= 0).reduce((s, t) => s + t.pl, 0);
  const rs = j.filter((t) => t.R !== null);
  el.innerHTML = `<p class="smc-meta">${j.length} صفقة · نجاح ${(wins.length / j.length * 100).toFixed(0)}% · الصافي <b class="${net >= 0 ? "up" : "down"}">${fmt(net)} $</b> · PF ${gl ? (gp / gl).toFixed(2) : "∞"}${rs.length ? ` · متوسط ${(rs.reduce((s, t) => s + t.R, 0) / rs.length).toFixed(2)}R` : ""}</p>
    <table class="levels bt-t"><thead><tr><th>التاريخ</th><th>الاتجاه</th><th>دخول → خروج</th><th>$</th><th></th></tr></thead><tbody>
    ${j.map((t, i) => `<tr><td><bdi dir="ltr">${fmtTime(t.t, { day: "2-digit", month: "short" })}</bdi>${t.note ? `<br><small>${t.note.replace(/</g, "&lt;")}</small>` : ""}</td><td class="${t.dir > 0 ? "up" : "down"}">${t.dir > 0 ? "شراء" : "بيع"} ${t.lots}</td><td>${fmt(t.e)} → ${fmt(t.x)}</td><td class="${t.pl >= 0 ? "up" : "down"}">${fmt(t.pl)}${t.R !== null ? `<br><small>${t.R.toFixed(2)}R</small>` : ""}</td><td><button class="mini-btn" onclick="delJournal(${i})">✕</button></td></tr>`).reverse().join("")}</tbody></table>`;
}

/* ---- Alerts ---- */
function loadAlerts() {
  if (hasNative()) { try { const a = JSON.parse(GSNative.getAlerts() || "[]"); localStorage.setItem(ALERTS_KEY, JSON.stringify(a)); return a; } catch {} }
  return JSON.parse(localStorage.getItem(ALERTS_KEY) || "[]");
}
function saveAlerts(a) {
  localStorage.setItem(ALERTS_KEY, JSON.stringify(a));
  if (hasNative()) GSNative.setAlerts(JSON.stringify(a));
}
async function latestPrice(sym = "XAUUSD") {
  const r = await fetchBars("1m", 3, sym);
  return r.bars[r.bars.length - 1].c;
}
async function addAlert() {
  const p = rv("al-price"), msg = document.getElementById("al-msg");
  if (!(p > 0)) { msg.textContent = "أدخل سعرًا صحيحًا"; return; }
  msg.textContent = "جارٍ جلب السعر الحالي…";
  try {
    const cur = await latestPrice();
    if (Math.abs(cur - p) < 0.01) { msg.textContent = "السعر الحالي عند هذا المستوى بالفعل"; return; }
    const a = loadAlerts();
    a.push({ id: Date.now(), price: p, dir: p > cur ? "above" : "below", note: document.getElementById("al-note").value.slice(0, 60), from: cur });
    saveAlerts(a);
    if (hasNative() && !GSNative.canNotify()) GSNative.requestNotify();
    msg.textContent = `تمت الإضافة — سينبّهك عند ${p > cur ? "الصعود فوق" : "الهبوط تحت"} ${fmt(p)} (السعر الآن ${fmt(cur)})`;
    document.getElementById("al-price").value = ""; document.getElementById("al-note").value = "";
    renderAlerts(); startAlertWatch();
  } catch { msg.textContent = "تعذّر جلب السعر الحالي — تحقق من الاتصال"; }
}
function delAlert(id) { saveAlerts(loadAlerts().filter((a) => a.id !== id)); renderAlerts(); }
function renderAlerts() {
  const a = loadAlerts();
  let fired = JSON.parse(localStorage.getItem(ALERTS_KEY + "_fired") || "[]");
  if (hasNative()) { try { const nf = (GSNative.getFired() || "").split("\n").filter(Boolean); if (nf.length) { fired = fired.concat(nf).slice(-20); localStorage.setItem(ALERTS_KEY + "_fired", JSON.stringify(fired)); } } catch {} }
  document.getElementById("al-list").innerHTML = `
    ${a.length ? `<table class="levels"><tbody>${a.map((x) => x.kind === "level" ? `<tr><td class="${x.side === "above" ? "up" : "down"}">🎯 ${x.sym} ${x.side === "above" ? "دعم" : "مقاومة"} <b>${x.price.toFixed(x.dec || 2)}</b> · ${{ watch: "مراقبة", broken: "مكسور — بانتظار إعادة الاختبار", retest: "إعادة اختبار — بانتظار التأكيد" }[x.stage]}${x.note ? `<br><small>${x.note.replace(/</g, "&lt;")}</small>` : ""}</td><td><button class="mini-btn" onclick="delAlert(${x.id})">✕</button></td></tr>` : `<tr><td class="${x.dir === "above" ? "up" : "down"}">${x.sym && x.sym !== "XAUUSD" ? x.sym + " " : ""}${x.dir === "above" ? "▲ فوق" : "▼ تحت"} <b>${fmt(x.price)}</b>${x.note ? `<br><small>${x.note.replace(/</g, "&lt;")}</small>` : ""}</td><td><button class="mini-btn" onclick="delAlert(${x.id})">✕</button></td></tr>`).join("")}</tbody></table>` : `<p class="g-note">لا توجد تنبيهات نشطة.</p>`}
    ${fired.length ? `<h4>تنبيهات تحققت</h4><ul class="smc-list">${fired.slice(-10).reverse().map((f) => `<li>${f.replace(/</g, "&lt;")}</li>`).join("")}</ul>` : ""}
    <p class="g-note">${hasNative() ? "يفحص التطبيق السعر في الخلفية كل 15 دقيقة تقريبًا (الحد الأدنى الذي يسمح به أندرويد، وقد يتأخر في وضع توفير الطاقة)، وكل دقيقة أثناء فتح التطبيق. التنبيه يُحذف بعد تحققه." : "في المتصفح تعمل التنبيهات فقط أثناء فتح الصفحة (فحص كل دقيقة)."} مصدر السعر: biquote.io (لكل سوق سعره).</p>`;
}
/* Level alert state machine (same rules in AlertJobService.java):
   watch → touch (within tol) / break (beyond by buf) → retest (back to the level) → confirmed (2×buf further) or failed (back beyond buf). */
function levelAlertStep(a, p) {
  const s = a.side === "above" ? 1 : -1, d = (p - a.price) * s, sup = s > 0, out = [];
  const lvl = `${a.sym} ${sup ? "الدعم" : "المقاومة"} ${a.price.toFixed(a.dec || 2)}`;
  if (Date.now() - a.id > 14 * 864e5) return { msgs: [], keep: false };
  if (a.stage === "watch") {
    if (d <= -a.buf) { out.push(`${sup ? "▼ كسر" : "▲ اختراق"} ${lvl} — انتظر إعادة الاختبار`); a.stage = "broken"; }
    else if (d <= a.tol && !a.touched) { out.push(`اختبار ${lvl} — راقب الارتداد ${sup ? "للشراء" : "للبيع"}`); a.touched = true; }
    else if (d > 2 * a.buf) a.touched = false;
  } else if (a.stage === "broken") {
    if (d >= -a.tol) { out.push(`↺ إعادة اختبار ${lvl} بعد ${sup ? "كسره — فرصة بيع إذا رُفض" : "اختراقه — فرصة شراء إذا صمد"}`); a.stage = "retest"; }
  } else if (a.stage === "retest") {
    if (d >= a.buf) { out.push(`✕ فشل ${sup ? "الكسر" : "الاختراق"}: عاد السعر ${sup ? "فوق" : "تحت"} ${lvl} (كسر كاذب)`); return { msgs: out, keep: false }; }
    if (d <= -2 * a.buf) { out.push(`✔ تأكيد ${sup ? "الكسر" : "الاختراق"} بعد إعادة الاختبار: ${lvl}`); return { msgs: out, keep: false }; }
  }
  return { msgs: out, keep: true };
}
async function checkAlertsForeground() {
  const a = loadAlerts();
  if (!a.length) return;
  const syms = [...new Set(a.map((x) => x.sym || "XAUUSD"))], px = {};
  await Promise.all(syms.map((s) => latestPrice(s).then((p) => (px[s] = p)).catch(() => {})));
  const keep = [], msgs = [];
  a.forEach((x) => {
    const cur = px[x.sym || "XAUUSD"];
    if (cur === undefined) { keep.push(x); return; }
    if (x.kind === "level") {
      const r = levelAlertStep(x, cur);
      r.msgs.forEach((m) => msgs.push([`تنبيه مستوى ${x.sym}`, `${m} · السعر ${cur.toFixed(x.dec || 2)}${x.note ? " — " + x.note : ""}`, x, m, cur]));
      if (r.keep) keep.push(x);
    } else if (x.dir === "above" ? cur >= x.price : cur <= x.price) {
      msgs.push([`تنبيه سعر ${x.sym || "XAUUSD"}`, `${x.sym || "XAUUSD"} ${fmt(cur)} ${x.dir === "above" ? "فوق" : "تحت"} ${fmt(x.price)}${x.note ? " — " + x.note : ""}`, x, null, cur]);
    } else keep.push(x);
  });
  if (!msgs.length && keep.length === a.length && !a.some((x) => x.kind === "level")) return;
  msgs.forEach(([t, body, x, m, cur]) => {
    if (hasNative()) GSNative.notify(t, body);
    else if ("Notification" in window && Notification.permission === "granted") new Notification(t, { body });
    if (typeof tgOnAlert === "function") tgOnAlert(x, m, cur);
  });
  const fired = JSON.parse(localStorage.getItem(ALERTS_KEY + "_fired") || "[]").concat(msgs.map((m) => m[1])).slice(-20);
  localStorage.setItem(ALERTS_KEY + "_fired", JSON.stringify(fired));
  saveAlerts(keep);
  renderAlerts();
}
function startAlertWatch() {
  clearInterval(alertTimer);
  if (loadAlerts().length) alertTimer = setInterval(checkAlertsForeground, 60000);
}

/* ---- Zoom / pan for the SMC chart ---- */
function initChartZoom() {
  const cv = document.getElementById("smc-chart");
  const redraw = () => smcLast && drawSMCChart(smcLast);
  let t0 = null;
  cv.addEventListener("wheel", (e) => { e.preventDefault(); smcView.n = Math.max(30, Math.min(400, Math.round(smcView.n * (e.deltaY > 0 ? 1.15 : 0.87)))); redraw(); }, { passive: false });
  cv.addEventListener("touchstart", (e) => {
    const ts = e.touches;
    t0 = ts.length === 2 ? { d: Math.hypot(ts[0].clientX - ts[1].clientX, ts[0].clientY - ts[1].clientY), n: smcView.n } : { x: ts[0].clientX, shift: smcView.shift, tap: Date.now() };
  }, { passive: true });
  cv.addEventListener("touchmove", (e) => {
    if (!t0) return;
    const ts = e.touches;
    if (ts.length === 2 && t0.d) { e.preventDefault(); const d = Math.hypot(ts[0].clientX - ts[1].clientX, ts[0].clientY - ts[1].clientY); smcView.n = Math.max(30, Math.min(400, Math.round(t0.n * t0.d / (d || 1)))); redraw(); }
    else if (ts.length === 1 && t0.x !== undefined) { const dx = ts[0].clientX - t0.x; if (Math.abs(dx) > 6) e.preventDefault(); smcView.shift = Math.max(0, Math.round(t0.shift + dx / (cv.clientWidth / smcView.n))); redraw(); }
  }, { passive: false });
  let mouse = null;
  cv.addEventListener("mousedown", (e) => (mouse = { x: e.clientX, shift: smcView.shift }));
  window.addEventListener("mouseup", () => (mouse = null));
  cv.addEventListener("mousemove", (e) => { if (mouse) { smcView.shift = Math.max(0, Math.round(mouse.shift + (e.clientX - mouse.x) / (cv.clientWidth / smcView.n))); redraw(); } });
  cv.addEventListener("dblclick", () => { smcView = { n: 90, shift: 0 }; redraw(); });
}

document.addEventListener("DOMContentLoaded", () => {
  const s = gsSettings();
  document.getElementById("rk-balance").value = s.balance;
  document.getElementById("rk-risk").value = s.riskPct;
  document.getElementById("rk-contract").value = s.contract;
  ["rk-balance", "rk-risk", "rk-entry", "rk-stop", "rk-tp", "rk-contract"].forEach((id) => document.getElementById(id).addEventListener("input", calcRisk));
  document.getElementById("jr-lots").value = "0.01";
  calcRisk(); renderJournal(); renderAlerts(); startAlertWatch(); initChartZoom();
});
