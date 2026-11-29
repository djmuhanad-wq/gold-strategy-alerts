/* Dashboard: one verdict combining SMC/ICT on 4 timeframes, Elliott (4H), macro correlations, COT and the news filter. */
const DASH_TF = [["5m", 0.5], ["15m", 1], ["1h", 1.5], ["4h", 2], ["1d", 2.5], ["1w", 2]];
let dashLast = null;

async function smcFor(tf) {
  const htf = SMC_HTF[tf];
  const [main, high, day, silver] = await Promise.all([
    fetchBars(tf, 1000), htf ? fetchBars(htf, 300).catch(() => null) : null,
    isHTF(tf) ? null : fetchBars("1d", 20).catch(() => null), fetchBars(tf, 1000, "XAGUSD").catch(() => null),
  ]);
  const r = analyzeSMC(main.bars, high ? high.bars : null, day ? day.bars : main.bars, tf, silver ? silver.bars : null);
  return { tf, r, cached: main.cached, source: main.source, last: main.bars[main.bars.length - 1].t };
}

async function runDash() {
  if (typeof haptic === "function") haptic();
  const st = document.getElementById("dash-status"), btn = document.getElementById("dash-run");
  btn.disabled = true; st.classList.remove("err"); st.textContent = "جارٍ تحليل كل الأطر والبيانات الكلية…";
  try {
    const [tfs, ew, macro, cot] = await Promise.all([
      Promise.all(DASH_TF.map(([tf]) => smcFor(tf).catch(() => null))),
      fetchBars("4h", 1000).then((b) => analyzeElliott(b.bars)).catch(() => null),
      macroLast ? Promise.resolve(macroLast) : loadMacroData().then((m) => (macroLast = m)).catch(() => null),
      cotLast ? Promise.resolve(cotLast) : loadCOT().then((r) => (cotLast = analyzeCOT(r.rows))).catch(() => null),
      loadNews(false).catch(() => null),
    ]);
    if (!tfs.some(Boolean)) throw new Error("no data");
    let tw = 0, ts = 0;
    DASH_TF.forEach(([tf, w], i) => { if (tfs[i]) { tw += w; ts += w * (tfs[i].r.score - 50) / 50; } });
    const tech = tw ? ts / tw : 0;
    const ewPlan = ew && ew.best && ew.best.proj.plan;
    const ewv = ewPlan ? ewPlan.dir : 0;
    const mac = macro ? macro.bias : 0, cv = cot ? cot.bias : 0;
    const parts = [
      { k: `SMC / Wyckoff / ICT (${DASH_TF.length} أطر)`, v: tech, w: 6, d: tfs.filter(Boolean).map((x) => `${tfLabel(x.tf)} ${x.r.score}`).join(" · ") },
      { k: "Elliott Wave 4H", v: ewv, w: 1.5, d: ew && ew.best ? ew.best.proj.state : "لا توجد عدّة صالحة" },
      { k: "الارتباطات (DXY، العوائد، العملات، S&P)", v: mac, w: 1.5, d: macro ? `${(mac * 100).toFixed(0)}%` : "غير متاح" },
      { k: "COT — مراكز الصناديق", v: cv, w: 1, d: cot ? `مؤشر ${cot.mmIdx}% · ${cot.last.date}` : "غير متاح" },
    ];
    const total = parts.reduce((s, p) => s + p.v * p.w, 0) / parts.reduce((s, p) => s + p.w, 0);
    const score = Math.round(50 + total * 50);
    let sig = signalFromScore(score);
    const nr = newsRiskNow();
    dashLast = { tfs, ew, macro, cot, parts, score, sig, nr };
    renderDash(dashLast);
    if (typeof tgOnDash === "function") tgOnDash(dashLast);
    st.textContent = `تم التحديث · ${fmtTime(new Date(), { hour: "2-digit", minute: "2-digit" })}`;
  } catch (e) {
    st.textContent = "تعذّر جلب البيانات — تحقق من الاتصال بالإنترنت"; st.classList.add("err");
  } finally { btn.disabled = false; }
}

function renderDash(d) {
  const bt = JSON.parse(localStorage.getItem(BT_KEY) || "{}");
  const sig = d.nr ? "wait" : d.sig;
  const tfRows = DASH_TF.map(([tf], i) => {
    const x = d.tfs[i];
    if (!x) return `<tr><td>${tfLabel(tf)}</td><td colspan="4">غير متاح</td></tr>`;
    const p = x.r.plan, m = x.r.ict.model, b = bt["smc_" + tf];
    return `<tr><td><b>${tfLabel(tf)}</b>${x.cached ? "<br><small>محفوظ</small>" : ""}</td><td><span class="sig ${x.r.signal}">${SIG_AR[x.r.signal]}</span></td><td>${x.r.score}</td>
      <td>${p ? `${fmt(p.entry)}<br><small>SL ${fmt(p.stop)} · TP ${fmt(p.tp1)}</small>` : "—"}</td>
      <td>${m ? `${m.grade} ${m.dir > 0 ? "↑" : "↓"}` : "—"}${b && b.n ? `<br><small>اختبار: ${b.n} صفقة · ${b.avg.toFixed(2)}R</small>` : ""}</td></tr>`;
  }).join("");
  const partRows = d.parts.map((p) => `<tr><td>${p.k}<br><small>${p.d}</small></td><td class="${p.v > 0.05 ? "up" : p.v < -0.05 ? "down" : ""}">${p.v > 0.05 ? "صاعد" : p.v < -0.05 ? "هابط" : "محايد"} (${(p.v * 100).toFixed(0)}%)</td><td>×${p.w}</td></tr>`).join("");
  const price = d.tfs.find(Boolean).r.price;
  document.getElementById("dash-out").innerHTML = `
    <div class="smc-signal ${sig}"><b>${SIG_AR[sig]}</b><span>${sig.toUpperCase()}</span></div>
    <div class="smc-meter"><div class="smc-meter-fill" style="width:${d.score}%"></div><i style="left:${d.score}%"></i></div>
    <div class="smc-meter-scale"><span>بيع قوي</span><b>${d.score}/100</b><span>شراء قوي</span></div>
    <p class="smc-meta">XAUUSD ${fmt(price)} · عتبات الإشارة: شراء ≥ ${gsSettings().buy} · بيع ≤ ${gsSettings().sell}</p>
    ${d.nr ? `<div class="g-line sell"><b>⚠ انتظار بسبب خبر قوي: ${d.nr.title} — ${d.nr.when}</b><p>الإشارة الأصلية ${SIG_AR[d.sig]} مُعلّقة حتى يمر الخبر (فلتر الأخبار في الإعدادات).</p></div>` : ""}
    <h4>مكوّنات القرار</h4><table class="levels"><tbody>${partRows}</tbody></table>
    <h4>الأطر الزمنية</h4>
    <table class="levels bt-t"><thead><tr><th>الإطار</th><th>الإشارة</th><th>النتيجة</th><th>الخطة</th><th>ICT</th></tr></thead><tbody>${tfRows}</tbody></table>
    <p class="g-note">النتيجة الموحدة متوسط موزون: التحليل الفني ×6، إليوت ×1.5، الارتباطات ×1.5، COT ×1. الأوزان ثابتة ومعلنة وليست مُحسّنة على بيانات تاريخية — استخدم تبويب Backtest لمعرفة الأداء الفعلي لكل إطار. ليست نصيحة مالية.</p>`;
  document.getElementById("dash-out").hidden = false;
}
