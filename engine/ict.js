/* ICT layer: sessions/kill zones, Power of 3, Midnight Open, PDH/PDL, PWH/PWL, NWOG,
   OTE, Breaker Blocks, Inverse FVG, SMT and the modern ICT model (DOL → sweep → CISD/MSS → FVG/Unicorn). */
const NY_FMT = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short",
});

function nyTime(d) {
  const p = Object.fromEntries(NY_FMT.formatToParts(d).map((x) => [x.type, x.value]));
  return { h: +p.hour % 24, m: +p.minute, day: `${p.year}-${p.month}-${p.day}`, wd: p.weekday };
}

/* ICT trading day starts at 20:00 New York (Asian session). */
function ictDay(d) {
  return nyTime(new Date(d.getTime() + 4 * 3600 * 1000)).day;
}

const KILL_ZONES = [
  { name: "Asian Kill Zone", ar: "آسيا", from: 20, to: 24 },
  { name: "London Kill Zone", ar: "لندن", from: 2, to: 5 },
  { name: "New York AM Kill Zone", ar: "نيويورك صباحًا", from: 7, to: 10 },
  { name: "London Close", ar: "إغلاق لندن", from: 10, to: 12 },
  { name: "New York PM", ar: "نيويورك مساءً", from: 13.5, to: 16 },
];
const SILVER_BULLET = [{ from: 3, to: 4 }, { from: 10, to: 11 }, { from: 14, to: 15 }];

function clockInfo(now) {
  const t = nyTime(now), hh = t.h + t.m / 60;
  const kz = KILL_ZONES.find((z) => hh >= z.from && hh < z.to);
  const sb = SILVER_BULLET.find((z) => hh >= z.from && hh < z.to);
  const weekend = t.wd === "Sat" || (t.wd === "Sun" && t.h < 18) || (t.wd === "Fri" && t.h >= 17);
  return { ny: `${String(t.h).padStart(2, "0")}:${String(t.m).padStart(2, "0")}`, kz, sb, weekend };
}

function isDisplacement(b, a) {
  const body = Math.abs(b.c - b.o), range = b.h - b.l || 1;
  return body >= a * 1.2 && body / range >= 0.6;
}

function rawGaps(bars, atr) {
  const gaps = [];
  for (let i = 2; i < bars.length; i++) {
    if (bars[i].l - bars[i - 2].h >= atr[i] * 0.1) gaps.push({ dir: 1, top: bars[i].l, bottom: bars[i - 2].h, i: i - 1 });
    if (bars[i - 2].l - bars[i].h >= atr[i] * 0.1) gaps.push({ dir: -1, top: bars[i - 2].l, bottom: bars[i].h, i: i - 1 });
  }
  return gaps;
}

/* A gap closed through becomes an inverse FVG with the opposite role. */
function inverseGaps(bars, atr) {
  const out = [];
  rawGaps(bars, atr).forEach((g) => {
    let j = g.i + 2;
    for (; j < bars.length; j++) if (g.dir === 1 ? bars[j].c < g.bottom : bars[j].c > g.top) break;
    if (j >= bars.length) return;
    for (let k = j + 1; k < bars.length; k++) if (g.dir === 1 ? bars[k].c > g.top : bars[k].c < g.bottom) return;
    out.push({ dir: -g.dir, top: g.top, bottom: g.bottom, i: j });
  });
  return out.slice(-4);
}

/* An order block closed through flips into a breaker block. */
function breakerBlocks(bars, obs) {
  const out = [];
  obs.forEach((ob) => {
    let j = ob.created + 1;
    for (; j < bars.length; j++) if (ob.dir === 1 ? bars[j].c < ob.bottom : bars[j].c > ob.top) break;
    if (j >= bars.length) return;
    for (let k = j + 1; k < bars.length; k++) if (ob.dir === 1 ? bars[k].c > ob.top : bars[k].c < ob.bottom) return;
    out.push({ dir: -ob.dir, top: ob.top, bottom: ob.bottom, i: j });
  });
  return out.slice(-4);
}

/* SMT: gold sweeps its prior extreme while silver fails to confirm it. */
function smtDivergence(bars, silver, dir, extI, priorI) {
  if (!silver || silver.length < 30 || priorI === undefined) return null;
  const map = new Map(silver.map((b) => [b.t.getTime(), b]));
  const win = (i) => {
    const out = [];
    for (let k = Math.max(0, i - 1); k <= Math.min(bars.length - 1, i + 1); k++) { const s = map.get(bars[k].t.getTime()); if (s) out.push(s); }
    return out;
  };
  const A = win(priorI), B = win(extI);
  if (!A.length || !B.length) return null;
  return dir > 0 ? Math.min(...B.map((s) => s.l)) > Math.min(...A.map((s) => s.l)) : Math.max(...B.map((s) => s.h)) < Math.max(...A.map((s) => s.h));
}

const MODEL_CHECKS = [
  ["htf", 15, "انحياز الإطار الأكبر في نفس الاتجاه"],
  ["sweep", 15, "سحب سيولة خارجية (ERL)"],
  ["shift", 15, "تحوّل الطابع: CISD أو MSS"],
  ["both", 5, "CISD و MSS معًا"],
  ["disp", 10, "Displacement (شمعة اندفاع قوية)"],
  ["pd", 10, "PD Array: فجوة FVG من الاندفاع"],
  ["unicorn", 10, "Unicorn: تداخل FVG مع Breaker"],
  ["ote", 5, "FVG داخل منطقة OTE 62–79%"],
  ["smt", 10, "SMT Divergence مع الفضة XAGUSD"],
  ["kz", 5, "السحب داخل Kill Zone"],
  ["rr", 5, "هدف السيولة DOL ≥ 2R"],
];
const GRADE_PTS = { "A+": 20, A: 15, B: 10, C: 0 };

/* Modern ICT model: HTF bias → ERL sweep (Turtle Soup) → CISD/MSS with displacement
   → FVG/Unicorn entry at CE → stop beyond the sweep → IRL then DOL targets. */
function ictModernModel(c) {
  const { closed: bars, atr, sw, ms, htfTrend, res, silver, pools, intraday } = c;
  const n = bars.length, a = atr[n - 1];
  const gaps = rawGaps(bars, atr);
  const found = [];
  for (const dir of [1, -1]) {
    for (let j = n - 2; j >= Math.max(6, n - 45); j--) {
      const b = bars[j], ext = dir > 0 ? b.l : b.h;
      let isExt = true;
      for (let k = Math.max(0, j - 3); k <= Math.min(n - 1, j + 3); k++) if (k !== j && (dir > 0 ? bars[k].l < ext : bars[k].h > ext)) isExt = false;
      if (!isExt) continue;
      const refs = (dir > 0
        ? [[res.pwl, "PWL"], [res.pdl, "PDL"], [res.asiaL, "Asia Low"]]
        : [[res.pwh, "PWH"], [res.pdh, "PDH"], [res.asiaH, "Asia High"]]).filter((r) => r[0]).map((r) => ({ p: r[0], name: r[1] }));
      const swings = (dir > 0 ? sw.lows : sw.highs).filter((s) => s.i < j - 2 && s.i > j - 60).reverse();
      swings.forEach((s) => refs.push({ p: s.p, i: s.i, name: dir > 0 ? "Swing Low (SSL)" : "Swing High (BSL)" }));
      const backIn = (lvl) => { for (let k = j; k <= Math.min(n - 1, j + 3); k++) if (dir * (bars[k].c - lvl) > 0) return k; return -1; };
      const swept = refs.find((r) => dir * (r.p - ext) > 0 && dir * (r.p - ext) < a * 3 && backIn(r.p) >= 0);
      if (!swept) continue;
      const turtle = backIn(swept.p) <= j + 1;

      let s0 = dir * (b.c - b.o) < 0 ? j : j - 1;
      if (s0 < 1 || dir * (bars[s0].c - bars[s0].o) >= 0) s0 = j;
      while (s0 > 0 && dir * (bars[s0 - 1].c - bars[s0 - 1].o) < 0) s0--;
      const cisdLevel = bars[s0].o;
      let cisd = null, broken = false;
      for (let k = j + 1; k < Math.min(n, j + 13); k++) {
        if (dir * (bars[k].c - ext) < 0) { broken = true; break; }
        if (dir * (bars[k].c - cisdLevel) > 0) { cisd = { level: cisdLevel, i: k }; break; }
      }
      const ev = ms.events.find((e) => e.dir === dir && e.i > j && e.i <= j + 20);
      const mss = ev ? { level: ev.level, type: ev.type, i: ev.i } : null;
      if (broken || (!cisd && !mss)) continue;
      const shiftEnd = Math.max(cisd ? cisd.i : 0, mss ? mss.i : 0);
      let disp = false;
      for (let k = j; k <= shiftEnd; k++) if (dir * (bars[k].c - bars[k].o) > 0 && isDisplacement(bars[k], atr[k])) disp = true;
      const fvg = gaps.filter((g) => g.dir === dir && g.i >= j && g.i <= shiftEnd + 1).pop();
      if (!fvg) continue;

      const ce = (fvg.top + fvg.bottom) / 2;
      const stop = ext - dir * a * 0.2;
      const risk = Math.abs(ce - stop);
      let legX = ext;
      for (let k = j; k <= Math.min(n - 1, fvg.i + 3); k++) legX = dir > 0 ? Math.max(legX, bars[k].h) : Math.min(legX, bars[k].l);
      const tp1 = dir * (legX - ce) > risk * 0.5 ? legX : ce + dir * risk * 1.5;
      const ext2 = [
        ...(dir > 0 ? [[res.pdh, "PDH"], [res.pwh, "PWH"], [res.asiaH, "Asia High"]] : [[res.pdl, "PDL"], [res.pwl, "PWL"], [res.asiaL, "Asia Low"]]),
        ...pools.filter((p) => p.dir === dir).map((p) => [p.p, dir > 0 ? "Equal Highs (BSL)" : "Equal Lows (SSL)"]),
        ...(dir > 0 ? sw.highs : sw.lows).map((s) => [s.p, dir > 0 ? "Swing High" : "Swing Low"]),
      ].filter((t) => t[0] && dir * (t[0] - tp1) > a * 0.5).sort((x, y) => dir * (x[0] - y[0]));
      const dol = ext2[0] ? { p: ext2[0][0], name: ext2[0][1] } : { p: ce + dir * risk * 3, name: "3R" };

      let status = "pending", entered = false;
      for (let k = fvg.i + 2; k < n; k++) {
        const x = bars[k];
        if (!entered && (dir > 0 ? x.l <= fvg.top : x.h >= fvg.bottom)) entered = true;
        if (dir * (x.c - stop) < 0) { status = "invalid"; break; }
        if (dir > 0 ? x.h >= dol.p : x.l <= dol.p) { status = entered ? "done" : "missed"; break; }
        if (entered && (dir > 0 ? x.h >= tp1 : x.l <= tp1)) status = "tp1";
        else if (!entered && (dir > 0 ? x.h >= tp1 : x.l <= tp1)) status = "missed";
        else if (entered && status === "pending") status = "active";
      }
      if (status === "invalid" || status === "done") continue;

      const breaker = res.breakers.find((z) => z.dir === dir && z.top >= fvg.bottom && z.bottom <= fvg.top);
      const span = Math.abs(legX - ext);
      const ote = { top: dir > 0 ? legX - span * 0.62 : legX + span * 0.79, bottom: dir > 0 ? legX - span * 0.79 : legX + span * 0.62 };
      const smt = smtDivergence(bars, silver, dir, j, swept.i);
      let kz = null;
      if (intraday) { const t = nyTime(b.t), hh = t.h + t.m / 60; kz = KILL_ZONES.find((z) => z.from !== 20 && hh >= z.from && hh < z.to) || false; }
      const ok = {
        htf: htfTrend === dir, sweep: true, shift: true, both: !!(cisd && mss), disp, pd: true, unicorn: !!breaker,
        ote: fvg.top >= ote.bottom && fvg.bottom <= ote.top, smt, kz: kz === null ? null : !!kz, rr: dir * (dol.p - ce) >= risk * 2,
      };
      const checks = MODEL_CHECKS.map(([key, w, ar]) => ({ key, w, ar, ok: ok[key] }));
      const app = checks.filter((x) => x.ok !== null);
      const score = Math.round((app.filter((x) => x.ok).reduce((t, x) => t + x.w, 0) / app.reduce((t, x) => t + x.w, 0)) * 100);
      const grade = score >= 80 ? "A+" : score >= 65 ? "A" : score >= 50 ? "B" : "C";
      found.push({
        dir, swept, extreme: ext, sweepI: j, turtle, cisd, mss, disp, fvg, ce, stop, risk, tp1, dol, status,
        tradable: (status === "pending" || status === "active") && gradeAllowed(grade), breaker, ote, smt, kz, checks, score, grade, i: fvg.i,
      });
      break;
    }
  }
  if (!found.length) return null;
  const rank = (m) => (m.tradable ? 1000 : 0) + m.score + m.sweepI / 100;
  found.sort((x, y) => rank(y) - rank(x));
  return { ...found[0], alt: found[1] || null };
}

function analyzeICT(ctx) {
  const { bars, closed, atr, a, price, sw, ms, dayBars, tf, htfTrend, silver, pools } = ctx;
  const intraday = ["1m", "5m", "15m", "30m", "1h"].includes(tf);
  const n = closed.length;
  const F = [];
  const add = (side, pts, text) => F.push({ side, pts, text, ict: true });
  const res = { clock: clockInfo(new Date()), intraday };

  const days = dayBars.filter((b) => !b.live);
  if (days.length >= 2) {
    const pd = days[days.length - 1];
    res.pdh = pd.h; res.pdl = pd.l;
    const weekKey = (d) => { const x = new Date(d); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); };
    const curWeek = weekKey(dayBars[dayBars.length - 1].t);
    const prevWeek = days.filter((b) => weekKey(b.t) < curWeek);
    if (prevWeek.length) {
      const wk = weekKey(prevWeek[prevWeek.length - 1].t);
      const wb = prevWeek.filter((b) => weekKey(b.t) === wk);
      res.pwh = Math.max(...wb.map((b) => b.h)); res.pwl = Math.min(...wb.map((b) => b.l));
    }
    if (!isHTF(tf)) {
      for (let j = Math.max(0, n - 10); j < n; j++) {
        const b = closed[j];
        if (b.h > res.pdh && b.c < res.pdh) res.pdhSweep = true;
        if (b.l < res.pdl && b.c > res.pdl) res.pdlSweep = true;
      }
      if (res.pdlSweep && !res.pdhSweep) add("bull", 10, `سحب أدنى سعر لليوم السابق PDL ${fmt(res.pdl)} ثم الارتداد`);
      if (res.pdhSweep && !res.pdlSweep) add("bear", 10, `سحب أعلى سعر لليوم السابق PDH ${fmt(res.pdh)} ثم الارتداد`);
    }
  }

  for (let j = bars.length - 1; j > 0; j--) {
    if (bars[j].t - bars[j - 1].t > 36 * 3600 * 1000) {
      const top = Math.max(bars[j - 1].c, bars[j].o), bottom = Math.min(bars[j - 1].c, bars[j].o);
      if (top > bottom) res.nwog = { top, bottom, ce: (top + bottom) / 2 };
      break;
    }
  }

  if (intraday) {
    const lastDay = ictDay(bars[bars.length - 1].t);
    const today = bars.filter((b) => ictDay(b.t) === lastDay);
    const hourOf = (b) => { const t = nyTime(b.t); return t.h + t.m / 60; };
    const asia = today.filter((b) => hourOf(b) >= 20);
    const london = today.filter((b) => { const h = hourOf(b); return h >= 2 && h < 5; });
    const mo = today.find((b) => hourOf(b) === 0);
    if (mo) res.midnightOpen = mo.o;
    if (asia.length) {
      res.asiaH = Math.max(...asia.map((b) => b.h)); res.asiaL = Math.min(...asia.map((b) => b.l));
      if (london.length) {
        const lh = Math.max(...london.map((b) => b.h)), ll = Math.min(...london.map((b) => b.l));
        if (ll < res.asiaL && lh <= res.asiaH && price > res.asiaL) res.po3 = 1;
        else if (lh > res.asiaH && ll >= res.asiaL && price < res.asiaH) res.po3 = -1;
        else res.po3 = 0;
      }
    }
    if (res.po3 === 1) add("bull", 10, "Power of 3 صاعد: تجميع آسيا ← Judas Swing هابط في لندن ← توزيع للأعلى");
    if (res.po3 === -1) add("bear", 10, "Power of 3 هابط: تجميع آسيا ← Judas Swing صاعد في لندن ← توزيع للأسفل");
    if (res.midnightOpen) {
      if (htfTrend > 0 && price < res.midnightOpen) add("bull", 5, `السعر تحت Midnight Open ${fmt(res.midnightOpen)} مع اتجاه صاعد — خصم يومي`);
      if (htfTrend < 0 && price > res.midnightOpen) add("bear", 5, `السعر فوق Midnight Open ${fmt(res.midnightOpen)} مع اتجاه هابط — علاوة يومية`);
    }
  }

  const look = closed.slice(-40);
  const iLo = look.reduce((m, b, k) => (b.l < look[m].l ? k : m), 0);
  const iHi = look.reduce((m, b, k) => (b.h > look[m].h ? k : m), 0);
  const lo = look[iLo].l, hi = look[iHi].h, span = hi - lo;
  if (ms.trend > 0 && iHi > iLo) res.ote = { dir: 1, top: hi - span * 0.62, bottom: hi - span * 0.79, sweet: hi - span * 0.705 };
  if (ms.trend < 0 && iLo > iHi) res.ote = { dir: -1, top: lo + span * 0.79, bottom: lo + span * 0.62, sweet: lo + span * 0.705 };
  if (res.ote && price <= res.ote.top && price >= res.ote.bottom) add(res.ote.dir > 0 ? "bull" : "bear", 10, `السعر داخل منطقة OTE (62%–79%) — نقطة دخول مثالية ${fmt(res.ote.sweet)}`);

  const near = (z) => price <= z.top + a * 0.3 && price >= z.bottom - a * 0.3;
  res.breakers = breakerBlocks(closed, ms.obs);
  const bb = res.breakers.filter(near).pop();
  if (bb) add(bb.dir > 0 ? "bull" : "bear", 10, `السعر عند Breaker Block ${bb.dir > 0 ? "شرائي" : "بيعي"} ${fmt(bb.bottom)}–${fmt(bb.top)}`);
  res.ifvgs = inverseGaps(closed, atr);
  const iv = res.ifvgs.filter(near).pop();
  if (iv) add(iv.dir > 0 ? "bull" : "bear", 5, `السعر عند Inverse FVG ${iv.dir > 0 ? "داعمة" : "مقاومة"}`);

  res.model = ictModernModel({ closed, atr, sw, ms, htfTrend, res, silver, pools: pools || [], intraday });
  const m = res.model;
  if (m && m.tradable) {
    const side = m.dir > 0 ? "bull" : "bear";
    add(side, GRADE_PTS[m.grade], `نموذج ICT الحديث ${m.grade}: سحب ${m.swept.name} ${fmt(m.swept.p)} ← ${m.cisd ? "CISD" : m.mss.type}${m.breaker ? " ← Unicorn" : ""} ← دخول CE ${fmt(m.ce)} ← DOL ${fmt(m.dol.p)}`);
    if (res.clock.sb && !res.clock.weekend) add(side, 5, "داخل نافذة Silver Bullet الآن");
  }
  if (m && m.smt) add(m.dir > 0 ? "bull" : "bear", 5, `SMT Divergence: الذهب سحب ${m.dir > 0 ? "القاع" : "القمة"} والفضة لم تؤكد`);

  res.factors = F;
  res.targetsUp = [res.pdh, res.pwh, res.asiaH, res.nwog && res.nwog.ce].filter((v) => v && v > price);
  res.targetsDown = [res.pdl, res.pwl, res.asiaL, res.nwog && res.nwog.ce].filter((v) => v && v < price);
  return res;
}

function renderICT(r) {
  const x = r.ict, c = x.clock;
  const li = (label, val) => `<li>${label}: ${val}</li>`;
  const b = (v, cls = "") => `<b class="${cls}">${fmt(v)}</b>`;
  const rows = [];
  rows.push(li("توقيت نيويورك", `<b>${c.ny}</b>${c.weekend ? " · السوق مغلق" : c.kz ? ` · <em class="up">${c.kz.name} (${c.kz.ar})</em>` : " · خارج مناطق القتل"}${c.sb && !c.weekend ? ` · <em class="up">Silver Bullet نشط</em>` : ""}`));
  if (x.intraday && x.po3 !== undefined) rows.push(li("Power of 3 / AMD", x.po3 > 0 ? `<em class="up">صاعد — Judas هابط في لندن</em>` : x.po3 < 0 ? `<em class="down">هابط — Judas صاعد في لندن</em>` : "<em>غير مؤكد اليوم</em>"));
  if (x.asiaH) rows.push(li("نطاق آسيا", `${b(x.asiaL, "down")} – ${b(x.asiaH, "up")}`));
  if (x.midnightOpen) rows.push(li("Midnight Open (افتتاح اليوم الحقيقي)", `${b(x.midnightOpen)} · السعر ${r.price > x.midnightOpen ? "فوقه (علاوة)" : "تحته (خصم)"}`));
  if (x.pdh) rows.push(li("PDH / PDL", `${b(x.pdh, "up")} / ${b(x.pdl, "down")}${x.pdhSweep ? " · تم سحب PDH" : ""}${x.pdlSweep ? " · تم سحب PDL" : ""}`));
  if (x.pwh) rows.push(li("PWH / PWL", `${b(x.pwh, "up")} / ${b(x.pwl, "down")}`));
  if (x.nwog) rows.push(li("NWOG (فجوة افتتاح الأسبوع)", `<bdi dir="ltr">${fmt(x.nwog.bottom)} – ${fmt(x.nwog.top)}</bdi> · CE ${b(x.nwog.ce)}`));
  if (x.ote) rows.push(li(`OTE ${x.ote.dir > 0 ? "شراء" : "بيع"} (62%–79%)`, `<bdi dir="ltr">${fmt(x.ote.bottom)} – ${fmt(x.ote.top)}</bdi> · Sweet 70.5% ${b(x.ote.sweet, x.ote.dir > 0 ? "up" : "down")}`));
  x.breakers.slice(-2).forEach((z) => rows.push(li(`Breaker ${z.dir > 0 ? "شرائي" : "بيعي"}`, `<bdi dir="ltr">${fmt(z.bottom)} – ${fmt(z.top)}</bdi>`)));
  x.ifvgs.slice(-2).forEach((z) => rows.push(li(`Inverse FVG ${z.dir > 0 ? "داعمة" : "مقاومة"}`, `<bdi dir="ltr">${fmt(z.bottom)} – ${fmt(z.top)}</bdi>`)));
  const model = modelCard(x.model, r.price);
  document.getElementById("smc-ict").innerHTML = `<h4>ICT</h4>${model}<ul class="smc-list">${rows.join("")}</ul>
    <p class="g-note">مناطق القتل بتوقيت نيويورك: آسيا 20–24، لندن 02–05، نيويورك 07–10، إغلاق لندن 10–12. Silver Bullet: 03–04، 10–11، 14–15.</p>`;
}

const MODEL_STATUS = {
  pending: ["بانتظار عودة السعر إلى FVG — أمر معلّق عند CE", "gold"],
  active: ["السعر داخل منطقة الدخول — الإعداد نشط", "up"],
  tp1: ["تحقق الهدف الأول IRL — نقل الوقف إلى الدخول", "up"],
  missed: ["انطلق السعر دون عودة إلى FVG — فاتت الفرصة", "down"],
};

function modelCard(m, price) {
  if (!m) return `<div class="g-line gold"><b>نموذج ICT الحديث</b><p>لا يوجد إعداد صالح حاليًا: يحتاج سحب سيولة خارجية ← CISD أو MSS ← فجوة FVG من الاندفاع.</p></div>`;
  const cls = m.dir > 0 ? "up" : "down";
  const st = MODEL_STATUS[m.status];
  const lv = (label, v, c = "") => `<tr><td>${label}</td><td class="price ${c}" data-v="${v}">${fmt(v)}</td></tr>`;
  const checks = m.checks.map((c) => `<li class="ict-chk ${c.ok === null ? "na" : c.ok ? "ok" : "no"}"><i>${c.ok === null ? "–" : c.ok ? "✓" : "✗"}</i>${c.ar}<em>${c.w}</em></li>`).join("");
  const shift = [m.cisd ? `CISD عند ${fmt(m.cisd.level)}` : "", m.mss ? `${m.mss.type} عند ${fmt(m.mss.level)}` : ""].filter(Boolean).join(" + ");
  const alt = m.alt ? `<p class="g-note">إعداد بديل ${m.alt.dir > 0 ? "شرائي" : "بيعي"} بدرجة ${m.alt.grade} (${m.alt.score}%) · CE ${fmt(m.alt.ce)} · ${MODEL_STATUS[m.alt.status][0]}</p>` : "";
  return `<div class="g-line ${cls} ict-model">
    <div class="ict-model-head"><b>نموذج ICT الحديث — ${m.dir > 0 ? "شرائي" : "بيعي"}</b><span class="ict-grade g-${m.grade.replace("+", "p")}">${m.grade}</span><span class="ict-score">${m.score}%</span></div>
    <p class="${st[1]}"><strong>الحالة:</strong> ${st[0]}${m.tradable ? "" : !gradeAllowed(m.grade) ? ` · الدرجة ${m.grade} أقل من الحد الأدنى في الإعدادات (${gsSettings().ictGrade})` : ""}</p>
    <ol class="ict-seq">
      <li><b>DOL</b> هدف السيولة: ${m.dol.name} ${fmt(m.dol.p)}</li>
      <li><b>Sweep</b> سحب ${m.swept.name} ${fmt(m.swept.p)} حتى ${fmt(m.extreme)}${m.turtle ? " · Turtle Soup" : ""}</li>
      <li><b>Shift</b> ${shift}${m.disp ? " بشمعة Displacement" : ""}</li>
      <li><b>PD Array</b> FVG <bdi dir="ltr">${fmt(m.fvg.bottom)} – ${fmt(m.fvg.top)}</bdi>${m.breaker ? " + Breaker = <b>Unicorn</b>" : ""}</li>
    </ol>
    <table class="levels smc-plan"><tbody>
      ${lv("الدخول CE (50% من FVG)", m.ce, "gold")}${lv("الوقف خلف السحب", m.stop, m.dir > 0 ? "down" : "up")}
      ${lv("TP1 · IRL (قمة/قاع الاندفاع)", m.tp1, cls)}${lv(`TP2 · DOL (${m.dol.name})`, m.dol.p, cls)}
      <tr><td>العائد/المخاطرة حتى DOL</td><td class="gold">1 : ${(Math.abs(m.dol.p - m.ce) / (m.risk || 1)).toFixed(2)}</td></tr>
    </tbody></table>
    <ul class="ict-checks">${checks}</ul>${alt}
    <p class="g-note">SMT: ${m.smt === null ? "لا تتوفر بيانات الفضة" : m.smt ? "الفضة لم تؤكد السحب — تأكيد قوي" : "الفضة أكدت السحب — لا يوجد تباعد"}. الدرجة: A+ ≥ 80%، A ≥ 65%، B ≥ 50%.</p>
  </div>`;
}
