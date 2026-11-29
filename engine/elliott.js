/* Elliott Wave engine: multi-degree ATR ZigZag, rule-validated impulse/ABC counts,
   Fibonacci guideline scoring, EWO (5/35) momentum confirmation and projections. */
let ewLast = null;
const EW_DEGREES = [1.2, 2, 3, 4.5];
const EW_DEGREE_AR = { 1.2: "Minuette", 2: "Minute", 3: "Minor", 4.5: "Intermediate" };

function zigzag(bars, atr, k) {
  const piv = [];
  let trend = 0, hi = 0, lo = 0;
  for (let i = 1; i < bars.length; i++) {
    const th = atr[i] * k;
    if (trend === 0) {
      if (bars[i].h > bars[hi].h) hi = i;
      if (bars[i].l < bars[lo].l) lo = i;
      if (bars[hi].h - bars[lo].l >= th) {
        if (hi > lo) { piv.push({ i: lo, p: bars[lo].l, t: -1 }); trend = 1; }
        else { piv.push({ i: hi, p: bars[hi].h, t: 1 }); trend = -1; }
      }
    } else if (trend === 1) {
      if (bars[i].h >= bars[hi].h) hi = i;
      else if (bars[hi].h - bars[i].l >= th) { piv.push({ i: hi, p: bars[hi].h, t: 1 }); trend = -1; lo = i; }
    } else {
      if (bars[i].l <= bars[lo].l) lo = i;
      else if (bars[i].h - bars[lo].l >= th) { piv.push({ i: lo, p: bars[lo].l, t: -1 }); trend = 1; hi = i; }
    }
  }
  if (trend === 1) piv.push({ i: hi, p: bars[hi].h, t: 1, prov: true });
  if (trend === -1) piv.push({ i: lo, p: bars[lo].l, t: -1, prov: true });
  return piv;
}

function ewoSeries(bars) {
  const mid = bars.map((b) => (b.h + b.l) / 2);
  const sma = (n, i) => { if (i < n - 1) return null; let s = 0; for (let k = i - n + 1; k <= i; k++) s += mid[k]; return s / n; };
  return mid.map((_, i) => { const a = sma(5, i), b = sma(35, i); return a === null || b === null ? 0 : a - b; });
}

const near = (r, targets, tol) => Math.max(0, ...targets.map((t) => 1 - Math.abs(r - t) / tol));

/* Validate one candidate count: pts[0] = origin, then one point per wave end (last = in progress). */
function scoreCount(pts, bars, ewo) {
  const d = -pts[0].t;
  const m = pts.length - 1;
  const P = pts.map((x) => x.p);
  const len = (a, b) => Math.abs(P[b] - P[a]);
  const g = [];
  const notes = [];
  if (m >= 2 && !(d * (P[2] - P[0]) > 0)) return null;
  if (m >= 3 && !(d * (P[3] - P[1]) > 0)) return null;
  if (m >= 4 && !(d * (P[4] - P[1]) > 0)) return null;
  if (m >= 5) {
    if (len(2, 3) < len(0, 1) && len(2, 3) < len(4, 5)) return null;
    if (m >= 6 && !(d * (P[5] - P[3]) > 0)) return null;
  }
  if (m >= 6 && !(d * (P[6] - P[0]) > 0)) return null;
  const imp = m >= 5 ? len(0, 5) : 0;
  if (m >= 7 && d * (P[7] - P[5]) > imp * 0.05) return null;

  const r2 = len(1, 2) / len(0, 1);
  if (m >= 2) { g.push([near(r2, [0.5, 0.618, 0.786], 0.15), 1]); if (m > 2 && r2 > 0.95) return null; }
  if (m >= 3) {
    const e3 = len(2, 3) / len(0, 1);
    g.push([near(e3, [1.618, 2.618, 1.0], 0.35), m > 3 ? 1.2 : 0.5]);
    if (m > 3 && e3 >= 1.5) notes.push(`الموجة 3 ممتدة ×${e3.toFixed(2)} من الموجة 1`);
  }
  if (m >= 4) {
    const r4 = len(3, 4) / len(2, 3);
    g.push([near(r4, [0.236, 0.382, 0.5], 0.12), 1]);
    if (Math.abs(r2 - r4) > 0.15) { g.push([1, 0.5]); notes.push("تناوب بين الموجتين 2 و4"); } else g.push([0.3, 0.5]);
  }
  if (m >= 5) {
    const e5 = len(4, 5) / len(0, 1);
    g.push([Math.max(near(e5, [1.0, 0.618, 1.618], 0.25), near(len(4, 5) / len(0, 3), [0.618], 0.15)), m > 5 ? 1 : 0.4]);
    if (m > 5 && len(2, 3) >= len(0, 1) && len(2, 3) >= len(4, 5)) g.push([1, 0.5]);
    if (m > 5 && pts[3].i < bars.length && pts[5].i < bars.length) {
      const div = d * (ewo[pts[5].i] - ewo[pts[3].i]) < 0;
      g.push([div ? 1 : 0.2, 1]);
      if (div) notes.push("دايفرجنس EWO بين الموجتين 3 و5 — يؤكد نهاية الدافع");
    }
  }
  if (m >= 6) g.push([near(len(5, 6) / imp, [0.382, 0.5, 0.618], 0.15), m > 6 ? 1 : 0.5]);
  if (m >= 7) {
    const rb = len(6, 7) / len(5, 6);
    const zz = near(rb, [0.5, 0.618, 0.786], 0.15), flat = near(rb, [1.0], 0.1);
    g.push([Math.max(zz, flat), 1]);
    notes.push(flat > zz ? "التصحيح من نوع Flat (‏3-3-5)" : "التصحيح من نوع Zigzag (‏5-3-5)");
  }
  if (m >= 8) g.push([near(len(7, 8) / len(5, 6), [1.0, 1.618, 0.618], 0.25), 0.6]);

  const wsum = g.reduce((s, x) => s + x[1], 0) || 1;
  let fit = g.reduce((s, x) => s + x[0] * x[1], 0) / wsum;
  const before = bars.slice(Math.max(0, pts[0].i - 30), pts[0].i);
  const origin = before.every((b) => (d > 0 ? b.l >= P[0] : b.h <= P[0]));
  if (origin) notes.push("بداية العد من قاع/قمة رئيسية");
  const span = pts[m].i - pts[0].i;
  const score = Math.round(Math.min(100, fit * 70 + (origin ? 12 : 0) + Math.min(m, 5) * 2 + Math.min(8, span / 12)));
  return { d, m, pts, fit, score, notes };
}

function ewProjection(c, price, atr) {
  const { d, m, pts } = c;
  const P = pts.map((x) => x.p);
  const L = (a, b) => Math.abs(P[b] - P[a]);
  const cur = P[m];
  let state, sig = "wait", inval, targets = [], zone = null, entry = price, text;
  const lab = (v) => v;
  if (m === 2) {
    state = "الموجة 2 (تصحيح) — تحضير للموجة 3";
    zone = [P[1] - d * L(0, 1) * 0.5, P[1] - d * L(0, 1) * 0.786];
    inval = P[0];
    targets = [cur + d * L(0, 1) * 1.618, cur + d * L(0, 1) * 2.618];
    const inZone = d * (price - zone[1]) >= 0 && d * (zone[0] - price) >= 0;
    sig = inZone ? (d > 0 ? "buy" : "sell") : "wait";
    text = `منطقة دخول الموجة 3 بين 50% و78.6% من الموجة 1. تبطل العدّة إذا تجاوز السعر بداية الموجة 1 (${fmt(inval)}).`;
  } else if (m === 3) {
    state = "الموجة 3 قيد التقدم — أقوى موجة";
    inval = P[2];
    targets = [P[2] + d * L(0, 1) * 1.618, P[2] + d * L(0, 1) * 2.618].filter((t) => d * (t - price) > 0);
    targets.push(P[2] + d * L(0, 1) * 4.236);
    targets = targets.slice(0, 3);
    zone = [P[3] - d * L(2, 3) * 0.236, P[3] - d * L(2, 3) * 0.382];
    if (d * (zone[0] - price) < 0) entry = zone[0];
    sig = d > 0 ? "buy" : "sell";
    text = `الاتجاه قوي مع الموجة 3. الدخول مع التصحيحات الصغيرة، والوقف خلف قاع/قمة الموجة 2 (${fmt(inval)}).`;
  } else if (m === 4) {
    state = "الموجة 4 (تصحيح) — تحضير للموجة 5";
    zone = [P[3] - d * L(2, 3) * 0.236, P[3] - d * L(2, 3) * 0.5];
    inval = P[1];
    targets = [cur + d * L(0, 1), cur + d * L(0, 3) * 0.618].sort((a, b) => d * (a - b));
    const inZone = d * (price - zone[1]) >= 0 && d * (zone[0] - price) >= 0;
    sig = inZone ? (d > 0 ? "buy" : "sell") : "wait";
    text = `منطقة دخول الموجة 5 بين 23.6% و50% من الموجة 3. تبطل العدّة إذا دخل السعر منطقة الموجة 1 (${fmt(inval)}).`;
  } else if (m === 5) {
    state = "الموجة 5 — المرحلة الأخيرة من الاتجاه";
    inval = P[4];
    targets = [P[4] + d * L(0, 1) * 0.618, P[4] + d * L(0, 1), P[4] + d * L(0, 3) * 0.618, P[4] + d * L(0, 1) * 1.618]
      .filter((t) => d * (t - price) > 0).sort((a, b) => d * (a - b));
    if (L(2, 3) < L(0, 1)) { const cap = P[4] + d * L(2, 3); targets = targets.filter((t) => d * (cap - t) >= 0).concat([cap]); }
    sig = "wait";
    text = "الاتجاه في موجته الأخيرة: لا تدخل صفقات جديدة مع الاتجاه، وراقب منطقة الأهداف كمنطقة انعكاس محتملة.";
  } else if (m === 6) {
    state = "الدافع اكتمل — الموجة A (بداية التصحيح)";
    inval = P[5];
    const imp = L(0, 5);
    targets = [P[5] - d * imp * 0.382, P[5] - d * imp * 0.5, P[5] - d * imp * 0.618].filter((t) => d * (price - t) > 0);
    sig = d > 0 ? "sell" : "buy";
    text = `الاتجاه الدافع اكتمل بخمس موجات، والتصحيح ABC بدأ عكس الاتجاه. تبطل العدّة إذا تجاوز السعر نهاية الموجة 5 (${fmt(inval)}).`;
  } else if (m === 7) {
    state = "الموجة B (ارتداد تصحيحي) — تحضير للموجة C";
    zone = [P[6] + d * L(5, 6) * 0.5, P[6] + d * L(5, 6) * 0.786];
    inval = P[5];
    targets = [cur - d * L(5, 6), cur - d * L(5, 6) * 1.618];
    const inZone = d * (price - zone[0]) >= 0 && d * (zone[1] - price) >= 0;
    sig = inZone ? (d > 0 ? "sell" : "buy") : "wait";
    text = `منطقة دخول الموجة C بين 50% و78.6% من الموجة A. تبطل العدّة فوق/تحت نهاية الموجة 5 (${fmt(inval)}).`;
  } else {
    state = "الموجة C — نهاية التصحيح";
    inval = P[7];
    targets = [P[7] - d * L(5, 6), P[7] - d * L(5, 6) * 1.618].filter((t) => d * (price - t) > 0);
    if (!targets.length) targets = [P[7] - d * L(5, 6) * 2.618];
    sig = "wait";
    text = "التصحيح في موجته الأخيرة. منطقة الأهداف هي منطقة انعكاس محتملة لبدء دافع جديد بنفس اتجاه الدافع السابق.";
  }
  const sigDir = sig === "buy" ? 1 : sig === "sell" ? -1 : 0;
  let plan = null;
  if (sigDir) {
    const stop = inval - sigDir * atr * 0.2;
    const t = targets.filter((x) => sigDir * (x - price) > 0);
    if (t.length && sigDir * (entry - stop) > 0) plan = { dir: sigDir, entry, stop, tp1: t[0], tp2: t[1] ?? t[0], rr: Math.abs(t[0] - entry) / Math.abs(entry - stop) };
    if (plan && plan.rr < 1) plan = null;
    if (!plan) { sig = "wait"; text += " لا يوجد دخول بعائد/مخاطرة مناسب (أقل من 1:1) الآن — انتظر تصحيحًا نحو منطقة الدخول."; }
  }
  return { state, sig, inval, targets, zone, text, plan, label: lab };
}

function analyzeElliott(bars) {
  const closed = bars.filter((b) => !b.live);
  const atr = atrSeries(closed);
  const ewo = ewoSeries(closed);
  const price = bars[bars.length - 1].c;
  const cands = [];
  EW_DEGREES.forEach((k) => {
    const piv = zigzag(closed, atr, k);
    const end = piv.length - 1;
    for (let s = Math.max(0, end - 8); s <= end - 2; s++) {
      const c = scoreCount(piv.slice(s, end + 1), closed, ewo);
      if (c) { c.k = k; c.piv = piv; cands.push(c); }
    }
  });
  cands.sort((a, b) => b.score - a.score);
  const best = cands[0];
  if (!best) return { price, closed, atr, ewo, best: null };
  const key = (c) => `${c.m}:${c.d}`;
  const alt = cands.find((c) => key(c) !== key(best));
  const a = atr[atr.length - 1];
  best.proj = ewProjection(best, price, a);
  if (alt) alt.proj = ewProjection(alt, price, a);
  return { price, closed, atr, ewo, best, alt, a };
}

const WAVE_LABELS = ["0", "1", "2", "3", "4", "5", "A", "B", "C"];

function drawEWChart(r) {
  const cv = document.getElementById("ew-chart");
  const dpr = window.devicePixelRatio || 1;
  const W = cv.clientWidth, H = 320;
  cv.width = W * dpr; cv.height = H * dpr;
  const g = cv.getContext("2d");
  g.scale(dpr, dpr);
  const c = r.best;
  const first = Math.max(0, Math.min(c.pts[0].i - 8, r.closed.length - 60));
  const bars = r.closed.slice(first);
  const N = bars.length;
  const axis = 58, padT = 14, padB = 22, plotW = W - axis, ewoH = 40;
  const pr = c.proj;
  const extra = [...pr.targets, pr.inval].filter((v) => v);
  let hi = Math.max(...bars.map((b) => b.h), ...extra), lo = Math.min(...bars.map((b) => b.l), ...extra);
  const sp = hi - lo || 1; hi += sp * 0.05; lo -= sp * 0.05;
  const priceH = H - padT - padB - ewoH;
  const y = (v) => padT + (hi - v) / (hi - lo) * priceH;
  const step = plotW / (N + 6);
  const x = (i) => (i - first) * step + step / 2;
  g.font = "10px Roboto, sans-serif";

  for (let k = 0; k <= 4; k++) {
    const v = lo + (hi - lo) * k / 4;
    g.strokeStyle = "rgba(247,215,116,0.06)"; g.beginPath(); g.moveTo(0, y(v)); g.lineTo(plotW, y(v)); g.stroke();
    g.fillStyle = "rgba(247,215,116,0.45)"; g.fillText(fmt(v), plotW + 4, y(v) + 3);
  }
  if (pr.zone) {
    const zt = Math.max(...pr.zone), zb = Math.min(...pr.zone);
    const grd = g.createLinearGradient(0, y(zt), 0, y(zb));
    grd.addColorStop(0, "rgba(247,215,116,0.18)"); grd.addColorStop(1, "rgba(247,215,116,0.05)");
    g.fillStyle = grd; g.fillRect(x(c.pts[c.m - 1].i), y(zt), plotW - x(c.pts[c.m - 1].i), y(zb) - y(zt));
  }
  bars.forEach((b, k) => {
    const i = k + first, up = b.c >= b.o;
    g.strokeStyle = up ? "rgba(25,226,138,0.55)" : "rgba(255,77,90,0.55)";
    g.beginPath(); g.moveTo(x(i), y(b.h)); g.lineTo(x(i), y(b.l)); g.stroke();
    g.fillStyle = up ? "rgba(25,226,138,0.45)" : "rgba(255,77,90,0.45)";
    g.fillRect(x(i) - step * 0.3, y(Math.max(b.o, b.c)), step * 0.6, Math.max(1, Math.abs(y(b.o) - y(b.c))));
  });
  const lineAt = (v, color, label, dash) => {
    g.setLineDash(dash); g.strokeStyle = color; g.beginPath(); g.moveTo(0, y(v)); g.lineTo(plotW, y(v)); g.stroke(); g.setLineDash([]);
    g.fillStyle = color; g.fillRect(plotW, y(v) - 7, axis, 14);
    g.fillStyle = "#050505"; g.fillText(`${label} ${fmt(v)}`.slice(0, 11), plotW + 2, y(v) + 3);
  };
  pr.targets.slice(0, 3).forEach((t, k) => lineAt(t, "rgba(80,200,255,0.8)", `T${k + 1}`, [4, 3]));
  lineAt(pr.inval, "rgba(255,77,90,0.9)", "X", [2, 3]);

  const pts = c.pts.filter((p) => p.i >= first);
  g.shadowColor = "rgba(247,215,116,0.7)"; g.shadowBlur = 8;
  g.strokeStyle = "#f7d774"; g.lineWidth = 2;
  g.beginPath();
  pts.forEach((p, k) => (k ? g.lineTo(x(p.i), y(p.p)) : g.moveTo(x(p.i), y(p.p))));
  g.lineTo(plotW - step * 2, y(r.price));
  g.stroke(); g.shadowBlur = 0; g.lineWidth = 1;
  c.pts.forEach((p, k) => {
    if (p.i < first) return;
    const cx = x(p.i), cy = y(p.p) + (p.t > 0 ? -13 : 13);
    const rg = g.createRadialGradient(cx - 3, cy - 3, 1, cx, cy, 10);
    const corr = k > 5;
    rg.addColorStop(0, "#fff8dc"); rg.addColorStop(0.5, corr ? "#7fb2ff" : "#f2c14e"); rg.addColorStop(1, corr ? "#1d3d78" : "#7a4d0a");
    g.fillStyle = "rgba(0,0,0,0.5)"; g.beginPath(); g.arc(cx + 2, cy + 3, 9, 0, Math.PI * 2); g.fill();
    g.fillStyle = rg; g.beginPath(); g.arc(cx, cy, 9, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#1a1003"; g.font = "bold 11px Roboto, sans-serif"; g.textAlign = "center";
    g.fillText(k === 0 ? "•" : WAVE_LABELS[k], cx, cy + 4); g.textAlign = "left"; g.font = "10px Roboto, sans-serif";
  });
  g.fillStyle = "#fff3c4"; g.beginPath(); g.arc(plotW - step * 2, y(r.price), 3, 0, Math.PI * 2); g.fill();

  const top = H - padB - ewoH + 6, eh = ewoH - 8;
  const ew = r.ewo.slice(first);
  const em = Math.max(...ew.map(Math.abs)) || 1;
  g.fillStyle = "rgba(247,215,116,0.5)"; g.fillText("EWO 5/35", 2, top + 8);
  ew.forEach((v, k) => {
    const h = (v / em) * eh / 2;
    g.fillStyle = v >= 0 ? "rgba(25,226,138,0.6)" : "rgba(255,77,90,0.6)";
    g.fillRect(x(k + first) - step * 0.3, top + eh / 2 - Math.max(0, h), step * 0.6, Math.abs(h));
  });
}

function renderElliott(r, meta) {
  const c = r.best, pr = c.proj;
  const sig = pr.sig;
  const P = c.pts.map((p) => p.p);
  document.getElementById("ew-head").innerHTML = `
    <div class="smc-signal ${sig}"><b>${SIG_AR[sig]}</b><span>${sig === "buy" ? "BUY" : sig === "sell" ? "SELL" : "WAIT"}</span></div>
    <div class="smc-meter"><div class="smc-meter-fill" style="width:${c.score}%"></div><i style="left:${c.score}%"></i></div>
    <div class="smc-meter-scale"><span>ضعيفة</span><b>دقة العدّة ${c.score}%</b><span>مثالية</span></div>
    <p class="smc-meta">XAUUSD · ${tfLabel(meta.tf)} · ${fmt(r.price)} · ${meta.time}${meta.note ? " · " + meta.note : ""}</p>`;
  drawEWChart(r);
  const dirAr = c.d > 0 ? "صاعد" : "هابط";
  const waves = c.pts.slice(1).map((p, k) => `<li>الموجة <b>${WAVE_LABELS[k + 1]}</b>: <bdi dir="ltr">${fmt(c.pts[k].p)} → ${fmt(p.p)}</bdi>${k === c.m - 1 ? ' <em class="up">(قيد التكوّن)</em>' : ""}</li>`).join("");
  let plan = `<h4>${pr.state}</h4><div class="g-line ${sig === "buy" ? "up" : sig === "sell" ? "down" : "gold"}"><b>الإرشاد</b><p>${pr.text}</p></div>`;
  const rows = [];
  if (pr.zone) rows.push(lvlRow("منطقة الدخول (من)", pr.zone[0], "gold"), lvlRow("منطقة الدخول (إلى)", pr.zone[1], "gold"));
  if (pr.plan) rows.push(lvlRow("الدخول Entry", pr.plan.entry, "gold"), lvlRow("وقف الخسارة SL", pr.plan.stop, pr.plan.dir > 0 ? "down" : "up"));
  pr.targets.slice(0, 3).forEach((t, k) => rows.push(lvlRow(`الهدف ${k + 1}`, t, c.d * (t - r.price) > 0 === (c.m < 6) ? "up" : "down")));
  rows.push(lvlRow("مستوى إبطال العدّة", pr.inval, "down"));
  if (pr.plan) rows.push(`<tr><td>العائد/المخاطرة</td><td class="gold">1 : ${pr.plan.rr.toFixed(2)}</td></tr>`);
  plan += `<table class="levels smc-plan"><tbody>${rows.join("")}</tbody></table>`;
  document.getElementById("ew-plan").innerHTML = plan;
  const altHtml = r.alt ? `<div class="g-line gold"><b>العدّة البديلة (${r.alt.score}%)</b><p>${r.alt.d > 0 ? "دافع صاعد" : "دافع هابط"} — ${r.alt.proj.state}. الإبطال ${fmt(r.alt.proj.inval)}.</p></div>` : "";
  document.getElementById("ew-details").innerHTML = `<h4>العدّة الأساسية <small>${dirAr} · درجة ${EW_DEGREE_AR[c.k]} · ZigZag ${c.k}×ATR</small></h4>
    <ul class="smc-list">${waves}${c.notes.map((n) => `<li><em>${n}</em></li>`).join("")}</ul>${altHtml}
    <p class="g-note">القواعد المطبقة: الموجة 2 لا تتجاوز بداية الموجة 1، الموجة 3 ليست الأقصر، الموجة 4 لا تدخل منطقة الموجة 1. الدقة تعتمد على مطابقة نسب فيبوناتشي والتناوب ودايفرجنس EWO. ليست نصيحة مالية.</p>`;
}

async function runElliott() {
  const tf = document.getElementById("ew-tf").value;
  const st = document.getElementById("ew-status");
  const btn = document.getElementById("ew-run");
  haptic();
  btn.disabled = true;
  st.textContent = "جارٍ جلب الشموع وعدّ الموجات…";
  try {
    const limit = { "1d": 500, "1w": 400, "1mo": 400 }[tf] || 1000;
    const { bars, cached } = await fetchBars(tf, limit);
    const r = analyzeElliott(bars);
    if (!r.best) { st.textContent = "لم يتم العثور على عدّة موجات صحيحة على هذا الإطار. جرّب إطارًا آخر."; return; }
    ewLast = r;
    const time = fmtTime(new Date(), { hour: "2-digit", minute: "2-digit" });
    document.getElementById("ew-result").hidden = false;
    renderElliott(r, { tf, time, note: cached ? "بيانات محفوظة" : "" });
    if (typeof tgOnElliott === "function") tgOnElliott(r, tf);
    st.textContent = `تم التحليل · ${r.closed.length} شمعة`;
    addToHistory(`Elliott ${tfLabel(tf)}: ${r.best.proj.state.split(" — ")[0]} (${r.best.score}%) @ ${fmt(r.price)}`, "calc");
  } catch (e) {
    st.textContent = "تعذر جلب البيانات. تحقق من الاتصال بالإنترنت.";
  } finally {
    btn.disabled = false;
  }
}

document.addEventListener("DOMContentLoaded", () => {
  document.getElementById("ew-plan").addEventListener("click", (e) => {
    const cell = e.target.closest("td.price");
    if (cell) sendToCalculator(parseFloat(cell.dataset.v));
  });
});
