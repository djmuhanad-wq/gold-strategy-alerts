/* User settings + shared data helpers (Yahoo Finance fallback, bar aggregation, timezone formatting). */
const GS_SET_KEY = "gs_settings";
const GS_DEFAULTS = { tz: "auto", buy: 65, sell: 35, ictGrade: "B", newsMin: 60, balance: 10000, riskPct: 1, contract: 100, spread: 0.3, vpBins: 40, vpBars: 200 };
const GRADE_ORDER = { "A+": 3, A: 2, B: 1, C: 0 };
const TZ_LIST = ["auto", "Asia/Hebron", "Asia/Jerusalem", "Asia/Amman", "Asia/Riyadh", "Asia/Dubai", "Asia/Baghdad", "Africa/Cairo", "Europe/Istanbul", "Europe/London", "Europe/Berlin", "America/New_York", "America/Chicago", "Asia/Tokyo", "Asia/Shanghai", "Australia/Sydney", "UTC"];

function gsSettings() {
  try { return { ...GS_DEFAULTS, ...JSON.parse(localStorage.getItem(GS_SET_KEY) || "{}") }; } catch { return { ...GS_DEFAULTS }; }
}
function gsTZ() {
  const t = gsSettings().tz;
  return t === "auto" ? Intl.DateTimeFormat().resolvedOptions().timeZone : t;
}
function fmtTime(d, opts = { weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) {
  try { return new Date(d).toLocaleString("en-GB", { ...opts, timeZone: gsTZ(), hour12: false }); }
  catch { return new Date(d).toLocaleString("en-GB", { ...opts, hour12: false }); }
}
function signalFromScore(score) {
  const s = gsSettings();
  return score >= s.buy ? "buy" : score <= s.sell ? "sell" : "wait";
}
function gradeAllowed(g) { return GRADE_ORDER[g] >= GRADE_ORDER[gsSettings().ictGrade]; }

async function fetchJSON(url, ms = 20000) {
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.json();
  } finally { clearTimeout(to); }
}

/* Yahoo Finance chart API. Gold here is COMEX GC futures (GC=F), not spot. */
async function fetchYahoo(symbol, interval, range) {
  const path = `/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${interval}&range=${range}`;
  let d;
  try { d = await fetchJSON("https://query1.finance.yahoo.com" + path); } catch { d = await fetchJSON("https://query2.finance.yahoo.com" + path); }
  const r = d.chart.result[0], q = r.indicators.quote[0];
  const bars = [];
  r.timestamp.forEach((t, i) => {
    const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i];
    if ([o, h, l, c].every((v) => v != null && v > 0) && h >= l) bars.push({ t: new Date(t * 1000), o, h, l, c, v: q.volume[i] || 0, live: false });
  });
  if (bars.length && r.meta.regularMarketTime && Date.now() / 1000 - r.meta.regularMarketTime < 600) bars[bars.length - 1].live = true;
  return bars;
}

/* Aggregate bars into buckets of `hours` (UTC aligned); the last bucket is marked live if incomplete. */
function aggregateBars(bars, hours) {
  const ms = hours * 3600 * 1000, out = [];
  let cur = null;
  bars.forEach((b) => {
    const k = Math.floor(b.t.getTime() / ms) * ms;
    if (!cur || cur.k !== k) { cur = { k, t: new Date(k), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v, live: false }; out.push(cur); }
    else { cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.v += b.v; }
  });
  return out;
}

function renderSettings() {
  const s = gsSettings();
  const el = document.getElementById("set-tz");
  if (!el.options.length) TZ_LIST.forEach((z) => el.add(new Option(z === "auto" ? `Auto (${Intl.DateTimeFormat().resolvedOptions().timeZone})` : z, z)));
  el.value = TZ_LIST.includes(s.tz) ? s.tz : "auto";
  ["buy", "sell", "newsMin", "balance", "riskPct", "contract", "spread", "vpBins", "vpBars"].forEach((k) => { document.getElementById("set-" + k).value = s[k]; });
  document.getElementById("set-ictGrade").value = s.ictGrade;
  document.getElementById("set-now").textContent = `الوقت الآن حسب الإعداد: ${fmtTime(new Date())} · نيويورك: ${clockInfo(new Date()).ny}`;
}

function saveSettings() {
  const s = gsSettings();
  const num = (k, lo, hi) => { const v = parseFloat(document.getElementById("set-" + k).value); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : s[k]; };
  const next = {
    tz: document.getElementById("set-tz").value, ictGrade: document.getElementById("set-ictGrade").value,
    buy: num("buy", 51, 95), sell: num("sell", 5, 49), newsMin: num("newsMin", 0, 720), balance: num("balance", 1, 1e9),
    riskPct: num("riskPct", 0.05, 20), contract: num("contract", 1, 100000), spread: num("spread", 0, 50), vpBins: Math.round(num("vpBins", 12, 120)), vpBars: Math.round(num("vpBars", 50, 1000)),
  };
  localStorage.setItem(GS_SET_KEY, JSON.stringify(next));
  renderSettings();
  const st = document.getElementById("set-status");
  st.textContent = `تم الحفظ · الشراء ≥ ${next.buy} · البيع ≤ ${next.sell} · أدنى درجة ICT ${next.ictGrade}`;
  if (typeof haptic === "function") haptic();
}

function resetSettings() { localStorage.removeItem(GS_SET_KEY); renderSettings(); document.getElementById("set-status").textContent = "تمت استعادة الإعدادات الافتراضية"; }

document.addEventListener("DOMContentLoaded", renderSettings);

/* Timeframe registry: minute to monthly. "1mo" is used internally (biquote treats "1M" as one minute). */
const TF_ALL = [["1m", "1 min", 60e3], ["5m", "5 min", 300e3], ["15m", "15 min", 900e3], ["30m", "30 min", 1800e3], ["1h", "1 hour", 3600e3],
  ["4h", "4 hours", 4 * 3600e3], ["1d", "Daily", 864e5], ["1w", "Weekly", 7 * 864e5], ["1mo", "Monthly", 30.44 * 864e5]];
const TF_MS = Object.fromEntries(TF_ALL.map(([k, , ms]) => [k, ms]));
const isHTF = (tf) => tf === "1d" || tf === "1w" || tf === "1mo";
const TF_MT = { "1m": "M1", "5m": "M5", "15m": "M15", "30m": "M30", "1h": "H1", "4h": "H4", "1d": "D1", "1w": "W1", "1mo": "MN" };
const tfLabel = (tf) => TF_MT[tf] || String(tf).toUpperCase();
function tfOptions(sel, selected, only) {
  const el = document.getElementById(sel);
  if (!el) return;
  el.innerHTML = TF_ALL.filter(([k]) => !only || only.includes(k)).map(([k, l]) => `<option value="${k}"${k === selected ? " selected" : ""}>${l}</option>`).join("");
}
/* Calendar aggregation of daily bars into weeks (Monday, UTC) or months; the running period is marked live. */
function aggregateCal(bars, unit) {
  const out = [];
  const keyOf = (t) => {
    const d = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), unit === "w" ? t.getUTCDate() : 1));
    if (unit === "w") d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return d.getTime();
  };
  let cur = null;
  bars.forEach((b) => {
    const k = keyOf(b.t);
    if (!cur || cur.k !== k) { cur = { k, t: new Date(k), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v, live: false }; out.push(cur); }
    else { cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.v += b.v; }
  });
  if (out.length) {
    const last = out[out.length - 1], end = new Date(last.k);
    if (unit === "w") end.setUTCDate(end.getUTCDate() + 7); else end.setUTCMonth(end.getUTCMonth() + 1);
    last.live = end.getTime() > Date.now();
  }
  return out;
}
