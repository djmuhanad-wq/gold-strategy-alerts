/* SMC + Wyckoff engine on live XAUUSD candles (biquote.io, no key). */
const SMC_API = "https://biquote.io/api/XAUUSD/ohlc";
const SMC_KEY = "gs_smc";
const SMC_HTF = { "1m": "15m", "5m": "1h", "15m": "4h", "30m": "4h", "1h": "4h", "4h": "1d", "1d": "1w", "1w": "1mo", "1mo": null };
const SWING = 3;
const YAHOO_FALLBACK = { XAUUSD: "GC=F", XAGUSD: "SI=F", XPTUSD: "PL=F", XPDUSD: "PA=F", XCUUSD: "HG=F", USOIL: "CL=F", UKOIL: "BZ=F", XNGUSD: "NG=F",
  US500: "ES=F", USTEC: "NQ=F", US30: "YM=F", UK100: "^FTSE", JP225: "^N225", HK50: "^HSI", AUS200: "^AXJO", DXY: "DX-Y.NYB",
  BTCUSD: "BTC-USD", ETHUSD: "ETH-USD", SOLUSD: "SOL-USD", XRPUSD: "XRP-USD", BNBUSD: "BNB-USD",
  EURUSD: "EURUSD=X", GBPUSD: "GBPUSD=X", USDJPY: "JPY=X", USDCHF: "CHF=X", AUDUSD: "AUDUSD=X", USDCAD: "CAD=X", NZDUSD: "NZDUSD=X", EURJPY: "EURJPY=X", GBPJPY: "GBPJPY=X",
  EURGBP: "EURGBP=X", EURCHF: "EURCHF=X", EURAUD: "EURAUD=X", AUDJPY: "AUDJPY=X", CADJPY: "CADJPY=X", USDTRY: "TRY=X", USDZAR: "ZAR=X", USDMXN: "MXN=X" };
const yahooKind = (yf) => (yf === "GC=F" || yf === "SI=F" || yf === "PL=F" || yf === "PA=F" || yf === "HG=F" ? "عقود آجلة COMEX/NYMEX" : /=F$/.test(yf) ? "عقود آجلة" : yf.startsWith("^") || yf.includes(".") ? "مؤشر نقدي" : "سعر فوري");
const YAHOO_TF = { "1m": { i: "1m", r: "7d" }, "5m": { i: "5m", r: "60d" }, "15m": { i: "15m", r: "60d" }, "30m": { i: "30m", r: "60d" }, "1h": { i: "60m", r: "730d" }, "4h": { i: "60m", r: "730d", agg: 4 }, "1d": { i: "1d", r: "10y" }, "1w": { i: "1wk", r: "10y" }, "1mo": { i: "1mo", r: "max" } };
let smcView = { n: 90, shift: 0 };
let smcTimer = null;
let smcLast = null;

async function fetchBars(interval, limit, symbol = "XAUUSD") {
  if (interval === "1w" || interval === "1mo") return fetchLongBars(interval, limit, symbol);
  const cacheKey = `${SMC_KEY}_${symbol === "XAUUSD" ? "" : symbol + "_"}${interval}`;
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(`${SMC_API.replace("XAUUSD", symbol)}?interval=${interval}&limit=${limit}`, { signal: ctrl.signal });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    const bars = data.bars
      .map((b) => ({ t: new Date(b.openTime), o: +b.open, h: +b.high, l: +b.low, c: +b.close, v: +(b.tickVolume || b.volume || 0), live: !!b.isOpen }))
      .filter((b) => b.h >= b.l && b.c > 0)
      .sort((a, b) => a.t - b.t);
    if (bars.length < 2) throw new Error("empty");
    try { localStorage.setItem(cacheKey, JSON.stringify(data.bars)); } catch {}
    return { bars, cached: false, source: "biquote.io " + symbol };
  } catch (e) {
    const yf = YAHOO_FALLBACK[symbol];
    if (yf) {
      try {
        const spec = YAHOO_TF[interval];
        let bars = await fetchYahoo(yf, spec.i, spec.r);
        if (spec.agg) bars = aggregateBars(bars, spec.agg);
        if (bars.length > 30) return { bars: bars.slice(-limit), cached: false, source: `Yahoo ${yf} (${yahooKind(yf)} — مصدر احتياطي)`, fallback: true };
      } catch {}
    }
    const raw = localStorage.getItem(cacheKey);
    if (!raw) throw e;
    const bars = JSON.parse(raw)
      .map((b) => ({ t: new Date(b.openTime), o: +b.open, h: +b.high, l: +b.low, c: +b.close, v: +(b.tickVolume || 0), live: false }))
      .sort((a, b) => a.t - b.t);
    return { bars, cached: true, source: "biquote.io " + symbol + " (محفوظ)" };
  } finally {
    clearTimeout(to);
  }
}

/* Weekly: spot daily bars aggregated by calendar week. Monthly: spot daily history is too short (~2 years),
   so COMEX futures monthly bars from Yahoo are used and labelled; aggregated spot is the fallback. */
async function fetchLongBars(interval, limit, symbol) {
  const yf = YAHOO_FALLBACK[symbol], spec = YAHOO_TF[interval];
  const fromYahoo = async () => {
    const bars = await fetchYahoo(yf, spec.i, spec.r);
    const unit = interval === "1w" ? "w" : "m";
    if (bars.length) { const ag = aggregateCal(bars.slice(-1), unit); bars[bars.length - 1].live = ag[0].live; }
    return { bars: bars.slice(-limit), cached: false, source: `Yahoo ${yf} (${yahooKind(yf)})`, fallback: true };
  };
  if (interval === "1mo" && yf) { try { const r = await fromYahoo(); if (r.bars.length > 60) return r; } catch {} }
  const d = await fetchBars("1d", 1000, symbol);
  const bars = aggregateCal(d.bars, interval === "1w" ? "w" : "m");
  if (bars.length >= 60 || !yf) return { bars: bars.slice(-limit), cached: d.cached, source: d.source + (interval === "1w" ? " (أسبوعي من اليومي)" : " (شهري من اليومي)"), fallback: d.fallback };
  return fromYahoo();
}

function atrSeries(bars, n = 14) {
  const out = [];
  let a = 0;
  bars.forEach((b, i) => {
    const tr = i === 0 ? b.h - b.l : Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1].c), Math.abs(b.l - bars[i - 1].c));
    a = i < n ? (a * i + tr) / (i + 1) : (a * (n - 1) + tr) / n;
    out.push(a);
  });
  return out;
}

function findSwings(bars, L = SWING) {
  const highs = [], lows = [];
  for (let i = L; i < bars.length - L; i++) {
    let hi = true, lo = true;
    for (let k = 1; k <= L; k++) {
      if (!(bars[i].h > bars[i - k].h && bars[i].h >= bars[i + k].h)) hi = false;
      if (!(bars[i].l < bars[i - k].l && bars[i].l <= bars[i + k].l)) lo = false;
    }
    if (hi) highs.push({ i, p: bars[i].h });
    if (lo) lows.push({ i, p: bars[i].l });
  }
  return { highs, lows };
}

/* Market structure: BOS / CHoCH plus the order block left behind by each break. */
function marketStructure(bars, sw, L = SWING) {
  const events = [], obs = [];
  let trend = 0, lastHigh = null, lastLow = null, hBroken = true, lBroken = true;
  let hi = 0, li = 0;
  for (let i = 0; i < bars.length; i++) {
    while (hi < sw.highs.length && sw.highs[hi].i + L <= i) { lastHigh = sw.highs[hi++]; hBroken = false; }
    while (li < sw.lows.length && sw.lows[li].i + L <= i) { lastLow = sw.lows[li++]; lBroken = false; }
    const b = bars[i];
    if (lastHigh && !hBroken && b.c > lastHigh.p) {
      events.push({ i, dir: 1, type: trend === -1 ? "CHoCH" : "BOS", level: lastHigh.p, from: lastHigh.i });
      trend = 1; hBroken = true;
      const ob = originCandle(bars, lastHigh.i, i, 1);
      if (ob !== null) obs.push({ dir: 1, top: bars[ob].h, bottom: bars[ob].l, i: ob, created: i });
    } else if (lastLow && !lBroken && b.c < lastLow.p) {
      events.push({ i, dir: -1, type: trend === 1 ? "CHoCH" : "BOS", level: lastLow.p, from: lastLow.i });
      trend = -1; lBroken = true;
      const ob = originCandle(bars, lastLow.i, i, -1);
      if (ob !== null) obs.push({ dir: -1, top: bars[ob].h, bottom: bars[ob].l, i: ob, created: i });
    }
  }
  return { events, obs, trend, lastHigh, lastLow, hBroken, lBroken };
}

/* Last opposite candle at the extreme of the leg that produced the break. */
function originCandle(bars, from, to, dir) {
  let ext = null;
  for (let k = from; k < to; k++) {
    if (ext === null || (dir === 1 ? bars[k].l < bars[ext].l : bars[k].h > bars[ext].h)) ext = k;
  }
  if (ext === null) return null;
  for (let k = ext; k >= Math.max(from, ext - 3); k--) {
    if (dir === 1 ? bars[k].c < bars[k].o : bars[k].c > bars[k].o) return k;
  }
  return ext;
}

function activeOrderBlocks(bars, obs) {
  return obs.filter((ob) => {
    ob.touched = false;
    for (let j = ob.created + 1; j < bars.length; j++) {
      if (ob.dir === 1) {
        if (bars[j].c < ob.bottom) return false;
        if (bars[j].l <= ob.top) ob.touched = true;
      } else {
        if (bars[j].c > ob.top) return false;
        if (bars[j].h >= ob.bottom) ob.touched = true;
      }
    }
    return true;
  });
}

function fairValueGaps(bars, atr) {
  const gaps = [];
  for (let i = 2; i < bars.length; i++) {
    const min = atr[i] * 0.1;
    if (bars[i].l - bars[i - 2].h >= min) gaps.push({ dir: 1, top: bars[i].l, bottom: bars[i - 2].h, i: i - 1 });
    if (bars[i - 2].l - bars[i].h >= min) gaps.push({ dir: -1, top: bars[i - 2].l, bottom: bars[i].h, i: i - 1 });
  }
  return gaps.filter((g) => {
    for (let j = g.i + 2; j < bars.length; j++) {
      if (g.dir === 1 && bars[j].l <= g.bottom) return false;
      if (g.dir === -1 && bars[j].h >= g.top) return false;
    }
    return true;
  });
}

function liquidity(bars, sw, atr) {
  const n = bars.length, a = atr[n - 1], tol = a * 0.15;
  const after = (i, f) => bars.slice(i + 1).some(f);
  const freshHighs = sw.highs.filter((s) => s.i > n - 120 && !after(s.i, (b) => b.h > s.p));
  const freshLows = sw.lows.filter((s) => s.i > n - 120 && !after(s.i, (b) => b.l < s.p));
  const pools = [];
  const group = (list, dir) => {
    for (let x = 0; x < list.length; x++) for (let y = x + 1; y < list.length; y++) {
      if (Math.abs(list[x].p - list[y].p) <= tol) pools.push({ dir, p: dir === 1 ? Math.max(list[x].p, list[y].p) : Math.min(list[x].p, list[y].p), equal: true });
    }
  };
  group(freshHighs, 1);
  group(freshLows, -1);
  freshHighs.forEach((s) => pools.push({ dir: 1, p: s.p, equal: false }));
  freshLows.forEach((s) => pools.push({ dir: -1, p: s.p, equal: false }));

  const sweeps = [];
  for (let j = Math.max(0, n - 10); j < n; j++) {
    const b = bars[j];
    sw.highs.filter((s) => s.i < j - SWING && s.i > j - 60).forEach((s) => {
      if (b.h > s.p && b.c < s.p && !bars.slice(s.i + 1, j).some((x) => x.h > s.p)) sweeps.push({ dir: -1, i: j, p: s.p });
    });
    sw.lows.filter((s) => s.i < j - SWING && s.i > j - 60).forEach((s) => {
      if (b.l < s.p && b.c > s.p && !bars.slice(s.i + 1, j).some((x) => x.l < s.p)) sweeps.push({ dir: 1, i: j, p: s.p });
    });
  }
  return { pools, sweeps };
}

/* Wyckoff: lock a trading range, then look for climax, Spring/UTAD and SOS/SOW. */
function wyckoff(bars, atr) {
  const n = bars.length, a = atr[n - 1], K = 8;
  const W = Math.min(80, n - 40);
  const base = bars.slice(n - W, n - K);
  const support = Math.min(...base.map((b) => b.l));
  const resistance = Math.max(...base.map((b) => b.h));
  const height = resistance - support;
  const isRange = height <= a * 12 && height >= a * 2;
  const priorMove = bars[n - W].c - bars[Math.max(0, n - W - 30)].c;
  const priorTrend = priorMove > a * 3 ? 1 : priorMove < -a * 3 ? -1 : 0;
  const avgVol = base.reduce((s, b) => s + b.v, 0) / base.length || 1;
  const events = [];

  for (let j = n - W; j < n - W + Math.floor(W / 3); j++) {
    const b = bars[j];
    if (b.h - b.l > atr[j] * 1.8 && b.v > avgVol * 1.6) {
      if (b.c < b.o && b.l - support < height * 0.25) events.push({ key: "SC", i: j, p: b.l });
      if (b.c > b.o && resistance - b.h < height * 0.25) events.push({ key: "BC", i: j, p: b.h });
    }
  }
  for (let j = n - K; j < n; j++) {
    const b = bars[j];
    if (b.l < support && b.c > support) events.push({ key: "Spring", i: j, p: b.l, lowVol: b.v < avgVol });
    if (b.h > resistance && b.c < resistance) events.push({ key: "UTAD", i: j, p: b.h, lowVol: b.v < avgVol });
    if (b.c > resistance + a * 0.1) events.push({ key: "SOS", i: j, p: b.c, strong: b.v > avgVol });
    if (b.c < support - a * 0.1) events.push({ key: "SOW", i: j, p: b.c, strong: b.v > avgVol });
  }
  const has = (k) => events.some((e) => e.key === k);
  const price = bars[n - 1].c;
  const upper = price > support + height / 2;
  let acc = (priorTrend === -1 ? 2 : 0) + (has("SC") ? 2 : 0) + (has("Spring") ? 3 : 0) + (has("SOS") ? 2 : 0) + (upper ? 1 : 0);
  let dist = (priorTrend === 1 ? 2 : 0) + (has("BC") ? 2 : 0) + (has("UTAD") ? 3 : 0) + (has("SOW") ? 2 : 0) + (!upper ? 1 : 0);

  let phase, schematic = "غير محدد", bias = 0;
  if (!isRange) {
    phase = price > resistance ? "E — صعود (Markup)" : price < support ? "E — هبوط (Markdown)" : "اتجاه بدون نطاق";
    bias = price > resistance ? 1 : price < support ? -1 : 0;
  } else {
    if (acc > dist) { schematic = "تجميع (Accumulation)"; bias = 1; }
    else if (dist > acc) { schematic = "تصريف (Distribution)"; bias = -1; }
    phase = has("SOS") || has("SOW") ? "D" : has("Spring") || has("UTAD") ? "C" : events.length ? "B" : "A/B";
  }
  const conf = Math.min(100, Math.round((Math.max(acc, dist) / 10) * 100));
  return { isRange, support, resistance, phase, schematic, bias, events, conf, priorTrend };
}

function sq9Levels(pivot) {
  const root = Math.sqrt(pivot), out = [];
  for (let k = -8; k <= 8; k++) if (k) out.push({ p: Math.pow(root + (k * 45) / 180, 2), deg: Math.abs(k) * 45, dir: Math.sign(k) });
  return out;
}

function analyzeSMC(bars, htfBars, dayBars, tf = "1h", silverBars = null) {
  const closed = bars.filter((b) => !b.live);
  const n = closed.length;
  const price = bars[bars.length - 1].c;
  const atr = atrSeries(closed);
  const a = atr[n - 1];
  const sw = findSwings(closed);
  const ms = marketStructure(closed, sw);
  const obs = activeOrderBlocks(closed, ms.obs);
  const fvgs = fairValueGaps(closed, atr);
  const liq = liquidity(closed, sw, atr);
  const wy = wyckoff(closed, atr);
  let htfTrend = 0;
  if (htfBars && htfBars.length > 30) {
    const hc = htfBars.filter((b) => !b.live);
    htfTrend = marketStructure(hc, findSwings(hc)).trend;
  }

  const look = bars.slice(-50);
  const rangeHi = Math.max(...look.map((b) => b.h)), rangeLo = Math.min(...look.map((b) => b.l));
  const pd = (price - rangeLo) / (rangeHi - rangeLo || 1);

  let pivot = null, sq9 = [];
  const days = (dayBars || []).filter((b) => !b.live);
  if (days.length) {
    const d = days[days.length - 1];
    pivot = METHODS.woodie.calc(d.o, d.h, d.l, d.c).p;
    sq9 = sq9Levels(pivot);
  }

  const near = (z) => price <= z.top + a * 0.5 && price >= z.bottom - a * 0.5;
  const bullOB = obs.filter((o) => o.dir === 1 && o.bottom < price + a * 0.5).sort((x, y) => y.top - x.top);
  const bearOB = obs.filter((o) => o.dir === -1 && o.top > price - a * 0.5).sort((x, y) => x.bottom - y.bottom);
  const bullFVG = fvgs.filter((g) => g.dir === 1 && g.bottom < price).sort((x, y) => y.top - x.top);
  const bearFVG = fvgs.filter((g) => g.dir === -1 && g.top > price).sort((x, y) => x.bottom - y.bottom);
  const lastEv = ms.events[ms.events.length - 1];
  const recentSweep = liq.sweeps[liq.sweeps.length - 1];
  const onSq9 = (p) => sq9.find((s) => Math.abs(s.p - p) <= p * 0.0015);

  const F = [];
  const add = (side, pts, text) => F.push({ side, pts, text });
  if (htfTrend) add(htfTrend > 0 ? "bull" : "bear", 15, `اتجاه الإطار الأكبر ${htfTrend > 0 ? "صاعد" : "هابط"}`);
  if (ms.trend) add(ms.trend > 0 ? "bull" : "bear", 15, `هيكل السوق ${ms.trend > 0 ? "صاعد (قمم وقيعان أعلى)" : "هابط (قمم وقيعان أدنى)"}`);
  if (lastEv && lastEv.type === "CHoCH" && lastEv.i >= n - 15) add(lastEv.dir > 0 ? "bull" : "bear", 10, `تغيّر حديث في الطابع CHoCH ${lastEv.dir > 0 ? "صاعد" : "هابط"}`);
  if (pd < 0.45) add("bull", 10, `السعر في منطقة الخصم Discount (${Math.round(pd * 100)}%)`);
  else if (pd > 0.55) add("bear", 10, `السعر في منطقة العلاوة Premium (${Math.round(pd * 100)}%)`);
  if (bullOB[0] && near(bullOB[0])) add("bull", 15, `السعر عند Order Block شرائي ${fmt(bullOB[0].bottom)}–${fmt(bullOB[0].top)}`);
  if (bearOB[0] && near(bearOB[0])) add("bear", 15, `السعر عند Order Block بيعي ${fmt(bearOB[0].bottom)}–${fmt(bearOB[0].top)}`);
  if (bullFVG[0] && price <= bullFVG[0].top + a * 0.3) add("bull", 5, `السعر داخل فجوة FVG صاعدة`);
  if (bearFVG[0] && price >= bearFVG[0].bottom - a * 0.3) add("bear", 5, `السعر داخل فجوة FVG هابطة`);
  if (recentSweep) add(recentSweep.dir > 0 ? "bull" : "bear", 10, recentSweep.dir > 0 ? `سحب سيولة البائعين تحت ${fmt(recentSweep.p)} (SSL Sweep)` : `سحب سيولة المشترين فوق ${fmt(recentSweep.p)} (BSL Sweep)`);
  if (wy.bias) {
    const strong = wy.isRange ? (wy.phase === "C" || wy.phase === "D" ? 15 : 5) : 10;
    add(wy.bias > 0 ? "bull" : "bear", strong, `وايكوف: ${wy.isRange ? wy.schematic + " — المرحلة " + wy.phase : wy.phase}`);
  }
  if (pivot) add(price > pivot ? "bull" : "bear", 5, `السعر ${price > pivot ? "فوق" : "تحت"} بيفوت Woodie اليومي ${fmt(pivot)}`);
  if (bullOB[0] && onSq9(bullOB[0].top)) add("bull", 5, `توافق Order Block الشرائي مع مربع التسعة ${onSq9(bullOB[0].top).deg}°`);
  if (bearOB[0] && onSq9(bearOB[0].bottom)) add("bear", 5, `توافق Order Block البيعي مع مربع التسعة ${onSq9(bearOB[0].bottom).deg}°`);

  const set = gsSettings();
  const vp = volumeProfile(closed.slice(-set.vpBars), set.vpBins);
  if (vp) {
    if (price < vp.val - a * 0.1) add("bull", 5, `Volume Profile: السعر تحت منطقة القيمة VAL ${fmt(vp.val)} (رخيص نسبيًا)`);
    else if (price > vp.vah + a * 0.1) add("bear", 5, `Volume Profile: السعر فوق منطقة القيمة VAH ${fmt(vp.vah)} (مرتفع نسبيًا)`);
    if (bullOB[0] && Math.abs(bullOB[0].top - vp.poc) <= a * 0.5) add("bull", 5, `توافق Order Block الشرائي مع POC ${fmt(vp.poc)}`);
    if (bearOB[0] && Math.abs(bearOB[0].bottom - vp.poc) <= a * 0.5) add("bear", 5, `توافق Order Block البيعي مع POC ${fmt(vp.poc)}`);
  }
  const vpLv = vp ? [vp.poc, vp.vah, vp.val, ...vp.hvn] : [];

  const silver = silverBars ? silverBars.filter((b) => !b.live) : null;
  const ict = analyzeICT({ bars, closed, atr, a, price, sw, ms, dayBars: dayBars || bars, tf, htfTrend, silver, pools: liq.pools });
  ict.factors.forEach((f) => F.push(f));

  const bull = F.filter((f) => f.side === "bull").reduce((s, f) => s + f.pts, 0);
  const bear = F.filter((f) => f.side === "bear").reduce((s, f) => s + f.pts, 0);
  const score = Math.max(0, Math.min(100, Math.round(50 + (bull - bear) / 2)));
  const signal = signalFromScore(score);

  const targetsUp = [
    ...liq.pools.filter((p) => p.dir === 1).map((p) => p.p),
    ...ict.targetsUp,
    ...bearOB.map((o) => o.bottom),
    ...sq9.filter((s) => s.dir > 0 || s.p > price).map((s) => s.p),
    ...vpLv.filter((p) => p > price),
    rangeHi,
  ];
  const targetsDown = [
    ...liq.pools.filter((p) => p.dir === -1).map((p) => p.p),
    ...ict.targetsDown,
    ...bullOB.map((o) => o.top),
    ...sq9.filter((s) => s.dir < 0 || s.p < price).map((s) => s.p),
    ...vpLv.filter((p) => p < price),
    rangeLo,
  ];
  const plan = (dir) => {
    const m = ict.model && ict.model.dir === dir && ict.model.tradable ? ict.model : null;
    const zone = m ? { ...m.fvg, model: true } : dir === 1 ? bullOB.find((o) => o.top > price - a * 3) || bullFVG.find((g) => g.top > price - a * 3)
                           : bearOB.find((o) => o.bottom < price + a * 3) || bearFVG.find((g) => g.bottom < price + a * 3);
    let entry = price, stop;
    if (zone) {
      entry = zone.model ? (dir === 1 ? Math.min(price, m.ce) : Math.max(price, m.ce)) : dir === 1 ? Math.min(price, zone.top) : Math.max(price, zone.bottom);
      stop = zone.model ? m.stop : dir === 1 ? zone.bottom - a * 0.25 : zone.top + a * 0.25;
    } else {
      stop = entry - dir * a * 1.5;
    }
    const risk = Math.abs(entry - stop);
    const pool = (dir === 1 ? targetsUp : targetsDown).filter((p) => dir * (p - entry) >= risk).sort((x, y) => dir * (x - y));
    let tp1 = pool[0] ?? entry + dir * risk * 2;
    let tp2 = pool.find((p) => dir * (p - tp1) > a * 0.5) ?? tp1 + dir * risk;
    if (m && dir * (m.tp1 - entry) > 0 && dir * (m.dol.p - m.tp1) > 0) { tp1 = m.tp1; tp2 = m.dol.p; }
    return { dir, entry, stop, tp1, tp2, rr: Math.abs(tp1 - entry) / (risk || 1), zone };
  };

  return {
    price, atr: a, closed, sw, ict, vp, ms, obs, fvgs, liq, wy, htfTrend, pd, rangeHi, rangeLo, pivot, sq9,
    factors: F, bull, bear, score, signal, plan: signal === "sell" ? plan(-1) : signal === "buy" ? plan(1) : null,
    buyPlan: plan(1), sellPlan: plan(-1),
    triggers: { up: ms.lastHigh && !ms.hBroken ? ms.lastHigh.p : rangeHi, down: ms.lastLow && !ms.lBroken ? ms.lastLow.p : rangeLo },
  };
}

/* ---------- Chart ---------- */
function drawSMCChart(r) {
  const cv = document.getElementById("smc-chart");
  const dpr = window.devicePixelRatio || 1;
  const W = cv.clientWidth, H = 300;
  cv.width = W * dpr; cv.height = H * dpr;
  const g = cv.getContext("2d");
  g.scale(dpr, dpr);
  g.clearRect(0, 0, W, H);
  const N = Math.min(smcView.n, r.closed.length);
  smcView.shift = Math.max(0, Math.min(smcView.shift, r.closed.length - N));
  const off = r.closed.length - N - smcView.shift;
  const bars = r.closed.slice(off, off + N);
  const axis = 58, padT = 10, padB = 16;
  const plotW = W - axis;
  let hi = Math.max(...bars.map((b) => b.h)), lo = Math.min(...bars.map((b) => b.l));
  const p = r.plan;
  if (p) { hi = Math.max(hi, p.tp1, p.stop); lo = Math.min(lo, p.tp1, p.stop); }
  const span = hi - lo || 1;
  hi += span * 0.04; lo -= span * 0.04;
  const y = (v) => padT + (hi - v) / (hi - lo) * (H - padT - padB);
  const step = plotW / (N + 4);
  const x = (i) => (i - off) * step + step / 2;
  if (r.vp) {
    const vp = r.vp, mx = Math.max(...vp.vol);
    vp.vol.forEach((v, i) => {
      const y0 = y(vp.lo + (i + 1) * vp.step), y1 = y(vp.lo + i * vp.step);
      const inVA = vp.lo + i * vp.step >= vp.val - 1e-9 && vp.lo + (i + 1) * vp.step <= vp.vah + 1e-9;
      g.fillStyle = inVA ? "rgba(247,215,116,0.16)" : "rgba(247,215,116,0.07)";
      const w = v / mx * plotW * 0.28;
      g.fillRect(plotW - w, y0, w, Math.max(1, y1 - y0 - 0.5));
    });
    [["POC", vp.poc, "rgba(255,170,60,0.85)"], ["VAH", vp.vah, "rgba(247,215,116,0.5)"], ["VAL", vp.val, "rgba(247,215,116,0.5)"]].forEach(([t, v, c]) => {
      g.strokeStyle = c; g.setLineDash(t === "POC" ? [] : [2, 3]); g.beginPath(); g.moveTo(plotW * 0.6, y(v)); g.lineTo(plotW, y(v)); g.stroke(); g.setLineDash([]);
      g.fillStyle = c; g.fillText(t, plotW - 26, y(v) - 2);
    });
  }

  g.font = "10px Roboto, sans-serif";
  g.fillStyle = "rgba(247,215,116,0.55)";
  g.strokeStyle = "rgba(247,215,116,0.08)";
  for (let k = 0; k <= 5; k++) {
    const v = lo + (hi - lo) * k / 5;
    g.beginPath(); g.moveTo(0, y(v)); g.lineTo(plotW, y(v)); g.stroke();
    g.fillText(v.toFixed(1), plotW + 4, y(v) + 3);
  }

  const zone = (z, fill, stroke) => {
    const x0 = Math.max(0, x(Math.max(z.i, off)) - step / 2);
    g.fillStyle = fill; g.fillRect(x0, y(z.top), plotW - x0, y(z.bottom) - y(z.top));
    g.strokeStyle = stroke; g.strokeRect(x0, y(z.top), plotW - x0, y(z.bottom) - y(z.top));
  };
  r.fvgs.filter((z) => z.top > lo && z.bottom < hi).slice(-6).forEach((z) => zone(z, "rgba(247,215,116,0.10)", "rgba(247,215,116,0.25)"));
  r.obs.filter((z) => z.top > lo && z.bottom < hi).slice(-6).forEach((z) =>
    zone(z, z.dir > 0 ? "rgba(25,226,138,0.16)" : "rgba(255,90,95,0.16)", z.dir > 0 ? "rgba(25,226,138,0.5)" : "rgba(255,90,95,0.5)"));

  if (r.wy.isRange) {
    g.setLineDash([6, 4]); g.strokeStyle = "rgba(224,168,46,0.7)";
    [r.wy.support, r.wy.resistance].forEach((v) => { g.beginPath(); g.moveTo(0, y(v)); g.lineTo(plotW, y(v)); g.stroke(); });
    g.setLineDash([]);
  }

  const ict = r.ict;
  if (ict.ote && ict.ote.top > lo && ict.ote.bottom < hi) {
    g.fillStyle = "rgba(120,160,255,0.10)";
    g.fillRect(plotW * 0.55, y(ict.ote.top), plotW * 0.45, y(ict.ote.bottom) - y(ict.ote.top));
    g.fillStyle = "rgba(160,190,255,0.8)"; g.fillText("OTE", plotW * 0.55 + 3, y(ict.ote.top) + 10);
  }
  ict.breakers.filter((z) => z.top > lo && z.bottom < hi).forEach((z) => {
    const x0 = Math.max(0, x(Math.max(z.i, off)) - step / 2);
    g.setLineDash([3, 3]); g.strokeStyle = "rgba(190,140,255,0.8)";
    g.strokeRect(x0, y(z.top), plotW - x0, y(z.bottom) - y(z.top)); g.setLineDash([]);
    g.fillStyle = "rgba(190,140,255,0.9)"; g.fillText("BB", x0 + 2, y(z.top) + 10);
  });
  const ictLine = (v, label) => {
    if (!v || v < lo || v > hi) return;
    g.setLineDash([2, 4]); g.strokeStyle = "rgba(255,243,196,0.35)";
    g.beginPath(); g.moveTo(0, y(v)); g.lineTo(plotW, y(v)); g.stroke(); g.setLineDash([]);
    g.fillStyle = "rgba(255,243,196,0.6)"; g.fillText(label, 3, y(v) - 2);
  };
  const mdl = ict.model;
  if (mdl && mdl.fvg.top > lo && mdl.fvg.bottom < hi) {
    const col = mdl.dir > 0 ? "70,230,160" : "255,95,110";
    const x0 = Math.max(0, x(Math.max(mdl.i, off)) - step / 2);
    g.fillStyle = `rgba(${col},0.16)`; g.fillRect(x0, y(mdl.fvg.top), plotW - x0, y(mdl.fvg.bottom) - y(mdl.fvg.top));
    g.setLineDash([4, 3]); g.strokeStyle = `rgba(${col},0.9)`;
    g.beginPath(); g.moveTo(x0, y(mdl.ce)); g.lineTo(plotW, y(mdl.ce)); g.stroke();
    if (mdl.dol.p > lo && mdl.dol.p < hi) { g.strokeStyle = "rgba(255,215,90,0.9)"; g.beginPath(); g.moveTo(x0, y(mdl.dol.p)); g.lineTo(plotW, y(mdl.dol.p)); g.stroke(); g.fillStyle = "rgba(255,215,90,0.95)"; g.fillText("DOL", plotW - 26, y(mdl.dol.p) - 3); }
    g.setLineDash([]);
    g.fillStyle = `rgba(${col},1)`; g.fillText(`ICT ${mdl.grade}${mdl.breaker ? " Unicorn" : ""} · CE`, x0 + 2, y(mdl.fvg.top) - 3);
    if (mdl.sweepI >= off) { g.font = "bold 11px sans-serif"; g.fillText("✕", x(mdl.sweepI) - 4, y(mdl.extreme) + (mdl.dir > 0 ? 12 : -4)); g.font = "10px Roboto, sans-serif"; }
  }
  ictLine(ict.pdh, "PDH"); ictLine(ict.pdl, "PDL"); ictLine(ict.midnightOpen, "MO");
  ictLine(ict.asiaH, "Asia H"); ictLine(ict.asiaL, "Asia L");

  bars.forEach((b, k) => {
    const i = k + off, up = b.c >= b.o;
    g.strokeStyle = g.fillStyle = up ? "#19e28a" : "#ff5a5f";
    g.beginPath(); g.moveTo(x(i), y(b.h)); g.lineTo(x(i), y(b.l)); g.stroke();
    const top = y(Math.max(b.o, b.c)), h = Math.max(1, Math.abs(y(b.o) - y(b.c)));
    g.fillRect(x(i) - step * 0.35, top, step * 0.7, h);
  });

  r.ms.events.filter((e) => e.i >= off).slice(-6).forEach((e) => {
    g.strokeStyle = e.dir > 0 ? "rgba(25,226,138,0.9)" : "rgba(255,90,95,0.9)";
    g.beginPath(); g.moveTo(x(Math.max(e.from, off)), y(e.level)); g.lineTo(x(e.i), y(e.level)); g.stroke();
    g.fillStyle = g.strokeStyle;
    g.fillText(e.type, x(Math.max(e.from, off)) + 2, y(e.level) + (e.dir > 0 ? -3 : 11));
  });
  r.wy.events.filter((e) => e.i >= off).forEach((e) => {
    g.fillStyle = "#fff3c4";
    g.fillText(e.key, x(e.i) - 10, e.key === "Spring" || e.key === "SOW" || e.key === "SC" ? y(e.p) + 12 : y(e.p) - 4);
  });

  const hline = (v, color, label, dash) => {
    g.setLineDash(dash || []); g.strokeStyle = color;
    g.beginPath(); g.moveTo(0, y(v)); g.lineTo(plotW, y(v)); g.stroke(); g.setLineDash([]);
    g.fillStyle = color; g.fillRect(plotW, y(v) - 7, axis, 14);
    g.fillStyle = "#0b0904"; g.font = "bold 10px Roboto, sans-serif";
    g.fillText(`${label} ${v.toFixed(1)}`, plotW + 2, y(v) + 3);
    g.font = "10px Roboto, sans-serif";
  };
  if (p) {
    hline(p.tp1, "#19e28a", "TP", [4, 3]);
    hline(p.stop, "#ff5a5f", "SL", [4, 3]);
    hline(p.entry, "#f7d774", "IN", [2, 2]);
  }
  hline(r.price, "#fff3c4", "", [1, 2]);
}

/* ---------- UI ---------- */
const SIG_AR = { buy: "شراء", sell: "بيع", wait: "انتظار" };

function lvlRow(name, v, cls) {
  return `<tr><td>${name}</td><td class="price ${cls}" data-v="${v}">${fmt(v)}</td></tr>`;
}

function renderSMC(r, meta) {
  const p = r.plan;
  const sig = r.signal;
  document.getElementById("smc-head").innerHTML = `
    <div class="smc-signal ${sig}"><b>${SIG_AR[sig]}</b><span>${sig === "buy" ? "BUY" : sig === "sell" ? "SELL" : "WAIT"}</span></div>
    <div class="smc-meter"><div class="smc-meter-fill" style="width:${r.score}%"></div><i style="left:${r.score}%"></i></div>
    <div class="smc-meter-scale"><span>بيع قوي</span><b>${r.score}/100</b><span>شراء قوي</span></div>
    <p class="smc-meta">XAUUSD · ${tfLabel(meta.tf)} · ${fmt(r.price)} · ${meta.time}${meta.note ? " · " + meta.note : ""}</p>`;

  const planOf = (pl) => lvlRow("الدخول Entry", pl.entry, "gold") + lvlRow("وقف الخسارة SL", pl.stop, pl.dir > 0 ? "down" : "up") +
    lvlRow("الهدف 1 TP1", pl.tp1, pl.dir > 0 ? "up" : "down") + lvlRow("الهدف 2 TP2", pl.tp2, pl.dir > 0 ? "up" : "down") +
    `<tr><td>العائد/المخاطرة</td><td class="gold">1 : ${pl.rr.toFixed(2)}</td></tr>`;
  let planHtml;
  if (p) {
    planHtml = `<h4>خطة ${SIG_AR[sig]}${p.zone ? (p.zone.model ? ` — نموذج ICT الحديث (${r.ict.model.grade})` : p.zone.created !== undefined ? " من Order Block" : " من فجوة FVG") : ""}</h4><table class="levels smc-plan"><tbody>${planOf(p)}</tbody></table>`;
  } else {
    planHtml = `<h4>لا توجد أفضلية واضحة — انتظر أحد المحفّزين</h4>
      <div class="g-line up"><b>محفّز الشراء</b><p>إغلاق فوق ${fmt(r.triggers.up)} (كسر هيكل صاعد) — الدخول من ${fmt(r.buyPlan.entry)}، الوقف ${fmt(r.buyPlan.stop)}، الهدف ${fmt(r.buyPlan.tp1)}.</p></div>
      <div class="g-line down"><b>محفّز البيع</b><p>إغلاق تحت ${fmt(r.triggers.down)} (كسر هيكل هابط) — الدخول من ${fmt(r.sellPlan.entry)}، الوقف ${fmt(r.sellPlan.stop)}، الهدف ${fmt(r.sellPlan.tp1)}.</p></div>`;
  }
  document.getElementById("smc-plan").innerHTML = planHtml;

  const fl = r.factors.slice().sort((x, y) => y.pts - x.pts)
    .map((f) => `<li class="${f.side}"><span>${f.side === "bull" ? "▲" : "▼"}</span><p>${f.text}</p><b>+${f.pts}</b></li>`).join("");
  document.getElementById("smc-factors").innerHTML = `<h4>عوامل التوافق <small>شراء ${r.bull} · بيع ${r.bear}</small></h4><ul class="factor-list">${fl || "<li><p>لا توجد عوامل كافية</p></li>"}</ul>`;

  const ev = r.ms.events.slice(-1)[0];
  const tr = (t) => (t > 0 ? `<em class="up">صاعد ▲</em>` : t < 0 ? `<em class="down">هابط ▼</em>` : `<em>محايد</em>`);
  const zones = (list, label, cls) => list.slice(0, 2).map((z) => `<li><b class="${cls}">${label}</b> <bdi dir="ltr">${fmt(z.bottom)} – ${fmt(z.top)}</bdi>${z.touched ? " (مُختبَر)" : " (جديد)"}</li>`).join("");
  const bullOB = r.obs.filter((o) => o.dir === 1 && o.top < r.price + r.atr).sort((a, b) => b.top - a.top);
  const bearOB = r.obs.filter((o) => o.dir === -1 && o.bottom > r.price - r.atr).sort((a, b) => a.bottom - b.bottom);
  const bullF = r.fvgs.filter((g) => g.dir === 1 && g.bottom < r.price).sort((a, b) => b.top - a.top);
  const bearF = r.fvgs.filter((g) => g.dir === -1 && g.top > r.price).sort((a, b) => a.bottom - b.bottom);
  const eqH = r.liq.pools.filter((x) => x.dir === 1 && x.p > r.price).sort((a, b) => a.p - b.p)[0];
  const eqL = r.liq.pools.filter((x) => x.dir === -1 && x.p < r.price).sort((a, b) => b.p - a.p)[0];
  document.getElementById("smc-details").innerHTML = `
    <h4>Smart Money Concepts</h4>
    <ul class="smc-list">
      <li>اتجاه الإطار الحالي: ${tr(r.ms.trend)} · الإطار الأكبر: ${tr(r.htfTrend)}</li>
      ${ev ? `<li>آخر حدث: <b class="${ev.dir > 0 ? "up" : "down"}">${ev.type} ${ev.dir > 0 ? "صاعد" : "هابط"}</b> عند ${fmt(ev.level)}</li>` : ""}
      <li>Premium / Discount: <b>${Math.round(r.pd * 100)}%</b> من النطاق <bdi dir="ltr">${fmt(r.rangeLo)} – ${fmt(r.rangeHi)}</bdi> (التوازن ${fmt((r.rangeHi + r.rangeLo) / 2)})</li>
      ${zones(bullOB, "OB شرائي", "up")}${zones(bearOB, "OB بيعي", "down")}
      ${zones(bullF, "FVG صاعدة", "up")}${zones(bearF, "FVG هابطة", "down")}
      ${eqH ? `<li>سيولة المشترين BSL فوق: <b class="up">${fmt(eqH.p)}</b>${eqH.equal ? " (قمم متساوية)" : ""}</li>` : ""}
      ${eqL ? `<li>سيولة البائعين SSL تحت: <b class="down">${fmt(eqL.p)}</b>${eqL.equal ? " (قيعان متساوية)" : ""}</li>` : ""}
      ${r.liq.sweeps.length ? `<li>سحب سيولة حديث: <b class="${r.liq.sweeps.slice(-1)[0].dir > 0 ? "up" : "down"}">${fmt(r.liq.sweeps.slice(-1)[0].p)}</b></li>` : ""}
    </ul>
    <h4>Wyckoff</h4>
    <ul class="smc-list">
      <li>النموذج: <b>${r.wy.isRange ? r.wy.schematic : "لا يوجد نطاق تداول"}</b>${r.wy.isRange ? ` · ثقة ${r.wy.conf}%` : ""}</li>
      <li>المرحلة: <b>${r.wy.phase}</b></li>
      ${r.wy.isRange ? `<li>النطاق: دعم <b class="down">${fmt(r.wy.support)}</b> · مقاومة <b class="up">${fmt(r.wy.resistance)}</b></li>` : ""}
      <li>الأحداث: ${r.wy.events.length ? r.wy.events.map((e) => `<bdi dir="ltr">${e.key} ${fmt(e.p)}</bdi>`).join(" · ") : "لا يوجد"}</li>
    </ul>
    ${r.pivot ? `<h4>مربع التسعة + البيفوت</h4><ul class="smc-list"><li>بيفوت Woodie اليومي: <b>${fmt(r.pivot)}</b> · أقرب دعم <b class="down">${fmt(Math.max(...r.sq9.filter((s) => s.p < r.price).map((s) => s.p)))}</b> · أقرب مقاومة <b class="up">${fmt(Math.min(...r.sq9.filter((s) => s.p > r.price).map((s) => s.p)))}</b></li></ul>` : ""}
    ${r.vp ? `<h4>Volume Profile (Tick Volume · آخر ${r.vp.n} شمعة)</h4><ul class="smc-list">
      <li>POC (أعلى حجم): <b class="gold">${fmt(r.vp.poc)}</b> · منطقة القيمة 70%: <bdi dir="ltr"><b class="down">${fmt(r.vp.val)}</b> – <b class="up">${fmt(r.vp.vah)}</b></bdi></li>
      <li>موقع السعر: <b>${r.price > r.vp.vah ? "فوق منطقة القيمة" : r.price < r.vp.val ? "تحت منطقة القيمة" : "داخل منطقة القيمة"}</b></li>
      ${r.vp.hvn.length ? `<li>عُقد حجم عالية HVN (دعم/مقاومة): ${r.vp.hvn.map(fmt).join(" · ")}</li>` : ""}
      ${r.vp.lvn.length ? `<li>عُقد حجم منخفضة LVN (حركة سريعة): ${r.vp.lvn.map(fmt).join(" · ")}</li>` : ""}
      <li class="g-note">Tick Volume هو عدد تغيّرات السعر لدى مزوّد البيانات، وليس حجم عقود حقيقيًا مركزيًا — الذهب الفوري لا يملك حجمًا مركزيًا.</li></ul>` : ""}
    <p class="g-note">التحليل آلي على بيانات الشموع الحية (${r.source || "biquote.io"}) والحجم المستخدم هو Tick Volume. النتيجة تقدير فني وليست نصيحة مالية — استخدم إدارة رأس المال دائمًا.</p>`;

  renderICT(r);
  document.getElementById("smc-result").hidden = false;
  drawSMCChart(r);
}

function setSMCStatus(text, err) {
  const el = document.getElementById("smc-status");
  el.textContent = text;
  el.classList.toggle("err", !!err);
}

async function runSMC(silent) {
  if (!silent) haptic();
  const tf = document.getElementById("smc-tf").value;
  const btn = document.getElementById("smc-run");
  btn.disabled = true;
  setSMCStatus("جارٍ جلب الشموع وتحليلها…");
  try {
    const htf = SMC_HTF[tf];
    const [main, high, day, silver] = await Promise.all([
      fetchBars(tf, 1000),
      htf ? fetchBars(htf, 300) : Promise.resolve(null),
      isHTF(tf) ? Promise.resolve(null) : fetchBars("1d", 20),
      fetchBars(tf, 1000, "XAGUSD").catch(() => null),
    ]);
    if (main.bars.length < 60) throw new Error("not enough bars");
    const dayBars = day ? day.bars : main.bars;
    const r = analyzeSMC(main.bars, high ? high.bars : null, dayBars, tf, silver ? silver.bars : null);
    r.source = main.source;
    const nr = typeof newsRiskNow === "function" ? newsRiskNow() : null;
    const last = main.bars[main.bars.length - 1];
    const stale = Date.now() - last.t.getTime() > Math.max(3 * 3600e3, 2 * TF_MS[tf] + 3 * 864e5 * (isHTF(tf) ? 1 : 0));
    const meta = {
      tf,
      time: fmtTime(last.t),
      note: (main.cached ? "بيانات محفوظة (بدون اتصال)" : stale ? "السوق مغلق — آخر بيانات متاحة" : "مباشر") + (main.fallback ? " · " + main.source : "") + (nr ? ` · ⚠ خبر قوي: ${nr.title} ${nr.when}` : ""),
    };
    renderSMC(r, meta);
    smcLast = r;
    if (typeof tgOnSMC === "function") tgOnSMC(r, tf);
    setSMCStatus(`تم التحليل · ${r.closed.length} شمعة`);
    if (!silent) addToHistory(`SMC ${tfLabel(tf)}: ${SIG_AR[r.signal]} ${r.score}/100 @ ${fmt(r.price)}`, "calc");
    localStorage.setItem(SMC_KEY, JSON.stringify({ tf, auto: document.getElementById("smc-auto").checked }));
  } catch (e) {
    setSMCStatus("تعذّر جلب البيانات — تحقق من الاتصال بالإنترنت ثم أعد المحاولة.", true);
  } finally {
    btn.disabled = false;
  }
}

function toggleSMCAuto() {
  clearInterval(smcTimer);
  if (document.getElementById("smc-auto").checked) smcTimer = setInterval(() => {
    if (document.getElementById("tab-smc").classList.contains("active")) runSMC(true);
  }, 60000);
  localStorage.setItem(SMC_KEY, JSON.stringify({ tf: document.getElementById("smc-tf").value, auto: document.getElementById("smc-auto").checked }));
}

document.addEventListener("DOMContentLoaded", () => {
  try {
    const s = JSON.parse(localStorage.getItem(SMC_KEY)) || {};
    if (s.tf) document.getElementById("smc-tf").value = s.tf;
    if (s.auto) { document.getElementById("smc-auto").checked = true; toggleSMCAuto(); }
  } catch {}
  window.addEventListener("resize", () => smcLast && drawSMCChart(smcLast));
  document.getElementById("smc-plan").addEventListener("click", (e) => {
    const cell = e.target.closest("td.price");
    if (cell) sendToCalculator(parseFloat(cell.dataset.v));
  });
});
