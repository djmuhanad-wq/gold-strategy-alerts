/* Macro tab: gold correlations (biquote.io + FRED), official CFTC COT for COMEX gold, and the economic calendar (ForexFactory feed). */
const MACRO_KEY = "gs_macro";
const COT_URL = "https://publicreporting.cftc.gov/resource/72hh-3qpy.json?cftc_contract_market_code=088691&$order=report_date_as_yyyy_mm_dd%20DESC&$limit=160";
const NEWS_URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json";
const NEWS_KEY = "gs_news";
const MACRO_ASSETS = [
  { id: "DXY", name: "مؤشر الدولار DXY", src: "biquote" },
  { id: "DGS10", name: "عائد السندات الأمريكية 10 سنوات", src: "fred", yield: true },
  { id: "DFII10", name: "العائد الحقيقي 10 سنوات (TIPS)", src: "fred", yield: true },
  { id: "XAGUSD", name: "الفضة XAGUSD", src: "biquote", confirm: true },
  { id: "EURUSD", name: "اليورو/دولار EURUSD", src: "biquote" },
  { id: "USDJPY", name: "الدولار/ين USDJPY", src: "biquote" },
  { id: "US500", name: "مؤشر S&P 500", src: "biquote" },
];
let macroLast = null, cotLast = null;

const dayKey = (d) => d.toISOString().slice(0, 10);

async function fetchFred(ids) {
  const start = new Date(Date.now() - 800 * 864e5).toISOString().slice(0, 10);
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${ids.join(",")}&cosd=${start}`, { signal: ctrl.signal });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const rows = (await res.text()).trim().split(/\r?\n/);
    const head = rows.shift().split(",");
    const out = Object.fromEntries(ids.map((id) => [id, new Map()]));
    rows.forEach((r) => {
      const c = r.split(",");
      ids.forEach((id) => { const v = parseFloat(c[head.indexOf(id)]); if (Number.isFinite(v)) out[id].set(c[0], v); });
    });
    try { localStorage.setItem("gs_fred", JSON.stringify(Object.fromEntries(ids.map((id) => [id, [...out[id]]])))); } catch {}
    return { data: out, cached: false };
  } catch (e) {
    const raw = localStorage.getItem("gs_fred");
    if (!raw) throw e;
    const j = JSON.parse(raw);
    return { data: Object.fromEntries(ids.map((id) => [id, new Map(j[id] || [])])), cached: true };
  } finally { clearTimeout(to); }
}

function pearson(a, b) {
  const n = a.length;
  if (n < 10) return null;
  const ma = a.reduce((s, x) => s + x, 0) / n, mb = b.reduce((s, x) => s + x, 0) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; }
  return saa && sbb ? sab / Math.sqrt(saa * sbb) : null;
}

/* Correlate daily gold log returns with each asset's daily return (yields: change in percentage points) on common dates. */
function correlate(goldMap, map, isYield) {
  const dates = [...goldMap.keys()].filter((d) => map.has(d)).sort();
  const gr = [], ar = [];
  for (let i = 1; i < dates.length; i++) {
    const g0 = goldMap.get(dates[i - 1]), g1 = goldMap.get(dates[i]), a0 = map.get(dates[i - 1]), a1 = map.get(dates[i]);
    gr.push(Math.log(g1 / g0));
    ar.push(isYield ? a1 - a0 : Math.log(a1 / a0));
  }
  const w = (n) => (gr.length >= n ? pearson(gr.slice(-n), ar.slice(-n)) : null);
  const vals = [...map.entries()].sort((x, y) => (x[0] < y[0] ? -1 : 1));
  const last = vals[vals.length - 1], prev = vals[Math.max(0, vals.length - 6)];
  const chg = isYield ? last[1] - prev[1] : (last[1] / prev[1] - 1) * 100;
  return { c20: w(20), c60: w(60), c120: w(120), n: gr.length, last: last[1], lastDate: last[0], chg5: chg };
}

async function loadMacroData() {
  const ids = MACRO_ASSETS.filter((a) => a.src === "biquote").map((a) => a.id);
  const [gold, fred, ...rest] = await Promise.all([
    fetchBars("1d", 500),
    fetchFred(["DGS10", "DFII10"]).catch(() => null),
    ...ids.map((id) => fetchBars("1d", 500, id).catch(() => null)),
  ]);
  const toMap = (bars) => new Map(bars.filter((b) => !b.live).map((b) => [dayKey(b.t), b.c]));
  const goldMap = toMap(gold.bars);
  const series = {};
  ids.forEach((id, i) => { if (rest[i]) series[id] = { map: toMap(rest[i].bars), cached: rest[i].cached }; });
  if (fred) ["DGS10", "DFII10"].forEach((id) => { if (fred.data[id].size) series[id] = { map: fred.data[id], cached: fred.cached }; });
  const rows = MACRO_ASSETS.map((a) => {
    const s = series[a.id];
    if (!s) return { ...a, missing: true };
    const c = correlate(goldMap, s.map, a.yield);
    let impact = 0;
    if (c.c60 !== null && Math.abs(c.c60) >= 0.3 && Math.abs(c.chg5) > (a.yield ? 0.03 : 0.2)) impact = Math.sign(c.c60) * Math.sign(c.chg5) * Math.abs(c.c60);
    return { ...a, ...c, impact, cached: s.cached };
  });
  const used = rows.filter((r) => !r.missing && !r.confirm && r.c60 !== null && Math.abs(r.c60) >= 0.3);
  const bias = used.length ? used.reduce((s, r) => s + r.impact, 0) / used.reduce((s, r) => s + Math.abs(r.c60), 0) : 0;
  let gsr = null;
  if (series.XAGUSD) {
    const ratios = [...goldMap.entries()].filter(([d]) => series.XAGUSD.map.has(d)).map(([d, g]) => g / series.XAGUSD.map.get(d));
    if (ratios.length) {
      const now = ratios[ratios.length - 1];
      gsr = { now, pct: Math.round(ratios.filter((x) => x <= now).length / ratios.length * 100), n: ratios.length };
    }
  }
  const goldDates = [...goldMap.keys()].sort();
  return { rows, bias, gsr, goldLast: goldMap.get(goldDates[goldDates.length - 1]), goldDate: goldDates[goldDates.length - 1], cached: gold.cached, at: Date.now() };
}

async function loadCOT() {
  try {
    const rows = await fetchJSON(COT_URL);
    if (!rows.length) throw new Error("empty");
    localStorage.setItem("gs_cot", JSON.stringify(rows));
    return { rows, cached: false };
  } catch (e) {
    const raw = localStorage.getItem("gs_cot");
    if (!raw) throw e;
    return { rows: JSON.parse(raw), cached: true };
  }
}

function analyzeCOT(raw) {
  const num = (r, k) => +r[k] || 0;
  const w = raw.slice().reverse().map((r) => ({
    date: r.report_date_as_yyyy_mm_dd.slice(0, 10),
    mmL: num(r, "m_money_positions_long_all"), mmS: num(r, "m_money_positions_short_all"),
    swL: num(r, "swap_positions_long_all"), swS: num(r, "swap__positions_short_all"),
    oi: num(r, "open_interest_all"), dOI: num(r, "change_in_open_interest_all"),
    dL: num(r, "change_in_m_money_long_all"), dS: num(r, "change_in_m_money_short_all"),
  }));
  w.forEach((x) => { x.mm = x.mmL - x.mmS; x.sw = x.swL - x.swS; });
  const last = w[w.length - 1], prev = w[w.length - 2];
  const win = w.slice(-156);
  const idx = (arr, v) => { const mn = Math.min(...arr), mx = Math.max(...arr); return mx > mn ? Math.round((v - mn) / (mx - mn) * 100) : 50; };
  const mmIdx = idx(win.map((x) => x.mm), last.mm);
  const mmIdx26 = idx(w.slice(-26).map((x) => x.mm), last.mm);
  const swIdx = idx(win.map((x) => x.sw), last.sw);
  const chg = last.mm - (prev ? prev.mm : last.mm);
  let bias = 0, text;
  if (mmIdx >= 85) { bias = -0.5; text = "الصناديق في مراكز شراء مزدحمة تاريخيًا (فوق 85%) — خطر تصحيح عند أي جني أرباح"; }
  else if (mmIdx <= 15) { bias = 0.5; text = "الصناديق في أدنى مراكز الشراء تاريخيًا (تحت 15%) — بيئة ارتداد محتملة (إشارة معاكسة)"; }
  else { bias = Math.sign(chg) * 0.3; text = chg > 0 ? "الصناديق تزيد صافي الشراء هذا الأسبوع (زخم مؤسسي صاعد)" : chg < 0 ? "الصناديق تقلّص صافي الشراء هذا الأسبوع (زخم مؤسسي هابط)" : "لا تغيير في صافي مراكز الصناديق"; }
  const released = new Date(last.date + "T00:00:00Z").getTime() + 3 * 864e5 + 20.5 * 3600e3;
  return { w, last, prev, mmIdx, mmIdx26, swIdx, chg, bias, text, released, weeks: win.length };
}

async function loadNews(force) {
  try {
    const c = JSON.parse(localStorage.getItem(NEWS_KEY) || "null");
    if (!force && c && Date.now() - c.at < 3600e3) return c;
    const ev = await fetchJSON(NEWS_URL);
    const d = { at: Date.now(), ev };
    localStorage.setItem(NEWS_KEY, JSON.stringify(d));
    return d;
  } catch (e) {
    const c = JSON.parse(localStorage.getItem(NEWS_KEY) || "null");
    if (c) return { ...c, cached: true };
    throw e;
  }
}

function goldNews(d) {
  return (d ? d.ev : []).filter((e) => e.country === "USD" && (e.impact === "High" || e.impact === "Medium"))
    .map((e) => ({ ...e, t: new Date(e.date) })).sort((a, b) => a.t - b.t);
}

/* Nearest high-impact USD event inside the user's no-trade window (settings.newsMin), from the cached calendar. */
function newsRiskNow(now = Date.now()) {
  const d = JSON.parse(localStorage.getItem(NEWS_KEY) || "null");
  const win = gsSettings().newsMin * 60e3;
  const e = goldNews(d).find((x) => x.impact === "High" && x.t.getTime() >= now - 15 * 60e3 && x.t.getTime() <= now + win);
  return e ? { title: e.title, when: fmtTime(e.t, { weekday: "short", hour: "2-digit", minute: "2-digit" }), t: e.t } : null;
}

const corrCls = (c) => (c === null ? "" : c >= 0.3 ? "up" : c <= -0.3 ? "down" : "");
const corrTxt = (c) => (c === null ? "—" : c.toFixed(2));

function renderMacro(m) {
  const rows = m.rows.map((r) => r.missing ? `<tr><td>${r.name}</td><td colspan="5" class="g-note">غير متاح من المصدر حاليًا</td></tr>` : `
    <tr><td>${r.name}<br><small class="g-note">${r.src === "fred" ? "FRED" : "biquote"} · ${r.lastDate}${r.cached ? " · محفوظ" : ""}</small></td>
    <td>${r.yield ? r.last.toFixed(2) + "%" : fmt(r.last)}<br><small class="${r.chg5 > 0 ? "up" : "down"}">${r.chg5 > 0 ? "+" : ""}${r.yield ? (r.chg5 * 100).toFixed(0) + " bp" : r.chg5.toFixed(2) + "%"}</small></td>
    <td class="${corrCls(r.c20)}">${corrTxt(r.c20)}</td><td class="${corrCls(r.c60)}"><b>${corrTxt(r.c60)}</b></td><td class="${corrCls(r.c120)}">${corrTxt(r.c120)}</td>
    <td>${r.confirm ? (r.chg5 > 0 ? '<span class="sig buy">تأكيد</span>' : '<span class="sig sell">تأكيد</span>') : r.impact > 0 ? '<span class="sig buy">داعم</span>' : r.impact < 0 ? '<span class="sig sell">ضاغط</span>' : '<span class="sig wait">محايد</span>'}</td></tr>`).join("");
  const b = m.bias, bt = b > 0.2 ? ["up", "داعمة للذهب"] : b < -0.2 ? ["down", "ضاغطة على الذهب"] : ["", "محايدة"];
  document.getElementById("macro-corr").innerHTML = `
    <div class="g-line ${bt[0] === "up" ? "buy" : bt[0] === "down" ? "sell" : "gold"}"><b>الصورة الكلية للأسواق المرتبطة: ${bt[1]} (الدرجة ${(b * 100).toFixed(0)} من ±100)</b>
    <p>محسوبة من ارتباط عوائد الذهب اليومية مع كل أصل خلال 60 يومًا وحركته في آخر 5 جلسات (الفضة للتأكيد فقط ولا تدخل في الدرجة لأنها تتحرك مع الذهب). آخر إغلاق يومي للذهب ${fmt(m.goldLast)} (${m.goldDate}).</p></div>
    <table class="levels macro-t"><thead><tr><th>الأصل</th><th>آخر · 5 أيام</th><th>20ي</th><th>60ي</th><th>120ي</th><th>الأثر</th></tr></thead><tbody>${rows}</tbody></table>
    ${m.gsr ? `<p class="smc-meta">نسبة الذهب/الفضة: <b>${m.gsr.now.toFixed(1)}</b> — أعلى من ${m.gsr.pct}% من آخر ${m.gsr.n} يومًا ${m.gsr.pct >= 80 ? "(الفضة رخيصة نسبيًا)" : m.gsr.pct <= 20 ? "(الفضة غالية نسبيًا)" : ""}</p>` : ""}
    <p class="g-note">الارتباط = معامل بيرسون للعوائد اليومية (−1 إلى +1). القيمة ±0.3 فما فوق تُعتبر ذات معنى. الارتباط يتغير مع الوقت ولا يعني سببية. العوائد من FRED (الاحتياطي الفيدرالي في سانت لويس) وتتأخر يومًا واحدًا.</p>`;
}

function drawCOT(c) {
  const cv = document.getElementById("cot-chart");
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = 150;
  cv.width = W * dpr; cv.height = H * dpr;
  const g = cv.getContext("2d"); g.scale(dpr, dpr);
  const data = c.w.slice(-156), vals = data.map((x) => x.mm);
  const mx = Math.max(...vals, 0), mn = Math.min(...vals, 0), y = (v) => 8 + (mx - v) / (mx - mn || 1) * (H - 24);
  const bw = W / data.length;
  data.forEach((x, i) => { g.fillStyle = x.mm >= 0 ? "rgba(52,211,153,0.75)" : "rgba(248,113,113,0.75)"; g.fillRect(i * bw, Math.min(y(0), y(x.mm)), Math.max(1, bw - 0.5), Math.abs(y(x.mm) - y(0))); });
  g.strokeStyle = "rgba(247,215,116,0.4)"; g.beginPath(); g.moveTo(0, y(0)); g.lineTo(W, y(0)); g.stroke();
  g.fillStyle = "rgba(247,215,116,0.7)"; g.font = "10px Roboto, sans-serif";
  g.fillText(data[0].date, 2, H - 3); g.fillText(data[data.length - 1].date, W - 62, H - 3);
}

function renderCOT(c, cached) {
  const k = (v) => (v / 1000).toFixed(1) + "K";
  const L = c.last;
  document.getElementById("macro-cot").innerHTML = `
    <div class="g-line ${c.bias > 0 ? "buy" : c.bias < 0 ? "sell" : "gold"}"><b>${c.text}</b>
    <p>تقرير CFTC الرسمي (Disaggregated) لعقود الذهب COMEX · بيانات يوم الثلاثاء ${L.date}، نُشر ${fmtTime(c.released, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}${cached ? " · محفوظ بدون اتصال" : ""}</p></div>
    <table class="levels"><tbody>
      <tr><td>صافي الصناديق Managed Money</td><td class="${L.mm >= 0 ? "up" : "down"}"><b>${k(L.mm)}</b> عقد</td><td class="${c.chg >= 0 ? "up" : "down"}">${c.chg >= 0 ? "+" : ""}${k(c.chg)}</td></tr>
      <tr><td>شراء / بيع الصناديق</td><td>${k(L.mmL)} / ${k(L.mmS)}</td><td>${L.dL >= 0 ? "+" : ""}${k(L.dL)} / ${L.dS >= 0 ? "+" : ""}${k(L.dS)}</td></tr>
      <tr><td>مؤشر COT للصناديق (${c.weeks} أسبوع)</td><td><b>${c.mmIdx}%</b></td><td>26 أسبوع: ${c.mmIdx26}%</td></tr>
      <tr><td>صافي البنوك Swap Dealers</td><td class="${L.sw >= 0 ? "up" : "down"}">${k(L.sw)}</td><td>المؤشر ${c.swIdx}%</td></tr>
      <tr><td>العقود المفتوحة Open Interest</td><td>${k(L.oi)}</td><td>${L.dOI >= 0 ? "+" : ""}${k(L.dOI)}</td></tr>
    </tbody></table>
    <canvas id="cot-chart" class="cot-chart"></canvas>
    <p class="g-note">صافي مراكز الصناديق خلال 3 سنوات. مؤشر COT = موقع صافي المراكز الحالي بين أدنى وأعلى قيمة في الفترة (0–100%). التقرير أسبوعي ويتأخر 3 أيام، ويخص عقود COMEX الآجلة وليس الذهب الفوري مباشرة.</p>`;
  drawCOT(c);
}

function renderNews(d) {
  const ev = goldNews(d), now = Date.now();
  const rk = newsRiskNow();
  const list = ev.map((e) => {
    const past = e.t.getTime() < now - 60 * 60e3;
    const mins = Math.round((e.t.getTime() - now) / 60e3);
    const cd = mins > 0 && mins < 48 * 60 ? ` · بعد ${mins >= 60 ? Math.floor(mins / 60) + "س " : ""}${mins % 60}د` : "";
    return `<li class="news-ev ${e.impact === "High" ? "hi" : "md"}${past ? " past" : ""}"><bdi dir="ltr" class="ev-date">${fmtTime(e.t, { weekday: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" })}</bdi>
      <span class="ev-imp">${e.impact === "High" ? "قوي" : "متوسط"}</span><p><b>${e.title}</b>${cd}<br><small>التوقع ${e.forecast || "—"} · السابق ${e.previous || "—"}</small></p></li>`;
  }).join("");
  document.getElementById("macro-news").innerHTML = `
    ${rk ? `<div class="g-line sell"><b>⚠ خبر قوي قريب: ${rk.title} — ${rk.when}</b><p>تجنّب الدخول قبل الخبر بـ ${gsSettings().newsMin} دقيقة وحتى 15 دقيقة بعده (من الإعدادات).</p></div>` : `<div class="g-line buy"><b>لا يوجد خبر أمريكي قوي خلال ${gsSettings().newsMin} دقيقة القادمة</b></div>`}
    <ul class="astro-events news-list">${list || "<li>لا توجد أحداث أمريكية مهمة هذا الأسبوع في التقويم</li>"}</ul>
    <p class="g-note">المصدر: تقويم ForexFactory الأسبوعي (الأخبار الأمريكية متوسطة وقوية التأثير، لأنها الأكثر تأثيرًا على الذهب) · آخر تحديث ${fmtTime(d.at, { hour: "2-digit", minute: "2-digit" })}${d.cached ? " · محفوظ" : ""}. الأوقات حسب منطقتك الزمنية في الإعدادات.</p>`;
}

async function runMacro(silent) {
  if (!silent && typeof haptic === "function") haptic();
  const st = document.getElementById("macro-status"), btn = document.getElementById("macro-run");
  btn.disabled = true; st.classList.remove("err"); st.textContent = "جارٍ جلب البيانات من المصادر الرسمية…";
  const errs = [];
  await Promise.all([
    loadMacroData().then((m) => { macroLast = m; renderMacro(m); }).catch(() => errs.push("الارتباطات")),
    loadCOT().then((r) => { cotLast = analyzeCOT(r.rows); renderCOT(cotLast, r.cached); if (typeof tgOnCOT === "function") tgOnCOT(cotLast); }).catch(() => errs.push("COT")),
    loadNews(!silent).then((d) => { renderNews(d); if (typeof tgOnNews === "function") tgOnNews(); }).catch(() => errs.push("الأخبار")),
  ]);
  document.getElementById("macro-result").hidden = false;
  st.textContent = errs.length ? `تعذّر جلب: ${errs.join("، ")} — تحقق من الاتصال` : `تم التحديث · ${fmtTime(new Date(), { hour: "2-digit", minute: "2-digit" })}`;
  st.classList.toggle("err", !!errs.length);
  btn.disabled = false;
}

document.addEventListener("DOMContentLoaded", () => {
  loadNews(false).catch(() => {});
  window.addEventListener("resize", () => cotLast && document.getElementById("cot-chart") && drawCOT(cotLast));
});
