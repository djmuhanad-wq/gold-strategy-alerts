/* Breakout (volatility-expansion) detector.
   Features: Bollinger BandWidth squeeze, TTM squeeze (BB inside Keltner), Crabel NR7/inside bar,
   Bulk Volume Classification order-flow (Easley, López de Prado & O'Hara), VPIN, hour-relative volume,
   Wyckoff effort-vs-result. A logistic model is fitted on the oldest 70% of real history and evaluated
   on the newest 30% (never seen in fitting); every reported rate comes from that out-of-sample part. */
const BO_SPEC = {
  "1m": { i: "1m", r: "7d", H: 10, ms: 60e3 },
  "5m": { i: "5m", r: "60d", H: 8, ms: 300e3 },
  "15m": { i: "15m", r: "60d", H: 8, ms: 15 * 60e3 },
  "30m": { i: "30m", r: "60d", H: 6, ms: 30 * 60e3 },
  "1h": { i: "60m", r: "730d", H: 5, ms: 3600e3 },
  "4h": { i: "60m", r: "730d", agg: 4, H: 3, ms: 4 * 3600e3 },
  "1d": { i: "1d", r: "10y", H: 5, ms: 864e5 },
  "1w": { i: "1wk", r: "10y", H: 4, ms: 7 * 864e5 },
  "1mo": { i: "1mo", r: "max", H: 3, ms: 28 * 864e5 }
};
const BO_X = [
  ["bbp", "انضغاط بولنجر (BandWidth percentile)"], ["sq", "TTM Squeeze (البولنجر داخل كلتنر)"], ["nr7", "NR7 أضيق شمعة في 7"],
  ["ins", "Inside Bar"], ["vpinz", "VPIN (سمّية تدفق الأوامر) z"], ["adelta", "|Delta| تدفق الأوامر 10 شموع"],
  ["rvol", "الفوليوم النسبي لنفس الساعة RVOL"], ["voltr", "اتجاه الفوليوم 5/50"], ["absorb", "امتصاص: فوليوم مرتفع ومدى ضيق"],
  ["aclv", "|CLV| موقع الإغلاق في الشمعة"], ["atrr", "ATR5 / ATR50"], ["hour", "توقيت الجلسة (معدل الانفجار التاريخي للساعة)"]
];
const BO_D = [["delta10", "Delta 10"], ["delta20", "Delta 20"], ["cmf", "CMF 20"], ["clv", "CLV"], ["box", "موقع السعر في النطاق"], ["trend", "اتجاه EMA50/200"], ["ret5", "زخم 5 شموع"]];
const boCache = {};
let boLast = null;

function ncdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989423 * Math.exp(-x * x / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}
function rollMS(a, i, k) {
  if (i < k - 1) return null;
  let s = 0, q = 0;
  for (let j = i - k + 1; j <= i; j++) { if (!isFinite(a[j])) return null; s += a[j]; q += a[j] * a[j]; }
  const m = s / k;
  return { m, s: Math.sqrt(Math.max(q / k - m * m, 0)) };
}

function boFeatures(bars, intraday, W = 250) {
  const n = bars.length, c = bars.map((b) => b.c), h = bars.map((b) => b.h), l = bars.map((b) => b.l), v = bars.map((b) => b.v);
  const tr = bars.map((b, i) => (i ? Math.max(b.h - b.l, Math.abs(b.h - c[i - 1]), Math.abs(b.l - c[i - 1])) : b.h - b.l));
  const rng = bars.map((b) => b.h - b.l);
  const dp = c.map((x, i) => (i ? x - c[i - 1] : 0));
  const clv = bars.map((b) => (b.h > b.l ? ((b.c - b.l) - (b.h - b.c)) / (b.h - b.l) : 0));
  const bbw = new Array(n).fill(NaN), imb = new Array(n).fill(NaN), vpin = new Array(n).fill(NaN);
  const ema = (k) => { const a = 2 / (k + 1); let e = c[0]; return c.map((x) => (e = e + a * (x - e))); };
  const e50 = ema(50), e200 = ema(200);
  const hourVols = {};
  const F = [];
  for (let i = 0; i < n; i++) {
    const s20 = rollMS(c, i, 20);
    if (s20) bbw[i] = (4 * s20.s) / s20.m;
    const sd = rollMS(dp, i, 50);
    imb[i] = sd && sd.s > 0 ? v[i] * (2 * ncdf(dp[i] / sd.s) - 1) : NaN;
    if (i >= 69) {
      let a = 0, vv = 0;
      for (let j = i - 19; j <= i; j++) { a += Math.abs(imb[j]); vv += v[j]; }
      vpin[i] = vv > 0 ? a / vv : NaN;
    }
    let rvol = NaN;
    const hr = intraday ? bars[i].t.getUTCHours() : 0;
    if (intraday) {
      const hv = hourVols[hr] || (hourVols[hr] = []);
      if (hv.length >= 10) rvol = Math.log(v[i] / (hv.slice(-20).reduce((x, y) => x + y, 0) / Math.min(20, hv.length)));
      hv.push(v[i]);
    }
    if (i < W + 20) { F.push(null); continue; }
    let below = 0;
    for (let j = i - W + 1; j <= i; j++) if (bbw[j] <= bbw[i]) below++;
    const atr = (k) => rollMS(tr, i, k).m;
    const atr14 = atr(14), atr50 = atr(50);
    const sumWin = (k, f) => { let a = 0, vv = 0; for (let j = i - k + 1; j <= i; j++) { a += f(j); vv += v[j]; } return vv > 0 ? a / vv : 0; };
    const vz = rollMS(v, i, 20), rz = rollMS(rng, i, 20), vp = rollMS(vpin, i, 100);
    const v5 = rollMS(v, i, 5).m, v50 = rollMS(v, i, 50).m;
    if (!intraday) rvol = v50 > 0 && v[i] > 0 ? Math.log(v[i] / rollMS(v, i, 20).m) : NaN;
    let hh = -Infinity, ll = Infinity;
    for (let j = i - 19; j <= i; j++) { hh = Math.max(hh, h[j]); ll = Math.min(ll, l[j]); }
    let mn7 = Infinity;
    for (let j = i - 6; j <= i; j++) mn7 = Math.min(mn7, rng[j]);
    const f = {
      i, hr, atr50,
      bbp: below / W, sq: 2 * s20val(c, i) < 1.5 * atr14 ? 1 : 0, nr7: rng[i] <= mn7 ? 1 : 0,
      ins: h[i] <= h[i - 1] && l[i] >= l[i - 1] ? 1 : 0,
      vpinz: vp && vp.s > 0 ? (vpin[i] - vp.m) / vp.s : 0,
      delta10: sumWin(10, (j) => imb[j]), delta20: sumWin(20, (j) => imb[j]),
      rvol, voltr: v5 > 0 && v50 > 0 ? Math.log(v5 / v50) : NaN,
      absorb: (vz && vz.s > 0 ? (v[i] - vz.m) / vz.s : 0) - (rz && rz.s > 0 ? (rng[i] - rz.m) / rz.s : 0),
      clv: clv[i], cmf: sumWin(20, (j) => clv[j] * v[j]), atrr: Math.log(atr(5) / atr50),
      box: hh > ll ? (c[i] - (hh + ll) / 2) / ((hh - ll) / 2) : 0, boxH: hh, boxL: ll,
      trend: (e50[i] - e200[i]) / atr50, ret5: (c[i] - c[i - 5]) / atr50
    };
    f.adelta = Math.abs(f.delta10); f.aclv = Math.abs(f.clv);
    F.push(BO_X.every(([k]) => k === "hour" || isFinite(f[k])) && atr50 > 0 ? f : null);
  }
  return F;
}
function s20val(c, i) { return rollMS(c, i, 20).s; }

function logitFit(X, y, lambda = 2) {
  const d = X[0].length + 1, w = new Array(d).fill(0);
  for (let it = 0; it < 15; it++) {
    const g = new Array(d).fill(0), Hm = Array.from({ length: d }, () => new Array(d).fill(0));
    X.forEach((x, r) => {
      const z = [1, ...x];
      const p = 1 / (1 + Math.exp(-z.reduce((s, zi, k) => s + zi * w[k], 0))), q = p * (1 - p), e = p - y[r];
      for (let a = 0; a < d; a++) { g[a] += e * z[a]; for (let b = a; b < d; b++) Hm[a][b] += q * z[a] * z[b]; }
    });
    for (let a = 0; a < d; a++) { for (let b = 0; b < a; b++) Hm[a][b] = Hm[b][a]; if (a) { Hm[a][a] += lambda; g[a] += lambda * w[a]; } }
    const step = solve(Hm, g);
    let mx = 0;
    step.forEach((s, k) => { w[k] -= s; mx = Math.max(mx, Math.abs(s)); });
    if (mx < 1e-6) break;
  }
  return w;
}
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c] || 1e-12;
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / d; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / (r[i] || 1e-12));
}
const prob = (w, x) => 1 / (1 + Math.exp(-(w[0] + x.reduce((s, xi, k) => s + xi * w[k + 1], 0))));
function auc(p, y) {
  const idx = p.map((v, i) => i).sort((a, b) => p[a] - p[b]);
  let rank = 0, pos = 0, sum = 0;
  idx.forEach((i, r) => { if (y[i]) { pos++; sum += r + 1; } rank++; });
  const neg = rank - pos;
  return pos && neg ? (sum - pos * (pos + 1) / 2) / (pos * neg) : NaN;
}
function standardize(rows, idx) {
  const d = rows[idx[0]].length, mu = new Array(d).fill(0), sd = new Array(d).fill(0);
  idx.forEach((i) => rows[i].forEach((x, k) => (mu[k] += x / idx.length)));
  idx.forEach((i) => rows[i].forEach((x, k) => (sd[k] += (x - mu[k]) ** 2 / idx.length)));
  return { mu, sd: sd.map((s) => Math.sqrt(s) || 1), z(x) { return x.map((v, k) => (v - this.mu[k]) / this.sd[k]); } };
}
const quant = (a, q) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);

async function boHistory(tf) {
  const k = tf, sp = BO_SPEC[tf];
  if (boCache[k] && Date.now() - boCache[k].at < 10 * 60e3) return boCache[k];
  let bars = await fetchYahoo("GC=F", sp.i, sp.r);
  if (sp.agg) bars = aggregateBars(bars, sp.agg);
  const now = Date.now();
  if (tf === "1w" || tf === "1mo") { const ag = aggregateCal(bars.slice(-1), tf === "1w" ? "w" : "m"); if (bars.length && ag[0].live) bars = bars.slice(0, -1); }
  bars = bars.filter((b) => !b.live && b.v > 0 && b.t.getTime() + sp.ms <= now);
  return (boCache[k] = { bars, at: Date.now() });
}

function boModel(bars, tf) {
  const sp = BO_SPEC[tf], H = sp.H, intraday = !isHTF(tf);
  const F = boFeatures(bars, intraday, bars.length > 1500 ? 250 : 100), n = bars.length;
  const fr = new Array(n).fill(NaN), up = new Array(n).fill(NaN);
  for (let i = 0; i + H < n; i++) {
    let hh = -Infinity, ll = Infinity;
    for (let j = i + 1; j <= i + H; j++) { hh = Math.max(hh, bars[j].h); ll = Math.min(ll, bars[j].l); }
    if (F[i]) { fr[i] = (hh - ll) / F[i].atr50; up[i] = bars[i + H].c > bars[i].c ? 1 : 0; }
  }
  const idx = F.map((f, i) => (f && isFinite(fr[i]) ? i : -1)).filter((i) => i >= 0);
  if (idx.length < (intraday ? 600 : 120)) throw new Error("التاريخ المتاح غير كافٍ لبناء النموذج");
  const cut = Math.floor(idx.length * 0.7), train = idx.slice(0, cut), test = idx.slice(cut + H);
  const thr = quant(train.map((i) => fr[i]), 0.8), y = fr.map((x) => (x >= thr ? 1 : 0));
  const hourRate = {};
  if (intraday) {
    const agg = {};
    train.forEach((i) => { const a = agg[F[i].hr] || (agg[F[i].hr] = [0, 0]); a[0] += y[i]; a[1]++; });
    Object.entries(agg).forEach(([hr, [s, m]]) => (hourRate[hr] = (s + 0.2 * 20) / (m + 20)));
  }
  const keys = BO_X.map(([k]) => k).filter((k) => intraday || k !== "hour");
  const row = (f) => keys.map((k) => (k === "hour" ? hourRate[f.hr] ?? 0.2 : f[k]));
  const rows = F.map((f) => (f ? row(f) : null));
  const S = standardize(rows, train);
  const w = logitFit(train.map((i) => S.z(rows[i])), train.map((i) => y[i]));
  const p = (i) => prob(w, S.z(rows[i]));
  const pTrain = train.map(p), pTest = test.map(p), yTest = test.map((i) => y[i]);
  const qs = [0.2, 0.4, 0.6, 0.8, 0.9].map((q) => quant(pTrain, q));
  const bucketOf = (pv) => qs.filter((q) => pv >= q).length;
  const buckets = Array.from({ length: 6 }, () => ({ n: 0, hit: 0, p: 0 }));
  pTest.forEach((pv, j) => { const b = buckets[bucketOf(pv)]; b.n++; b.hit += yTest[j]; b.p += pv; });
  const top = test.filter((i, j) => pTest[j] >= qs[4]);
  // direction model, fitted only on train explosions
  const dk = BO_D.map(([k]) => k), drow = (f) => dk.map((k) => f[k]);
  const trE = train.filter((i) => y[i]), teE = test.filter((i) => y[i]);
  const DS = standardize(F.map((f) => (f ? drow(f) : null)), trE);
  const wd = logitFit(trE.map((i) => DS.z(drow(F[i]))), trE.map((i) => up[i]), 5);
  const pd = (i) => prob(wd, DS.z(drow(F[i])));
  const dirHits = teE.filter((i) => (pd(i) >= 0.5 ? 1 : 0) === up[i]).length;
  const upShare = mean(teE.map((i) => up[i]));
  const confE = teE.filter((i) => Math.abs(pd(i) - 0.5) >= 0.1);
  const confHits = confE.filter((i) => (pd(i) >= 0.5 ? 1 : 0) === up[i]).length;
  const last = F[n - 1];
  if (!last) throw new Error("آخر شمعة غير صالحة للحساب");
  const pNow = prob(w, S.z(row(last))), bNow = bucketOf(pNow);
  const pctNow = pTest.filter((x) => x <= pNow).length / pTest.length;
  const imp = keys.map((k, j) => ({ k, w: w[j + 1], z: S.z(row(last))[j] })).sort((a, b) => Math.abs(b.w) - Math.abs(a.w));
  const dimp = dk.map((k, j) => ({ k, w: wd[j + 1], z: DS.z(drow(last))[j] })).sort((a, b) => Math.abs(b.w) - Math.abs(a.w));
  // historical percentile of the current feature values (all history)
  const allF = F.filter(Boolean);
  const pctl = (k) => allF.filter((f) => f[k] <= last[k]).length / allF.length;
  return {
    tf, H, n, thr, bars, last, keys, hourRate, intraday,
    base: mean(yTest), baseTrain: mean(train.map((i) => y[i])),
    aucTest: auc(pTest, yTest), aucTrain: auc(pTrain, train.map((i) => y[i])),
    buckets, topHit: mean(top.map((i) => y[i])), topN: top.length,
    pNow, bNow, bucketNow: buckets[bNow], pctNow,
    dirNow: pd(n - 1), dirAcc: teE.length ? dirHits / teE.length : NaN, dirN: teE.length, upShare,
    confAcc: confE.length ? confHits / confE.length : NaN, confN: confE.length,
    imp, dimp, pctl, from: bars[train[0]].t, splitAt: bars[test[0]].t, to: bars[test[test.length - 1]].t,
    nTrain: train.length, nTest: test.length
  };
}

async function runBreakout() {
  const tf = document.getElementById("bo-tf").value, st = document.getElementById("bo-status"), btn = document.getElementById("bo-run");
  btn.disabled = true;
  st.textContent = "جلب التاريخ الحقيقي وبناء النموذج…";
  try {
    const [hist, spot] = await Promise.all([boHistory(tf), fetchBars(tf, 1000).catch(() => null)]);
    await new Promise((r) => setTimeout(r, 30));
    const m = boModel(hist.bars, tf);
    m.spot = spot;
    boLast = m;
    renderBreakout(m);
    if (typeof tgOnBreakout === "function") tgOnBreakout(m);
    st.textContent = `تم · ${fmtTime(new Date(), { hour: "2-digit", minute: "2-digit" })} · ${m.n} شمعة حقيقية`;
  } catch (e) {
    st.textContent = "تعذّر التحليل: " + (e.message || e);
  } finally { btn.disabled = false; }
}

function boLevels(m) {
  const f = m.last, sp = m.spot;
  let src = "Yahoo GC=F (عقود آجلة)", hh = f.boxH, ll = f.boxL, atr = f.atr50, price = m.bars[m.bars.length - 1].c;
  if (sp && sp.bars && sp.bars.length >= 60) {
    const b = sp.bars.filter((x) => !x.live), a = atrSeries(b, 50), w = b.slice(-20);
    hh = Math.max(...w.map((x) => x.h)); ll = Math.min(...w.map((x) => x.l)); atr = a[a.length - 1];
    price = sp.bars[sp.bars.length - 1].c; src = sp.source;
  }
  const buf = 0.1 * atr, move = m.thr * atr;
  return { src, hh, ll, atr, price, move, buy: hh + buf, sell: ll - buf, mid: (hh + ll) / 2 };
}

function renderBreakout(m) {
  const L = boLevels(m), pc = (x) => (x * 100).toFixed(1) + "%";
  const b = m.bucketNow, histRate = b.n ? b.hit / b.n : NaN, lift = histRate / m.base;
  const level = m.bNow >= 5 ? ["sell", "مرتفع جدًا (أعلى 10% تاريخيًا)"] : m.bNow >= 4 ? ["gold", "مرتفع (أعلى 20%)"] : m.bNow >= 2 ? ["gold", "متوسط"] : ["buy", "منخفض — تقلب هادئ متوقع"];
  const dirP = m.dirNow, dirTxt = Math.abs(dirP - 0.5) < 0.1 ? "غير محسوم — انتظر كسر أحد طرفي النطاق" : dirP > 0.5 ? `صعودي (${pc(dirP)})` : `هبوطي (${pc(1 - dirP)})`;
  const nr = typeof newsRiskNow === "function" ? newsRiskNow() : null;
  const tfMs = BO_SPEC[m.tf].ms, xname = Object.fromEntries([...BO_X, ...BO_D]);
  const f = m.last;
  const diag = [
    ["bbp", `${pc(f.bbp)}`, f.bbp <= 0.1 ? "انضغاط شديد" : f.bbp <= 0.25 ? "انضغاط" : "عادي"],
    ["sq", f.sq ? "نعم" : "لا", f.sq ? "تقلب منضغط" : ""],
    ["nr7", f.nr7 ? "نعم" : "لا", ""], ["ins", f.ins ? "نعم" : "لا", ""],
    ["rvol", isFinite(f.rvol) ? "×" + Math.exp(f.rvol).toFixed(2) : "—", f.rvol > 0.4 ? "فوليوم أعلى من المعتاد لهذه الساعة" : f.rvol < -0.4 ? "فوليوم ضعيف" : ""],
    ["delta10", (f.delta10 * 100).toFixed(0) + "%", f.delta10 > 0.15 ? "ضغط شراء" : f.delta10 < -0.15 ? "ضغط بيع" : "متوازن"],
    ["vpinz", f.vpinz.toFixed(2), f.vpinz > 1 ? "عدم توازن أوامر مرتفع" : ""],
    ["absorb", f.absorb.toFixed(2), f.absorb > 1.5 ? "امتصاص (جهد بلا نتيجة — وايكوف)" : ""],
    ["cmf", (f.cmf * 100).toFixed(0) + "%", f.cmf > 0.1 ? "تجميع" : f.cmf < -0.1 ? "تصريف" : ""],
    ["atrr", "×" + Math.exp(f.atrr).toFixed(2), f.atrr < -0.3 ? "التقلب القصير أقل من الطويل" : f.atrr > 0.3 ? "التقلب يتوسع بالفعل" : ""]
  ];
  let windows = "";
  if (m.intraday) {
    const step = m.tf === "4h" ? 4 : 1, now = Date.now(), list = [];
    for (let k = 1; k <= 24 / step; k++) {
      const t = new Date(Math.ceil(now / (step * 3600e3)) * step * 3600e3 + (k - 1) * step * 3600e3);
      const r = m.hourRate[t.getUTCHours()];
      if (r != null && t.getUTCDay() !== 6) list.push({ t, r });
    }
    list.sort((a, b) => b.r - a.r);
    windows = `<h4>أقوى نوافذ الانفجار خلال 24 ساعة (من التاريخ)</h4><table class="levels"><tbody>${list.slice(0, 4).map((x) => `<tr><td><bdi dir="ltr">${fmtTime(x.t, { weekday: "short", hour: "2-digit", minute: "2-digit" })}</bdi></td><td>معدل الانفجار التاريخي <b>${pc(x.r)}</b> مقابل ${pc(m.baseTrain)} متوسط</td></tr>`).join("")}</tbody></table>`;
  }
  document.getElementById("bo-out").innerHTML = `
    <div class="g-line ${level[0]}"><b>احتمال انفجار سعري خلال ${m.H} شموع ${tfLabel(m.tf)}: ${level[1]}</b>
      <p>تقدير النموذج <strong>${pc(m.pNow)}</strong> · في فترة الاختبار (بيانات لم يرها النموذج) الحالات المشابهة انفجرت فعلًا في <strong>${isFinite(histRate) ? pc(histRate) : "—"}</strong> (${b.n} حالة) مقابل ${pc(m.base)} لأي شمعة عشوائية${isFinite(lift) ? ` — أي ×${lift.toFixed(2)}` : ""}.</p>
      <p>تعريف الانفجار: مدى الشموع الـ ${m.H} التالية ≥ ${m.thr.toFixed(2)} × ATR50 (≈ ${fmt(L.move)}$ حاليًا) — أعلى 20% من الحركات تاريخيًا.</p></div>
    ${nr ? `<div class="g-line sell"><b>⚠ خبر قوي قريب: ${nr.title} — ${nr.when}</b><p>الأخبار المجدولة سبب معروف للانفجار ولا تدخل في النموذج (لا يوجد أرشيف أخبار مجاني)، فخذها في الحسبان.</p></div>` : ""}
    <div class="g-line gold"><b>الاتجاه المرجّح عند الانفجار: ${dirTxt}</b>
      <p>من نموذج تدفق الأوامر (BVC Delta وCMF والزخم وموقع السعر). دقته في فترة الاختبار: <strong>${pc(m.dirAcc)}</strong> على ${m.dirN} انفجار (نسبة الانفجارات الصاعدة ${pc(m.upShare)})، و<strong>${isFinite(m.confAcc) ? pc(m.confAcc) : "—"}</strong> عندما يكون الاحتمال بعيدًا عن 50% بأكثر من 10 نقاط (${m.confN} حالة).</p></div>
    <h4>نطاق الانضغاط ومستويات الكسر</h4>
    <table class="levels"><tbody>
      <tr class="lvl-r"><td>كسر صاعد (Buy Stop)</td><td class="up"><b class="to-calc" onclick="sendToCalculator(${L.buy.toFixed(2)})">${fmt(L.buy)}</b></td></tr>
      <tr><td>أعلى النطاق (20 شمعة)</td><td>${fmt(L.hh)}</td></tr>
      <tr><td>السعر الحالي</td><td><b>${fmt(L.price)}</b></td></tr>
      <tr><td>منتصف النطاق (وقف مرجعي)</td><td>${fmt(L.mid)}</td></tr>
      <tr><td>أسفل النطاق</td><td>${fmt(L.ll)}</td></tr>
      <tr class="lvl-s"><td>كسر هابط (Sell Stop)</td><td class="down"><b class="to-calc" onclick="sendToCalculator(${L.sell.toFixed(2)})">${fmt(L.sell)}</b></td></tr>
    </tbody></table>
    <p class="smc-meta">المستويات من ${L.src} · ATR50 = ${fmt(L.atr)} · هامش الكسر 0.1×ATR. مستويات مرجعية وليست صفقة مختبرة.</p>
    <button class="gold-btn" onclick="boAlerts()">🔔 تنبيه عند كسر طرفي النطاق</button>
    ${windows}
    <h4>تشريح الشمعة السابقة للانفجار (آخر شمعة مغلقة)</h4>
    <table class="levels"><thead><tr><th>المؤشر</th><th>القيمة</th><th>القراءة</th></tr></thead><tbody>
      ${diag.map(([k, v, t]) => `<tr><td>${xname[k]}</td><td>${v}</td><td>${t || "—"}${["bbp", "rvol", "vpinz", "absorb", "atrr"].includes(k) ? `<br><small class="g-note">أعلى من ${pc(m.pctl(k))} من التاريخ</small>` : ""}</td></tr>`).join("")}
    </tbody></table>
    <p class="smc-meta">آخر شمعة: <bdi dir="ltr">${fmtTime(m.bars[m.bars.length - 1].t, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</bdi> · Yahoo GC=F</p>
    <h4>ماذا تعلّم النموذج من بيانات الذهب</h4>
    <table class="levels"><thead><tr><th>العامل</th><th>الوزن</th><th>الآن</th></tr></thead><tbody>
      ${m.imp.map((x) => `<tr><td>${xname[x.k]}</td><td class="${x.w > 0 ? "up" : "down"}">${x.w > 0 ? "+" : ""}${x.w.toFixed(2)}</td><td>${x.z > 0 ? "+" : ""}${x.z.toFixed(1)}σ</td></tr>`).join("")}
    </tbody></table>
    <p class="g-note">الوزن الموجب يعني أن ارتفاع العامل زاد احتمال الانفجار تاريخيًا، والسالب العكس. العوامل ضعيفة الوزن لم تُظهر قدرة تنبؤية على الذهب في هذه البيانات.</p>
    <h4>المعايرة على فترة الاختبار</h4>
    <table class="levels bt-t"><thead><tr><th>فئة الاحتمال</th><th>حالات</th><th>متوسط التقدير</th><th>انفجر فعلًا</th></tr></thead><tbody>
      ${m.buckets.map((x, k) => `<tr${k === m.bNow ? ' class="lvl-pp"' : ""}><td>${["أدنى 20%", "20–40%", "40–60%", "60–80%", "80–90%", "أعلى 10%"][k]}${k === m.bNow ? " ◀ الآن" : ""}</td><td>${x.n}</td><td>${x.n ? pc(x.p / x.n) : "—"}</td><td><b>${x.n ? pc(x.hit / x.n) : "—"}</b></td></tr>`).join("")}
    </tbody></table>
    ${m.nTest < 200 ? `<div class="g-line gold"><b>⚠ عينة الاختبار صغيرة (${m.nTest} شمعة)</b><span>تاريخ هذا الإطار قصير، فالنسب و AUC غير مستقرة إحصائيًا. استخدمها كمؤشر تقريبي فقط.</span></div>` : ""}
    <p class="smc-meta">AUC الاختبار <strong>${m.aucTest.toFixed(3)}</strong> (0.5 = عشوائي، 1 = مثالي) · التدريب ${m.aucTrain.toFixed(3)} · تدريب ${m.nTrain} شمعة <bdi dir="ltr">${fmtTime(m.from, { day: "2-digit", month: "short", year: "numeric" })}</bdi> → اختبار ${m.nTest} شمعة من <bdi dir="ltr">${fmtTime(m.splitAt, { day: "2-digit", month: "short", year: "numeric" })}</bdi> إلى <bdi dir="ltr">${fmtTime(m.to, { day: "2-digit", month: "short", year: "numeric" })}</bdi></p>
    <h4>المنهجية والمصادر</h4>
    <ul class="smc-list">
      <li><b>Bulk Volume Classification وVPIN:</b> Easley, López de Prado & O'Hara — "Flow Toxicity and Liquidity in a High-Frequency World" (Review of Financial Studies, 2012) و"Discerning Information from Trade Data" (Journal of Financial Economics, 2016). يُقسَّم فوليوم كل شمعة إلى شراء وبيع حسب Φ(ΔP/σ).</li>
      <li><b>انضغاط التقلب:</b> John Bollinger — BandWidth Squeeze (Bollinger on Bollinger Bands, 2001)، وTTM Squeeze لـ John Carter (Mastering the Trade).</li>
      <li><b>NR7 وInside Bar:</b> Toby Crabel — Day Trading with Short Term Price Patterns and Opening Range Breakout (1990).</li>
      <li><b>موسمية التقلب خلال اليوم:</b> Andersen & Bollerslev — "Intraday Periodicity and Volatility Persistence in Financial Markets" (Journal of Empirical Finance, 1997).</li>
      <li><b>الجهد مقابل النتيجة:</b> مبدأ وايكوف — فوليوم مرتفع مع مدى ضيق = امتصاص.</li>
    </ul>
    <p class="g-note">حدود: الفوليوم هو فوليوم عقود COMEX الآجلة GC=F لأن الذهب الفوري لا يملك فوليوم مركزيًا؛ تدفق الأوامر مُقدَّر من الشموع (BVC) وليس من دفتر الأوامر الفعلي. النموذج يتنبأ بحجم الحركة أفضل من اتجاهها. يُعاد بناؤه من البيانات عند كل تحليل، والأداء السابق لا يضمن المستقبل.</p>`;
}

async function boAlerts() {
  if (!boLast) return;
  const L = boLevels(boLast);
  for (const [p, note] of [[L.buy, "كسر صاعد لنطاق الانضغاط"], [L.sell, "كسر هابط لنطاق الانضغاط"]]) {
    document.getElementById("al-price").value = p.toFixed(2);
    document.getElementById("al-note").value = note + " " + tfLabel(boLast.tf);
    await addAlert();
  }
  showTab("risk");
}
