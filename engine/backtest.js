/* Walk-forward backtest on real historical candles. At each bar the engine only sees data up to that bar
   (HTF/daily bars are built from completed periods only), then orders are simulated on the following bars. */
const BT_KEY = "gs_bt";
const BT_TF_MS = TF_MS;
const BT_HTF_H = { "1m": 0.25, "5m": 1, "15m": 4, "30m": 4, "1h": 4, "4h": 24, "1d": null, "1w": null, "1mo": null };
const BT_WIN = 300, BT_EXPIRE = 12, BT_HOLD = 150;
let btRunning = false, btLast = null;

async function btData(src, tf) {
  if (src === "spot") {
    const r = await fetchBars(tf, 1000);
    return { bars: r.bars.filter((b) => !b.live), source: "biquote.io XAUUSD (ذهب فوري)" };
  }
  const spec = YAHOO_TF[tf];
  let bars = await fetchYahoo("GC=F", spec.i, spec.r);
  if (spec.agg) bars = aggregateBars(bars, spec.agg);
  if (tf === "1w" || tf === "1mo") bars = bars.filter((b) => !aggregateCal([b], tf === "1w" ? "w" : "m")[0].live);
  return { bars: bars.filter((b) => !b.live).slice(0, -1), source: "Yahoo Finance GC=F (عقود الذهب الآجلة COMEX)" };
}

function completedBefore(series, hours, t) {
  const end = t + 1;
  let k = series.length;
  while (k > 0 && series[k - 1].t.getTime() + hours * 3600e3 > end) k--;
  return series.slice(Math.max(0, k - 300), k);
}

function btSignal(strat, slice, ctx, i) {
  if (strat === "elliott") {
    const r = analyzeElliott(slice);
    const p = r.best && r.best.proj.plan;
    return p ? { ...p, tag: r.best.proj.state } : null;
  }
  const t = slice[slice.length - 1].t.getTime();
  const htf = ctx.htf ? completedBefore(ctx.htf, ctx.htfH, t + ctx.tfMs) : null;
  const days = ctx.days ? completedBefore(ctx.days, 24, t + ctx.tfMs) : slice;
  const r = analyzeSMC(slice, htf, days.length ? days : slice, ctx.tf, null);
  if (strat === "smc") {
    if (!r.plan) return null;
    const b = r.score >= 80 || r.score <= 20 ? "قوي (≥80 / ≤20)" : "عادي";
    return { ...r.plan, tag: b, score: r.score };
  }
  const m = r.ict.model;
  if (!m || m.status !== "pending") return null;
  const key = m.dir + ":" + slice[m.sweepI].t.getTime();
  if (ctx.seen.has(key)) return null;
  ctx.seen.add(key);
  if (Math.abs(m.ce - m.stop) <= 0) return null;
  return { dir: m.dir, entry: m.ce, stop: m.stop, tp1: m.tp1, tag: m.grade, rr: Math.abs(m.tp1 - m.ce) / Math.abs(m.ce - m.stop) };
}

function stats(trades) {
  const n = trades.length;
  if (!n) return { n: 0 };
  const w = trades.filter((t) => t.R > 0);
  const gp = w.reduce((s, t) => s + t.R, 0), gl = -trades.filter((t) => t.R <= 0).reduce((s, t) => s + t.R, 0);
  let eq = 0, peak = 0, dd = 0;
  trades.forEach((t) => { eq += t.R; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); });
  return { n, win: w.length / n * 100, avg: (gp - gl) / n, pf: gl ? gp / gl : Infinity, total: gp - gl, dd };
}

async function runBacktest() {
  if (btRunning) return;
  if (typeof haptic === "function") haptic();
  const strat = document.getElementById("bt-strat").value, tf = document.getElementById("bt-tf").value;
  const src = document.getElementById("bt-src").value, maxSteps = +document.getElementById("bt-steps").value;
  const st = document.getElementById("bt-status"), btn = document.getElementById("bt-run");
  btRunning = true; btn.disabled = true; st.classList.remove("err");
  st.textContent = "جارٍ جلب الشموع التاريخية…";
  try {
    const { bars, source } = await btData(src, tf);
    const n = bars.length;
    if (n < BT_WIN + 50) throw new Error(`عدد الشموع المتاحة ${n} غير كافٍ (يلزم ${BT_WIN + 50} على الأقل)`);
    const set = gsSettings();
    const ctx = { tf, tfMs: BT_TF_MS[tf], htfH: BT_HTF_H[tf], seen: new Set() };
    if (strat !== "elliott") {
      ctx.htf = ctx.htfH ? aggregateBars(bars, ctx.htfH) : null;
      ctx.days = isHTF(tf) ? null : aggregateBars(bars, 24);
    }
    const start = Math.max(BT_WIN, n - maxSteps);
    const trades = [];
    let pos = null, analyzed = 0, t0 = performance.now();
    for (let i = start; i < n; i++) {
      const b = bars[i];
      if (pos && pos.state === "pending") {
        if (i > pos.expire) pos = null;
        else if (pos.dir > 0 ? b.l <= pos.entry : b.h >= pos.entry) { pos.state = "open"; pos.fill = i; }
        else if (pos.dir > 0 ? b.h >= pos.tp1 : b.l <= pos.tp1) pos = null;
      }
      if (pos && pos.state === "open") {
        const hitS = pos.dir > 0 ? b.l <= pos.stop : b.h >= pos.stop;
        const hitT = pos.dir > 0 ? b.h >= pos.tp1 : b.l <= pos.tp1;
        let exit = null, why = "";
        if (hitS) { exit = pos.stop; why = "SL"; } else if (hitT) { exit = pos.tp1; why = "TP1"; } else if (i - pos.fill >= BT_HOLD) { exit = b.c; why = "وقت"; }
        if (exit !== null) {
          const risk = Math.abs(pos.entry - pos.stop);
          trades.push({ ...pos, exit, why, exitT: b.t, R: (pos.dir * (exit - pos.entry) - set.spread) / risk });
          pos = null;
        }
        continue;
      }
      if (pos) continue;
      const s = btSignal(strat, bars.slice(i - BT_WIN + 1, i + 1), ctx, i);
      analyzed++;
      if (s && Number.isFinite(s.entry) && Number.isFinite(s.stop) && Number.isFinite(s.tp1) && s.dir * (s.tp1 - s.entry) > 0 && s.dir * (s.entry - s.stop) > 0) {
        pos = { ...s, state: "pending", expire: i + BT_EXPIRE, sigT: b.t };
      }
      if (analyzed % 15 === 0) {
        st.textContent = `جارٍ الاختبار… ${Math.round((i - start) / (n - start) * 100)}% · ${trades.length} صفقة`;
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    const res = { strat, tf, src, source, trades, all: stats(trades), from: bars[start].t, to: bars[n - 1].t, steps: n - start, total: n, secs: (performance.now() - t0) / 1000, spread: set.spread, at: Date.now() };
    const groups = {};
    trades.forEach((t) => { (groups[t.tag] = groups[t.tag] || []).push(t); });
    res.groups = Object.entries(groups).map(([k, v]) => ({ k, ...stats(v) }));
    res.long = stats(trades.filter((t) => t.dir > 0)); res.short = stats(trades.filter((t) => t.dir < 0));
    btLast = res;
    const store = JSON.parse(localStorage.getItem(BT_KEY) || "{}");
    store[`${strat}_${tf}`] = { ...res.all, from: res.from, to: res.to, source, at: res.at };
    localStorage.setItem(BT_KEY, JSON.stringify(store));
    renderBacktest(res);
    st.textContent = `اكتمل · ${res.steps} شمعة · ${trades.length} صفقة · ${res.secs.toFixed(0)} ث`;
  } catch (e) {
    st.textContent = "تعذّر الاختبار: " + (e.message || "خطأ في جلب البيانات");
    st.classList.add("err");
  } finally { btRunning = false; btn.disabled = false; }
}

const BT_NAME = { smc: "توصية SMC/Wyckoff/ICT المجمّعة", ict: "نموذج ICT الحديث (كل الدرجات)", elliott: "خطة Elliott Wave" };
const pfTxt = (x) => (x === Infinity ? "∞" : x.toFixed(2));

function statRow(label, s) {
  if (!s.n) return `<tr><td>${label}</td><td colspan="5">لا صفقات</td></tr>`;
  return `<tr><td>${label}</td><td>${s.n}</td><td class="${s.win >= 50 ? "up" : "down"}">${s.win.toFixed(1)}%</td><td class="${s.avg > 0 ? "up" : "down"}">${s.avg.toFixed(2)}R</td><td>${pfTxt(s.pf)}</td><td class="${s.total > 0 ? "up" : "down"}">${s.total.toFixed(1)}R</td></tr>`;
}

function renderBacktest(r) {
  const a = r.all;
  const verdict = !a.n ? ["gold", "لم تظهر أي صفقة في هذه الفترة"]
    : a.n < 30 ? ["gold", `العينة صغيرة (${a.n} صفقة) — النتيجة غير موثوقة إحصائيًا، يلزم 30 صفقة على الأقل`]
    : a.avg > 0.1 && a.pf > 1.2 ? ["buy", "أداء إيجابي على هذه الفترة (متوسط عائد موجب)"]
    : a.avg > 0 ? ["gold", "أداء قريب من التعادل — لا أفضلية واضحة"] : ["sell", "أداء سلبي على هذه الفترة — الإشارات لم تحقق ربحًا"];
  const head = `<thead><tr><th></th><th>صفقات</th><th>نجاح</th><th>متوسط</th><th>PF</th><th>المجموع</th></tr></thead>`;
  document.getElementById("bt-out").innerHTML = `
    <div class="g-line ${verdict[0]}"><b>${verdict[1]}</b>
    <p>${BT_NAME[r.strat]} · ${tfLabel(r.tf)} · ${r.source}<br>من ${fmtTime(r.from, { day: "2-digit", month: "short", year: "numeric" })} إلى ${fmtTime(r.to, { day: "2-digit", month: "short", year: "numeric" })} · ${r.steps} شمعة مختبرة</p></div>
    <table class="levels bt-t">${head}<tbody>${statRow("الكل", a)}${statRow("شراء", r.long)}${statRow("بيع", r.short)}
      ${r.groups.sort((x, y) => (x.k < y.k ? -1 : 1)).map((g) => statRow(r.strat === "ict" ? "درجة " + g.k : r.strat === "smc" ? "إشارة " + g.k : g.k, g)).join("")}</tbody></table>
    ${a.n ? `<p class="smc-meta">أقصى تراجع: <b class="down">${a.dd.toFixed(1)}R</b> · التكلفة المحتسبة (سبريد): ${r.spread}$ لكل صفقة</p>` : ""}
    <canvas id="bt-chart" class="cot-chart"></canvas>
    <h4>آخر الصفقات</h4>
    <table class="levels bt-t"><thead><tr><th>الوقت</th><th>الاتجاه</th><th>الدخول</th><th>الخروج</th><th>R</th></tr></thead><tbody>
      ${r.trades.slice(-15).reverse().map((t) => `<tr><td><bdi dir="ltr">${fmtTime(t.sigT, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</bdi></td><td class="${t.dir > 0 ? "up" : "down"}">${t.dir > 0 ? "شراء" : "بيع"}</td><td>${fmt(t.entry)}</td><td>${fmt(t.exit)} <small>${t.why}</small></td><td class="${t.R > 0 ? "up" : "down"}">${t.R.toFixed(2)}</td></tr>`).join("")}</tbody></table>
    <p class="g-note">القواعد: أمر معلّق عند سعر الدخول صالح ${BT_EXPIRE} شمعة، الخروج عند الوقف أو الهدف الأول TP1 أو بعد ${BT_HOLD} شمعة. إذا لمست الشمعة الوقف والهدف معًا تُحتسب خسارة (افتراض متحفظ). R = الربح ÷ المخاطرة. ${r.strat !== "elliott" ? "دايفرجنس SMT مع الفضة غير مستخدم في الاختبار. " : ""}${r.src === "yahoo" ? "البيانات لعقود COMEX الآجلة لأن مصدر الذهب الفوري لا يوفر تاريخًا طويلًا؛ الأسعار تختلف قليلًا عن XAUUSD. " : ""}الأداء السابق لا يضمن النتائج المستقبلية.</p>`;
  drawEquity(r.trades);
}

function drawEquity(trades) {
  const cv = document.getElementById("bt-chart");
  if (!cv || !trades.length) return;
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = 150;
  cv.width = W * dpr; cv.height = H * dpr;
  const g = cv.getContext("2d"); g.scale(dpr, dpr);
  const eq = [0]; trades.forEach((t) => eq.push(eq[eq.length - 1] + t.R));
  const mx = Math.max(...eq), mn = Math.min(...eq), y = (v) => 8 + (mx - v) / (mx - mn || 1) * (H - 20);
  g.strokeStyle = "rgba(247,215,116,0.3)"; g.beginPath(); g.moveTo(0, y(0)); g.lineTo(W, y(0)); g.stroke();
  g.strokeStyle = eq[eq.length - 1] >= 0 ? "#34d399" : "#f87171"; g.lineWidth = 2; g.beginPath();
  eq.forEach((v, i) => { const x = i / (eq.length - 1) * W; i ? g.lineTo(x, y(v)) : g.moveTo(x, y(v)); }); g.stroke();
  g.fillStyle = "rgba(247,215,116,0.75)"; g.font = "10px Roboto, sans-serif"; g.fillText(`منحنى الرصيد (R) · ${eq[eq.length - 1].toFixed(1)}R`, 4, 12);
}

document.addEventListener("DOMContentLoaded", () => window.addEventListener("resize", () => btLast && drawEquity(btLast.trades)));
