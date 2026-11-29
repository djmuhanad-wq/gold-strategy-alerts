/* Systematic support/resistance engine (multi-market, multi-timeframe).
   Method, from published research:
   - Levels = clusters of swing highs/lows (fractals) across timeframes; repeated tests make a level stronger
     (Osler 2000, FRBNY Economic Policy Review; Garzarelli et al. 2014, Scientific Reports: bounce probability rises with prior bounces).
   - Round numbers concentrate stop/limit orders (Osler 2003, Journal of Finance; gold: Aggarwal & Lucey 2007, Review of Financial Economics).
   - Breaks of trading ranges and polarity (role reversal) after a break (Brock, Lakonishok & LeBaron 1992; Chung & Bellotti 2021, arXiv).
   - Volume at price (Volume Profile HVN/POC) from tick volume.
   The strength score is then checked walk-forward on the market's own history: how often levels of each score bucket held. */
const LV_KEY = "gs_levels";
const LV_MARKETS = [
  ["المعادن", [["XAUUSD", "Gold"], ["XAGUSD", "Silver"], ["XPTUSD", "Platinum"], ["XPDUSD", "Palladium"], ["XCUUSD", "Copper"]]],
  ["العملات الرئيسية", [["EURUSD", "EUR/USD"], ["GBPUSD", "GBP/USD"], ["USDJPY", "USD/JPY"], ["USDCHF", "USD/CHF"], ["AUDUSD", "AUD/USD"], ["USDCAD", "USD/CAD"], ["NZDUSD", "NZD/USD"], ["DXY", "Dollar Index"]]],
  ["العملات التقاطعية", [["EURJPY", "EUR/JPY"], ["GBPJPY", "GBP/JPY"], ["EURGBP", "EUR/GBP"], ["EURCHF", "EUR/CHF"], ["EURAUD", "EUR/AUD"], ["AUDJPY", "AUD/JPY"], ["CADJPY", "CAD/JPY"]]],
  ["عملات ناشئة", [["USDTRY", "USD/TRY"], ["USDZAR", "USD/ZAR"], ["USDMXN", "USD/MXN"]]],
  ["المؤشرات", [["US500", "S&P 500"], ["USTEC", "Nasdaq 100"], ["US30", "Dow Jones"], ["UK100", "FTSE 100"], ["JP225", "Nikkei 225"], ["HK50", "Hang Seng"], ["AUS200", "ASX 200"]]],
  ["الطاقة", [["USOIL", "WTI Oil"], ["UKOIL", "Brent Oil"], ["XNGUSD", "Natural Gas"]]],
  ["الكريبتو", [["BTCUSD", "Bitcoin"], ["ETHUSD", "Ethereum"], ["SOLUSD", "Solana"], ["XRPUSD", "XRP"], ["BNBUSD", "BNB"]]],
];
const LV_NAME = Object.fromEntries(LV_MARKETS.flatMap(([, l]) => l));
const LV_ORDER = ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"];
const LV_TFW = { "1m": 0.3, "5m": 0.5, "15m": 0.8, "30m": 1, "1h": 1.3, "4h": 1.8, "1d": 2.4, "1w": 3.2 };
let lvLast = null, lvTimer = null;

function pxDec(p) { return p >= 1000 ? 2 : p >= 100 ? 2 : p >= 10 ? 3 : p >= 1 ? 4 : 5; }
function fmtP(n, ref) { const d = pxDec(ref || n); return Number(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }); }
function roundStep(p) { return p >= 10 ? Math.pow(10, Math.floor(Math.log10(p)) - 1) : p >= 1 ? 0.01 : 0.001; }

function lvATR(bars, n = 14) {
  const tr = bars.map((b, i) => (i ? Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1].c), Math.abs(b.l - bars[i - 1].c)) : b.h - b.l));
  const out = []; let a = 0;
  tr.forEach((x, i) => { a = i < n ? (a * i + x) / (i + 1) : (a * (n - 1) + x) / n; out.push(a); });
  return out;
}

/* Fractal swing points with their reaction size (move away over the next 10 bars, in ATR). */
function lvPivots(bars, tf, k = 3) {
  const atr = lvATR(bars), out = [];
  for (let i = k; i < bars.length - k; i++) {
    const b = bars[i];
    let hi = true, lo = true;
    for (let j = i - k; j <= i + k; j++) { if (j === i) continue; if (bars[j].h >= b.h) hi = false; if (bars[j].l <= b.l) lo = false; }
    if (!hi && !lo) continue;
    const end = Math.min(bars.length, i + 11);
    let ext = hi ? b.h : b.l;
    for (let j = i + 1; j < end; j++) ext = hi ? Math.min(ext, bars[j].l) : Math.max(ext, bars[j].h);
    const react = Math.min(5, Math.abs((hi ? b.h : b.l) - ext) / (atr[i] || 1));
    if (hi) out.push({ p: b.h, type: "H", tf, t: b.t, i, react, frac: i / bars.length });
    if (lo) out.push({ p: b.l, type: "L", tf, t: b.t, i, react, frac: i / bars.length });
  }
  return out;
}

/* Previous period extremes (day / week / month) from daily bars. */
function lvPeriodLevels(day) {
  const out = [];
  if (!day || day.length < 3) return out;
  const done = day.filter((b) => !b.live);
  const pd = done[done.length - 1];
  if (pd) out.push({ p: pd.h, name: "PDH" }, { p: pd.l, name: "PDL" });
  [["w", "PWH", "PWL"], ["m", "PMH", "PML"]].forEach(([u, h, l]) => {
    const ag = aggregateCal(day, u).filter((b) => !b.live);
    const x = ag[ag.length - 1];
    if (x) out.push({ p: x.h, name: h }, { p: x.l, name: l });
  });
  return out;
}

/* Test episodes of a level on the base timeframe: price enters the band, then leaves it.
   held = left on the side it came from, broke = closed beyond the level by 0.25 ATR. */
function lvTests(bars, L, tol, atr, from = 0) {
  let inBand = false, side = 0, held = 0, broke = 0, tests = 0, last = null;
  for (let i = Math.max(1, from); i < bars.length; i++) {
    const b = bars[i], touch = b.l <= L + tol && b.h >= L - tol;
    if (!inBand && touch) { inBand = true; side = bars[i - 1].c >= L ? 1 : -1; }
    if (inBand) {
      if (side > 0 ? b.c < L - 0.25 * atr[i] : b.c > L + 0.25 * atr[i]) { broke++; tests++; inBand = false; last = { i, out: "break" }; }
      else if (side > 0 ? b.l > L + tol : b.h < L - tol) { held++; tests++; inBand = false; last = { i, out: "hold" }; }
    }
  }
  return { tests, held, broke, last };
}

/* Build ranked levels. sources = [{tf, bars}], base = trading timeframe bars. */
function lvBuild(sources, base, day, vp, livePx) {
  const atrB = lvATR(base), atr = atrB[atrB.length - 1];
  const ref = sources[sources.length - 1];
  const atrRef = lvATR(ref.bars).slice(-1)[0];
  const tol = Math.max(0.3 * atr, 0.12 * atrRef);
  const price = livePx || base[base.length - 1].c;
  let piv = [];
  sources.forEach((s) => (piv = piv.concat(lvPivots(s.bars, s.tf, s.tf === "1w" || s.tf === "1d" ? 2 : 3))));
  piv.sort((a, b) => a.p - b.p);
  const cl = [];
  piv.forEach((p) => {
    const c = cl[cl.length - 1];
    if (c && p.p - c.lo <= 2 * tol) { c.pts.push(p); c.hiP = p.p; }
    else cl.push({ lo: p.p, hiP: p.p, pts: [p] });
  });
  const per = lvPeriodLevels(day);
  const rs = roundStep(price);
  const span = Math.max(...base.map((b) => b.h)) - Math.min(...base.map((b) => b.l));
  const levels = cl.map((c) => {
    const w = c.pts.map((p) => LV_TFW[p.tf] * (0.5 + p.react / 5));
    const W = w.reduce((s, x) => s + x, 0);
    const L = c.pts.reduce((s, p, i) => s + p.p * w[i], 0) / W;
    const tfs = [...new Set(c.pts.map((p) => p.tf))].sort((a, b) => LV_ORDER.indexOf(a) - LV_ORDER.indexOf(b));
    const topTf = Math.max(...c.pts.map((p) => LV_TFW[p.tf]));
    const react = c.pts.reduce((s, p) => s + p.react, 0) / c.pts.length;
    const recency = Math.max(...c.pts.map((p) => p.frac));
    const flip = c.pts.some((p) => p.type === "H") && c.pts.some((p) => p.type === "L");
    const t = lvTests(base, L, tol, atrB);
    const near = (x) => Math.abs(x - L) <= tol * 1.2;
    const per1 = per.filter((x) => near(x.p)).map((x) => x.name);
    const rn = Math.round(L / rs) * rs, rnHalf = Math.round(L / (rs / 2)) * (rs / 2);
    const round = near(rn) ? "major" : near(rnHalf) ? "minor" : null;
    const hvn = vp ? (near(vp.poc) ? "POC" : vp.hvn.some(near) ? "HVN" : null) : null;
    const parts = {
      touches: 25 * Math.min(1, Math.log2(1 + c.pts.length) / 3),
      tf: 15 * Math.min(1, topTf / 3.2),
      react: 15 * Math.min(1, react / 3),
      hold: t.tests >= 2 ? 15 * t.held / t.tests : t.tests === 1 ? 5 * (t.held ? 1 : 0) : 0,
      recency: 10 * recency,
      round: round === "major" ? 6 : round === "minor" ? 3 : 0,
      volume: hvn === "POC" ? 6 : hvn ? 4 : 0,
      period: Math.min(6, per1.length * 3),
      flip: flip ? 4 : 0,
    };
    const score = Math.min(100, Math.round(Object.values(parts).reduce((s, x) => s + x, 0)));
    return { L, score, parts, n: c.pts.length, tfs, react, flip, tests: t, per: per1, round: round ? rn : null, hvn, side: L < price ? "S" : "R" };
  }).filter((l) => Math.abs(l.L - price) <= Math.max(span * 0.9, 6 * atr));
  /* merge levels closer than tol (keep the stronger) */
  levels.sort((a, b) => b.score - a.score);
  const kept = [];
  levels.forEach((l) => { if (!kept.some((k) => Math.abs(k.L - l.L) < 1.5 * tol)) kept.push(l); });
  const sup = kept.filter((l) => l.side === "S").sort((a, b) => b.L - a.L).slice(0, 8);
  const res = kept.filter((l) => l.side === "R").sort((a, b) => a.L - b.L).slice(0, 8);
  sup.forEach((l, i) => (l.name = "S" + (i + 1)));
  res.forEach((l, i) => (l.name = "R" + (i + 1)));
  return { sup, res, price, atr, tol };
}

/* Recent events on the trading timeframe: break, retest of a broken level, rejection (false break), bounce. */
function lvEvents(base, lv) {
  const atr = lvATR(base), n = base.length, ev = [];
  const look = Math.min(30, n - 2);
  [...lv.sup, ...lv.res].forEach((l) => {
    const L = l.L, tol = lv.tol;
    let broken = null;
    for (let i = n - look; i < n; i++) {
      const b = base[i], p = base[i - 1], a = atr[i];
      if (p.c <= L && b.c > L + 0.25 * a) { broken = { dir: 1, i }; ev.push({ i, t: b.t, l, kind: "breakUp" }); continue; }
      if (p.c >= L && b.c < L - 0.25 * a) { broken = { dir: -1, i }; ev.push({ i, t: b.t, l, kind: "breakDn" }); continue; }
      if (broken && i > broken.i + 1) {
        if (broken.dir > 0 && b.l <= L + tol && b.c > L) { ev.push({ i, t: b.t, l, kind: "retestUp" }); broken = null; continue; }
        if (broken.dir < 0 && b.h >= L - tol && b.c < L) { ev.push({ i, t: b.t, l, kind: "retestDn" }); broken = null; continue; }
      }
      if (b.l < L - 0.1 * a && b.c > L && p.c > L) ev.push({ i, t: b.t, l, kind: "sweepUp" });
      else if (b.h > L + 0.1 * a && b.c < L && p.c < L) ev.push({ i, t: b.t, l, kind: "sweepDn" });
      else if (!broken && b.l <= L + tol && b.c > L + 0.2 * a && b.c > b.o && p.c > L) ev.push({ i, t: b.t, l, kind: "bounceUp" });
      else if (!broken && b.h >= L - tol && b.c < L - 0.2 * a && b.c < b.o && p.c < L) ev.push({ i, t: b.t, l, kind: "bounceDn" });
    }
  });
  return ev.sort((a, b) => a.i - b.i);
}
const LV_EV = {
  breakUp: ["▲ اختراق", "up", "إغلاق فوق المستوى بأكثر من 0.25 ATR"], breakDn: ["▼ كسر", "down", "إغلاق تحت المستوى بأكثر من 0.25 ATR"],
  retestUp: ["✔ إعادة اختبار ناجحة (شراء)", "up", "عاد السعر للمستوى المخترق وأغلق فوقه: المقاومة صارت دعمًا"],
  retestDn: ["✔ إعادة اختبار ناجحة (بيع)", "down", "عاد السعر للمستوى المكسور وأغلق تحته: الدعم صار مقاومة"],
  sweepUp: ["↺ كسر كاذب للدعم (رفض)", "up", "ذيل تحت الدعم ثم إغلاق فوقه"], sweepDn: ["↺ اختراق كاذب للمقاومة (رفض)", "down", "ذيل فوق المقاومة ثم إغلاق تحتها"],
  bounceUp: ["↑ ارتداد من دعم", "up", "لمس الدعم وإغلاق صاعد بعيدًا عنه"], bounceDn: ["↓ ارتداد من مقاومة", "down", "لمس المقاومة وإغلاق هابط بعيدًا عنها"],
};

/* Walk-forward check on the market's own history (base timeframe only, no look-ahead):
   at checkpoints the levels are rebuilt from past bars, then the first later test of each level is scored as held / broke.
   Control: random prices inside the same range tested by the same rule. */
function lvValidate(base, tf) {
  const n = base.length, atr = lvATR(base), out = { strong: [0, 0], mid: [0, 0], weak: [0, 0], rnd: [0, 0] };
  if (n < 260) return null;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const step = Math.max(20, Math.floor(n / 25)), H = Math.min(120, step * 3);
  for (let t = 200; t + 10 < n; t += step) {
    const past = base.slice(0, t);
    const lv = lvBuild([{ tf, bars: past }], past, null, volumeProfile(past.slice(-200), 40));
    const fut = base.slice(t - 1, Math.min(n, t + H));
    const fa = atr.slice(t - 1, t - 1 + fut.length);
    const run = (L) => lvFirst(fut, L, lv.tol, fa);
    [...lv.sup.slice(0, 4), ...lv.res.slice(0, 4)].forEach((l) => {
      const o = run(l.L);
      if (!o) return;
      const b = l.score >= 65 ? out.strong : l.score >= 45 ? out.mid : out.weak;
      b[1]++; if (o === "hold") b[0]++;
    });
    const hi = Math.max(...past.slice(-200).map((b) => b.h)), lo = Math.min(...past.slice(-200).map((b) => b.l));
    for (let k = 0; k < 8; k++) { const o = run(lo + rnd() * (hi - lo)); if (o) { out.rnd[1]++; if (o === "hold") out.rnd[0]++; } }
  }
  return out;
}
function lvFirst(bars, L, tol, atr) {
  let inBand = false, side = 0;
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i], touch = b.l <= L + tol && b.h >= L - tol;
    if (!inBand && touch) { inBand = true; side = bars[i - 1].c >= L ? 1 : -1; }
    if (inBand) {
      if (side > 0 ? b.c < L - 0.25 * atr[i] : b.c > L + 0.25 * atr[i]) return "break";
      if (side > 0 ? b.l > L + tol : b.h < L - tol) return "hold";
    }
  }
  return null;
}

/* Trade plan: confirmed retest > rejection / bounce at a strong level; otherwise pending orders at the strongest nearby levels. */
function lvPlan(lv, ev, base, sym) {
  const n = base.length, price = lv.price, atr = lv.atr, stopBuf = lv.tol + 0.5 * atr;
  const fresh = ev.filter((e) => e.i >= n - 3 && /retest|sweep|bounce/.test(e.kind));
  const ladderUp = (x) => [...lv.res].filter((l) => l.L > x + lv.tol).sort((a, b) => a.L - b.L);
  const ladderDn = (x) => [...lv.sup].filter((l) => l.L < x - lv.tol).sort((a, b) => b.L - a.L);
  const mk = (dir, entry, l, why, kind) => {
    const stop = dir > 0 ? l.L - stopBuf : l.L + stopBuf;
    const tg = dir > 0 ? ladderUp(entry) : ladderDn(entry);
    const risk = Math.abs(entry - stop);
    const tp1 = tg[0] ? tg[0].L : entry + dir * 2 * risk, tp2 = tg[1] ? tg[1].L : entry + dir * 3 * risk;
    return { dir, entry, stop, tp1, tp2, rr: Math.abs(tp1 - entry) / risk, rr2: Math.abs(tp2 - entry) / risk, l, why, kind, t1: tg[0], t2: tg[1] };
  };
  const rank = { retestUp: 3, retestDn: 3, sweepUp: 2, sweepDn: 2, bounceUp: 1, bounceDn: 1 };
  const cands = fresh.filter((e) => e.l.score >= 45).map((e) => mk(/Up$/.test(e.kind) ? 1 : -1, price, e.l, LV_EV[e.kind][0], e.kind))
    .filter((p) => p.rr >= 1.5 && (p.dir > 0
      ? price > p.stop && price >= p.l.L - lv.tol && price <= p.l.L + atr
      : price < p.stop && price <= p.l.L + lv.tol && price >= p.l.L - atr)).sort((a, b) => rank[b.kind] - rank[a.kind] || b.l.score - a.l.score);
  const nr = typeof newsRiskNow === "function" && sym === "XAUUSD" ? newsRiskNow() : null;
  if (cands.length && !nr) return { now: cands[0] };
  const bestS = [...lv.sup].filter((l) => l.score >= 50).sort((a, b) => b.L - a.L)[0] || lv.sup[0];
  const bestR = [...lv.res].filter((l) => l.score >= 50).sort((a, b) => a.L - b.L)[0] || lv.res[0];
  return {
    now: null, nr, blocked: cands[0] || null,
    buy: bestS ? mk(1, Math.min(price, bestS.L + lv.tol), bestS, "أمر شراء معلّق عند الدعم", "limit") : null,
    sell: bestR ? mk(-1, Math.max(price, bestR.L - lv.tol), bestR, "أمر بيع معلّق عند المقاومة", "limit") : null,
    brkUp: lv.res[0] ? mk(1, lv.res[0].L + 0.25 * atr, lv.res[0], "شراء بعد إغلاق فوق R1 ثم إعادة اختباره", "stop") : null,
    brkDn: lv.sup[0] ? mk(-1, lv.sup[0].L - 0.25 * atr, lv.sup[0], "بيع بعد إغلاق تحت S1 ثم إعادة اختباره", "stop") : null,
  };
}

function lvSources(tf) {
  const i = LV_ORDER.indexOf(tf);
  const hi = LV_ORDER.slice(i + 1).filter((x) => ["1h", "4h", "1d", "1w"].includes(x) || LV_ORDER.indexOf(x) <= i + 2);
  return [tf, ...hi.slice(0, 2)];
}

async function lvYahoo(sym, tf) {
  const yf = YAHOO_FALLBACK[sym], spec = YAHOO_TF[tf];
  if (!yf || !spec) return null;
  let yb = await fetchYahoo(yf, spec.i, spec.r);
  if (spec.agg) yb = aggregateBars(yb, spec.agg);
  return { bars: yb, source: `Yahoo ${yf} (${yahooKind(yf)})` };
}

async function lvFetch(tf, sym) {
  let d = await fetchBars(tf, 1000, sym).catch((e) => ({ err: e, bars: [] }));
  if (d.bars.length < 120) {
    const y = await lvYahoo(sym, tf).catch(() => null);
    if (y && y.bars.length > d.bars.length) d = y;
  }
  if (!d.bars.length) throw d.err || new Error(`لا توجد بيانات ${sym} ${tfLabel(tf)}`);
  return d;
}

/* Full level analysis for one market/timeframe (no history validation). Used by the tab and the Telegram scanner. */
async function lvAnalyze(sym, tf) {
  const tfs = lvSources(tf);
  const [data, day] = await Promise.all([Promise.all(tfs.map((x) => lvFetch(x, sym))), fetchBars("1d", 1000, sym).catch(() => null)]);
  const base = data[0].bars.filter((b) => b.h >= b.l);
  if (base.length < 120) throw new Error(`عدد الشموع المتاحة ${base.length} غير كافٍ`);
  const closed = base.filter((b) => !b.live);
  const vp = volumeProfile(closed.slice(-gsSettings().vpBars), gsSettings().vpBins);
  const sources = data.map((d, k) => ({ tf: tfs[k], bars: d.bars.filter((b) => !b.live) }));
  const lv = lvBuild(sources, closed, day ? day.bars : null, vp, base[base.length - 1].c);
  const ev = lvEvents(closed, lv);
  const m = { sym, tf, lv, ev, base: closed, live: base[base.length - 1], src: data.map((d, k) => `${tfLabel(tfs[k])}: ${d.source}${d.cached ? " (محفوظ)" : ""} · ${d.bars.length}`), tfs, source0: data[0].source };
  m.plan = lvPlan(lv, ev, closed, sym);
  return m;
}

async function runLevels(silent) {
  if (!silent && typeof haptic === "function") haptic();
  const sym = document.getElementById("lv-sym").value, tf = document.getElementById("lv-tf").value;
  const st = document.getElementById("lv-status"), btn = document.getElementById("lv-run");
  btn.disabled = true; st.classList.remove("err"); st.textContent = "جلب الشموع وحساب المستويات…";
  try {
    lvLast = await lvAnalyze(sym, tf);
    const closed = lvLast.base;
    renderLevels(lvLast);
    if (typeof tgOnLevels === "function") tgOnLevels(lvLast);
    st.textContent = "حساب الدقة التاريخية للمستويات…";
    await new Promise((r) => setTimeout(r, 20));
    let vb = closed, vs = lvLast.source0;
    const yf = YAHOO_FALLBACK[sym], spec = YAHOO_TF[tf];
    if (closed.length < 600 && yf && spec) {
      try {
        let yb = await fetchYahoo(yf, spec.i, spec.r);
        if (spec.agg) yb = aggregateBars(yb, spec.agg);
        if (tf === "1w") yb = yb.filter((b) => !aggregateCal([b], "w")[0].live);
        yb = yb.filter((b) => !b.live);
        if (yb.length > closed.length) { vb = yb.slice(-3000); vs = `Yahoo ${yf} (${yahooKind(yf)}) — تاريخ أطول من المصدر الفوري`; }
      } catch {}
    }
    lvLast.val = lvValidate(vb, tf);
    lvLast.valSrc = `${vs} · ${vb.length} شمعة`;
    renderLevels(lvLast);
    st.textContent = `تم · ${fmtTime(new Date(), { hour: "2-digit", minute: "2-digit" })} · ${closed.length} شمعة ${tfLabel(tf)}`;
    localStorage.setItem(LV_KEY, JSON.stringify({ sym, tf, auto: document.getElementById("lv-auto").checked }));
    lvCheckEvents(lvLast);
  } catch (e) {
    st.classList.add("err"); st.textContent = "تعذّر التحليل: " + (e.message || e);
  } finally { btn.disabled = false; }
}

/* In-app notification for a new event on the last closed bar (while the app is open). */
function lvCheckEvents(m) {
  const n = m.base.length, k = `${m.sym}_${m.tf}`;
  const seen = JSON.parse(localStorage.getItem(LV_KEY + "_seen") || "{}");
  const fresh = m.ev.filter((e) => e.i === n - 1 && e.l.score >= 45);
  const id = fresh.map((e) => e.kind + e.l.L.toFixed(5) + e.t.getTime()).join("|");
  if (!fresh.length || seen[k] === id) return;
  seen[k] = id; localStorage.setItem(LV_KEY + "_seen", JSON.stringify(seen));
  const body = fresh.map((e) => `${LV_EV[e.kind][0]} ${e.l.name} ${fmtP(e.l.L, m.lv.price)} (قوة ${e.l.score})`).join(" · ");
  const title = `${m.sym} ${tfLabel(m.tf)} · مستويات`;
  if (typeof hasNative === "function" && hasNative()) GSNative.notify(title, body);
  else if ("Notification" in window && Notification.permission === "granted") new Notification(title, { body });
  if (typeof tgOnEvents === "function") tgOnEvents(m, fresh);
}

function toggleLvAuto() {
  clearInterval(lvTimer);
  if (document.getElementById("lv-auto").checked) {
    if ("Notification" in window && Notification.permission === "default") Notification.requestPermission();
    lvTimer = setInterval(() => runLevels(true), Math.max(60e3, Math.min(15 * 60e3, TF_MS[document.getElementById("lv-tf").value] / 2)));
  }
  localStorage.setItem(LV_KEY, JSON.stringify({ sym: document.getElementById("lv-sym").value, tf: document.getElementById("lv-tf").value, auto: document.getElementById("lv-auto").checked }));
}

/* Background-capable alert: break → retest → confirm / fail, checked by the alert engine (Risk tab + Android job). */
function lvAddAlert(name) {
  const m = lvLast; if (!m) return;
  const l = [...m.lv.sup, ...m.lv.res].find((x) => x.name === name); if (!l) return;
  const a = loadAlerts();
  a.push({ id: Date.now() + Math.floor(Math.random() * 1000), kind: "level", sym: m.sym, price: +l.L.toFixed(6), tol: +m.lv.tol.toFixed(6), buf: +(0.25 * m.lv.atr + m.lv.tol).toFixed(6),
    side: m.lv.price >= l.L ? "above" : "below", stage: "watch", dir: m.lv.price >= l.L ? "below" : "above", note: `${l.name} ${tfLabel(m.tf)} قوة ${l.score}`, from: m.lv.price, dec: pxDec(m.lv.price) });
  saveAlerts(a);
  if (typeof hasNative === "function" && hasNative() && !GSNative.canNotify()) GSNative.requestNotify();
  if (typeof renderAlerts === "function") renderAlerts();
  if (typeof startAlertWatch === "function") startAlertWatch();
  document.getElementById("lv-msg").textContent = `تمت إضافة تنبيه ${l.name} ${fmtP(l.L, m.lv.price)}: لمس، كسر/اختراق، إعادة اختبار، تأكيد أو فشل.`;
}
function lvAlertStrong() {
  const m = lvLast; if (!m) return;
  const pick = [...m.lv.sup.slice(0, 3), ...m.lv.res.slice(0, 3)].filter((l) => l.score >= 50);
  pick.forEach((l) => lvAddAlert(l.name));
  document.getElementById("lv-msg").textContent = pick.length ? `أضيفت ${pick.length} تنبيهات للمستويات القوية القريبة (قوة ≥ 50).` : "لا توجد مستويات قريبة بقوة 50 أو أكثر.";
}

function lvRow(l, m) {
  const d = (l.L - m.lv.price) / m.lv.atr;
  const t = l.tests;
  const tags = [l.tfs.map(tfLabel).join("+"), l.flip ? "تبادل أدوار" : "", l.round ? "رقم دائري" : "", l.hvn || "", ...l.per].filter(Boolean).join(" · ");
  const buy = l.side === "S";
  return `<tr><td class="${buy ? "up" : "down"}"><b>${l.name}</b><br><small>${buy ? "شراء" : "بيع"}</small></td>
    <td><b>${fmtP(l.L, m.lv.price)}</b><br><small>${d >= 0 ? "+" : ""}${d.toFixed(1)} ATR</small></td>
    <td><div class="lv-bar"><i style="width:${l.score}%" class="${l.score >= 65 ? "s" : l.score >= 45 ? "m" : "w"}"></i></div><b>${l.score}</b>${l.score >= 65 ? " قوي" : l.score >= 45 ? " متوسط" : " ضعيف"}<br><small>${tags}</small></td>
    <td>${l.n}<br><small>${t.tests ? `صمد ${t.held}/${t.tests}` : "لم يُختبر"}</small></td>
    <td><button class="mini-btn" onclick="lvAddAlert('${l.name}')">🔔</button></td></tr>`;
}

function lvPlanHtml(p, m, title) {
  if (!p) return "";
  const f = (x) => fmtP(x, m.lv.price);
  return `<div class="g-line ${p.dir > 0 ? "up" : "down"}"><b>${title}: ${p.dir > 0 ? "شراء BUY" : "بيع SELL"} · ${p.why}</b>
    <p>الدخول <b>${f(p.entry)}</b> · الوقف <b>${f(p.stop)}</b> (خلف المستوى ${f(p.l.L)} + هامش ATR)<br>
    TP1 <b>${f(p.tp1)}</b>${p.t1 ? ` (${p.t1.name})` : " (2R)"} · ${p.rr.toFixed(1)}R · TP2 <b>${f(p.tp2)}</b>${p.t2 ? ` (${p.t2.name})` : " (3R)"} · ${p.rr2.toFixed(1)}R${p.rr < 1.5 ? `<br>⚠ العائد حتى الهدف الأول أقل من 1.5R — الدخول غير مناسب إلا إذا كان الهدف TP2` : ""}</p></div>`;
}

function renderLevels(m) {
  const lv = m.lv, f = (x) => fmtP(x, lv.price), n = m.base.length;
  const recent = m.ev.filter((e) => e.i >= n - 12).slice(-10).reverse();
  const v = m.val, pct = (b) => (b[1] ? `${(b[0] / b[1] * 100).toFixed(0)}% <small>(${b[1]})</small>` : "—");
  const p = m.plan;
  document.getElementById("lv-out").innerHTML = `
    <h4>${LV_NAME[m.sym] || m.sym} · ${m.sym} · ${tfLabel(m.tf)} · ${f(lv.price)}</h4>
    <p class="smc-meta">ATR ${f(lv.atr)} · سماحية المستوى ±${f(lv.tol)} · المستويات من ${m.tfs.map(tfLabel).join(" + ")} + أعلى/أدنى اليوم والأسبوع والشهر السابق + الأرقام الدائرية + Volume Profile</p>
    ${p.now ? lvPlanHtml(p.now, m, "التوصية الآن") : `<div class="g-line gold"><b>التوصية الآن: انتظار</b><p>${p.nr ? `⚠ خبر قوي قريب (${p.nr.title} ${p.nr.when}) — لا دخول قبل الخبر.` : p.blocked ? "يوجد حدث على مستوى، لكن العائد حتى المستوى التالي أقل من 1.5R." : "لا يوجد ارتداد أو رفض أو إعادة اختبار مؤكدة على آخر 3 شموع عند مستوى قوي."} الخطط المعلّقة:</p></div>
      ${lvPlanHtml(p.buy, m, "شراء من الدعم")}${lvPlanHtml(p.sell, m, "بيع من المقاومة")}${lvPlanHtml(p.brkUp, m, "سيناريو الاختراق")}${lvPlanHtml(p.brkDn, m, "سيناريو الكسر")}`}
    <canvas id="lv-chart" class="smc-chart"></canvas>
    <h4>سلّم المستويات (المتتالية)</h4>
    <table class="levels lv-t"><thead><tr><th></th><th>السعر</th><th>القوة / المصادر</th><th>لمسات</th><th></th></tr></thead><tbody>
      ${[...lv.res].reverse().map((l) => lvRow(l, m)).join("")}
      <tr class="lv-now"><td colspan="5">السعر الحالي <b>${f(lv.price)}</b></td></tr>
      ${lv.sup.map((l) => lvRow(l, m)).join("")}
    </tbody></table>
    <button class="gold-btn smc-run" onclick="lvAlertStrong()">🔔 تنبيهات المستويات القوية القريبة</button>
    <p class="smc-status" id="lv-msg"></p>
    <h4>آخر الأحداث على ${tfLabel(m.tf)}</h4>
    ${recent.length ? `<ul class="smc-list">${recent.map((e) => `<li class="${LV_EV[e.kind][1]}"><b>${LV_EV[e.kind][0]}</b> ${e.l.name} ${f(e.l.L)} · <bdi dir="ltr">${fmtTime(e.t, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</bdi><br><small>${LV_EV[e.kind][2]}</small></li>`).join("")}</ul>` : `<p class="g-note">لا أحداث على آخر 12 شمعة.</p>`}
    <h4>هل تصمد المستويات فعلًا؟ (اختبار تاريخي على ${m.sym} ${tfLabel(m.tf)})</h4>
    ${m.valSrc ? `<p class="smc-meta">بيانات الاختبار: ${m.valSrc}</p>` : ""}
    ${v ? `<table class="levels"><thead><tr><th>الفئة</th><th>نسبة الصمود عند أول اختبار</th></tr></thead><tbody>
      <tr><td>قوي (≥ 65)</td><td>${pct(v.strong)}</td></tr><tr><td>متوسط (45–64)</td><td>${pct(v.mid)}</td></tr><tr><td>ضعيف (&lt; 45)</td><td>${pct(v.weak)}</td></tr>
      <tr><td>أسعار عشوائية (مقارنة)</td><td>${pct(v.rnd)}</td></tr></tbody></table>
      <p class="g-note">كل نقطة فحص تبني المستويات من الشموع السابقة فقط، ثم تقيس أول اختبار لاحق: صمود = خروج السعر من نفس الجهة، كسر = إغلاق خلف المستوى بـ 0.25 ATR. الفحص على هذا الإطار وحده (بدون الأطر الأعلى). إذا لم تتفوق الفئة القوية على الأسعار العشوائية فلا أفضلية للمستويات على هذا السوق والإطار.</p>` : `<p class="g-note">${m.val === undefined ? "جارٍ الحساب…" : "التاريخ المتاح أقصر من 260 شمعة."}</p>`}
    <h4>طريقة الحساب</h4>
    <ol class="smc-list">
      <li>قمم وقيعان Fractal (3 شموع على كل جانب، 2 لليومي والأسبوعي) على ${m.tfs.map(tfLabel).join(" و")}، مع حجم الارتداد بعد كل نقطة بوحدات ATR.</li>
      <li>تجميع النقاط المتقاربة (ضمن ±${f(lv.tol)}) في مستوى واحد بمتوسط مرجّح بالإطار وقوة الارتداد.</li>
      <li>القوة (0–100): عدد اللمسات 25، أعلى إطار 15، قوة الارتداد 15، نسبة الصمود في الاختبارات السابقة 15، الحداثة 10، رقم دائري 6، POC/HVN 6، أعلى/أدنى الفترة السابقة 6، تبادل الأدوار 4.</li>
      <li>الدور: تحت السعر = دعم (شراء)، فوقه = مقاومة (بيع). الكسر = إغلاق خلفه بـ 0.25 ATR، وإعادة الاختبار = عودة للمستوى وإغلاق في اتجاه الكسر.</li>
      <li>الوقف خلف المستوى بالسماحية + 0.5 ATR، والأهداف هي المستويات التالية في السلّم، ولا توصية إذا كان العائد أقل من 1.5R.</li>
    </ol>
    <p class="g-note">المراجع: Osler (2000) FRBNY Economic Policy Review · Osler (2003) Journal of Finance · Aggarwal & Lucey (2007) Review of Financial Economics (الحواجز النفسية في الذهب) · Brock, Lakonishok & LeBaron (1992) Journal of Finance · Garzarelli et al. (2014) Scientific Reports · Chung & Bellotti (2021) arXiv:2101.07410.</p>
    <p class="g-note">البيانات: ${m.src.join(" · ")}. الفوليوم Tick Volume من المزوّد. التوصية آلية وليست نصيحة مالية.</p>`;
  drawLevelsChart(m);
}

function drawLevelsChart(m) {
  const cv = document.getElementById("lv-chart"); if (!cv) return;
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, Hh = cv.clientHeight;
  cv.width = W * dpr; cv.height = Hh * dpr;
  const g = cv.getContext("2d"); g.scale(dpr, dpr);
  const bars = m.base.slice(-120), lv = m.lv;
  const ls = [...lv.sup, ...lv.res];
  let hi = Math.max(...bars.map((b) => b.h)), lo = Math.min(...bars.map((b) => b.l));
  ls.forEach((l) => { if (Math.abs(l.L - lv.price) < (hi - lo)) { hi = Math.max(hi, l.L); lo = Math.min(lo, l.L); } });
  const pad = (hi - lo) * 0.05; hi += pad; lo -= pad;
  const y = (p) => 8 + (hi - p) / (hi - lo) * (Hh - 16), bw = (W - 60) / bars.length;
  ls.forEach((l) => {
    if (l.L > hi || l.L < lo) return;
    const a = 0.25 + l.score / 140;
    g.fillStyle = l.side === "S" ? `rgba(25,226,138,${a * 0.35})` : `rgba(255,90,95,${a * 0.35})`;
    g.fillRect(0, y(l.L + lv.tol), W - 60, Math.max(1, y(l.L - lv.tol) - y(l.L + lv.tol)));
    g.strokeStyle = l.side === "S" ? `rgba(93,255,180,${a})` : `rgba(255,143,147,${a})`; g.lineWidth = l.score >= 65 ? 1.6 : 0.8;
    g.beginPath(); g.moveTo(0, y(l.L)); g.lineTo(W - 60, y(l.L)); g.stroke();
    g.fillStyle = g.strokeStyle; g.font = "10px sans-serif"; g.fillText(`${l.name} ${l.score}`, W - 57, y(l.L) + 3);
  });
  bars.forEach((b, i) => {
    const x = i * bw + bw / 2, up = b.c >= b.o;
    g.strokeStyle = g.fillStyle = up ? "#19e28a" : "#ff5a5f";
    g.beginPath(); g.moveTo(x, y(b.h)); g.lineTo(x, y(b.l)); g.stroke();
    g.fillRect(x - bw * 0.35, y(Math.max(b.o, b.c)), bw * 0.7, Math.max(1, Math.abs(y(b.o) - y(b.c))));
  });
  const off = m.base.length - bars.length;
  m.ev.filter((e) => e.i >= off).forEach((e) => {
    const x = (e.i - off) * bw + bw / 2, up = LV_EV[e.kind][1] === "up";
    g.fillStyle = up ? "#5dffb4" : "#ff8f93"; g.font = "11px sans-serif";
    g.fillText(/retest/.test(e.kind) ? "R" : /break/.test(e.kind) ? (up ? "▲" : "▼") : /sweep/.test(e.kind) ? "↺" : "•", x - 4, up ? y(m.base[e.i].l) + 12 : y(m.base[e.i].h) - 4);
  });
  g.strokeStyle = "#f7d774"; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(0, y(lv.price)); g.lineTo(W - 60, y(lv.price)); g.stroke(); g.setLineDash([]);
}

document.addEventListener("DOMContentLoaded", () => {
  const sel = document.getElementById("lv-sym"); if (!sel) return;
  sel.innerHTML = LV_MARKETS.map(([g, l]) => `<optgroup label="${g}">${l.map(([s, nm]) => `<option value="${s}">${nm} · ${s}</option>`).join("")}</optgroup>`).join("");
  const saved = JSON.parse(localStorage.getItem(LV_KEY) || "{}");
  tfOptions("lv-tf", saved.tf || "1h", LV_ORDER);
  if (saved.sym && LV_NAME[saved.sym]) sel.value = saved.sym;
  if (saved.auto) { document.getElementById("lv-auto").checked = true; toggleLvAuto(); }
});
