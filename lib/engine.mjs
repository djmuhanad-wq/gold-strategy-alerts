/* Runs the Gold Strategy app engine (same JS files as the Android app) in a Node VM with a minimal DOM shim,
   and sends Telegram cards through the app's own hooks. State (dedupe keys, news cache) persists between runs. */
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, GlobalFonts, Image } from "@napi-rs/canvas";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = [path.join(process.cwd(), "engine"), path.join(here, "..", "engine"), "/var/task/engine"].find((d) => fs.existsSync(path.join(d, "telegram.js")));
const FILES = ["settings.js", "script.js", "gann.js", "smc.js", "ict.js", "elliott.js", "astro.js", "vp.js", "macro.js", "backtest.js", "dash.js", "risk.js", "breakout.js", "levels.js", "cards.js", "telegram.js"];
const PERSIST = /^(gs_tg_sent|gs_tg_dash|gs_tg_log|gs_news)$/;
const UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36";

let fontsDone = false;
function fonts() {
  if (fontsDone) return; fontsDone = true;
  const F = path.join(ROOT, "fonts");
  [["NotoNaskhArabic-Bold.ttf", "Noto Naskh Arabic"], ["NotoNaskhArabic-SemiBold.ttf", "Noto Naskh Arabic"], ["Orbitron-ExtraBold.ttf", "Orbitron"], ["Roboto-Bold.ttf", "Roboto"], ["Roboto-Medium.ttf", "Roboto"], ["DejaVuSans.ttf", "DejaVu Sans"], ["DejaVuSans-Bold.ttf", "DejaVu Sans"], ["DejaVuSans.ttf", "sans-serif"], ["DejaVuSans-Bold.ttf", "sans-serif"]]
    .forEach(([f, n]) => GlobalFonts.registerFromPath(path.join(F, f), n));
}

function makeEl(id, preset) {
  const cv = createCanvas(800, 400);
  const el = {
    id, value: preset ?? "", textContent: "", innerHTML: "", hidden: false, checked: false, disabled: false, style: {}, dataset: {}, options: [], selectedIndex: 0,
    clientWidth: 400, clientHeight: 300, offsetWidth: 400, width: 800, height: 400,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener() {}, removeEventListener() {}, appendChild() {}, remove() {}, setAttribute() {}, focus() {}, scrollIntoView() {},
    querySelector: () => makeEl(), querySelectorAll: () => [], closest: () => null,
    getBoundingClientRect: () => ({ width: 400, height: 300, left: 0, top: 0, right: 400, bottom: 300 }),
    getContext: () => cv.getContext("2d"),
  };
  return el;
}

export async function runEngine({ mode, cfg, settings, state, presets = {}, tasks, log = console.log }) {
  fonts();
  const store = new Map(Object.entries(state || {}));
  const els = new Map();
  const ls = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), clear: () => store.clear() };
  ls.setItem("gs_tg", JSON.stringify(cfg));
  ls.setItem("gs_settings", JSON.stringify(settings || {}));
  const document = {
    getElementById: (id) => { if (!els.has(id)) els.set(id, makeEl(id, presets[id])); return els.get(id); },
    createElement: (tag) => {
      if (tag === "canvas") { const c = createCanvas(300, 150); c.toBlob = (cb) => cb(new Blob([c.toBuffer("image/png")], { type: "image/png" })); return c; }
      return makeEl();
    },
    querySelector: () => makeEl(), querySelectorAll: () => [], addEventListener() {}, body: makeEl("body"), documentElement: makeEl("html"), visibilityState: "visible",
  };
  const sfetch = (url, opts = {}) => {
    const u = String(url);
    if (u.includes("api.telegram.org")) return fetch(url, opts);
    return fetch(url, { ...opts, headers: { "User-Agent": u.includes("yahoo.com") ? "Mozilla/5.0" : UA, ...(opts.headers || {}) } });
  };
  const ctx = {
    console: { log: () => {}, warn: () => {}, error: (...a) => log("[engine]", ...a) },
    document, localStorage: ls, sessionStorage: ls, navigator: { vibrate() {}, userAgent: UA, language: "ar" },
    fetch: sfetch, FormData, Blob, URL, URLSearchParams, AbortController, TextEncoder, TextDecoder, Intl, performance,
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    Notification: undefined, alert() {}, confirm: () => true, location: { href: "https://gold-strategy.netlify.app/" },
  };
  ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of FILES) vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: f });
  const logo = new Image(); logo.src = fs.readFileSync(path.join(ROOT, "logo.png"));
  ctx.__logo = logo;
  vm.runInContext(`cardLoadLogo = async () => __logo; window.__run = (js) => eval(js);`, ctx);
  const run = (js) => ctx.__run(js);

  const report = [];
  for (const [name, fn] of tasks) {
    const t0 = Date.now();
    try { const r = await fn(run, ctx); report.push({ name, ok: true, ms: Date.now() - t0, info: r ?? "" }); }
    catch (e) { report.push({ name, ok: false, ms: Date.now() - t0, info: String(e && e.message || e).slice(0, 200) }); }
  }
  await run("tgQueue");
  const out = {};
  for (const [k, v] of store) if (PERSIST.test(k)) out[k] = v;
  // keep the dedupe map small
  try { const m = JSON.parse(out.gs_tg_sent || "{}"), now = Date.now(); Object.keys(m).forEach((k) => m[k] < now && delete m[k]); out.gs_tg_sent = JSON.stringify(m); } catch {}
  return { state: out, report, log: JSON.parse(out.gs_tg_log || "[]") };
}

/* Config from Netlify environment variables. */
export function envConfig(get) {
  const on = (k, d) => { const v = get(k); return v == null || v === "" ? d : !/^(0|false|no|off)$/i.test(v); };
  const list = (k, d) => (get(k) || d).split(",").map((s) => s.trim()).filter(Boolean);
  return {
    cfg: {
      token: get("TG_BOT_TOKEN") || "", chat: get("TG_CHAT_ID") || "", on: true, cards: on("GS_CARDS", true),
      rec: on("GS_REC", true), events: on("GS_EVENTS", true), alerts: false, breakout: on("GS_BREAKOUT", true), dash: on("GS_DASH", true),
      smc: on("GS_SMC", true), ict: on("GS_ICT", true), ew: on("GS_EW", true), astro: on("GS_ASTRO", false), news: on("GS_NEWS", true),
      minScore: +(get("GS_MIN_SCORE") || 50), quietFrom: +(get("GS_QUIET_FROM") || -1), quietTo: +(get("GS_QUIET_TO") || -1), scan: [], scanOn: false,
    },
    settings: { tz: get("GS_TZ") || "Asia/Hebron" },
    scan: list("GS_SCAN", "XAUUSD:15m,XAUUSD:1h,XAUUSD:4h,XAGUSD:1h,EURUSD:1h,BTCUSD:4h").map((x) => { const [sym, tf] = x.split(":"); return { sym, tf }; }),
    smcTf: list("GS_SMC_TF", "15m,1h,4h"),
    ewTf: list("GS_EW_TF", "4h"),
    boTf: list("GS_BO_TF", "1h"),
  };
}

/* Task sets. fast: every minute (Levels scanner + news). slow: every 15 min (SMC/ICT, Elliott, COT, Dashboard). hourly: Breakout, Astro. */
export function tasksFor(mode, E) {
  if (mode === "fast") return [
    ...E.scan.map(({ sym, tf }) => [`levels ${sym} ${tf}`, async (run) => {
      const m = await run(`lvAnalyze(${JSON.stringify(sym)}, ${JSON.stringify(tf)})`);
      run("tgOnLevels")(m);
      const n = m.base.length;
      run("tgOnEvents")(m, m.ev.filter((e) => e.i === n - 1));
      return m.plan.now ? "rec" : "";
    }]),
    ["news", async (run) => { await run("loadNews(false)").catch(() => null); run("tgOnNews()"); }],
  ];
  if (mode === "slow") return [
    ["no-news", async (run) => run("tgOnNews = () => {}")],
    ...E.smcTf.map((tf) => [`smc ${tf}`, async (run) => {
      const x = await run(`smcFor(${JSON.stringify(tf)})`);
      run("tgOnSMC")(x.r, tf);
      return `${x.r.signal} ${x.r.score}`;
    }]),
    ...E.ewTf.map((tf) => [`elliott ${tf}`, async (run) => {
      const b = await run(`fetchBars(${JSON.stringify(tf)}, 1000)`);
      const r = run("analyzeElliott")(b.bars);
      if (r.best) run("tgOnElliott")(r, tf);
      return r.best ? r.best.proj.state : "none";
    }]),
    ["cot", async (run) => { const r = await run("loadCOT()"); run("(rows) => { cotLast = analyzeCOT(rows); tgOnCOT(cotLast); }")(r.rows); return run("cotLast.last.date"); }],
    ["dashboard", async (run, ctx) => { await run("runDash()"); return `${run("dashLast ? dashLast.sig + ' ' + dashLast.score : ''")} · ${ctx.document.getElementById("dash-status").textContent}`; }],
  ];
  if (mode === "hourly") return [
    ...E.boTf.map((tf) => [`breakout ${tf}`, async (run, ctx) => { ctx.document.getElementById("bo-tf").value = tf; await run("runBreakout()"); return `${run("boLast ? 'bNow ' + boLast.bNow : ''")} · ${ctx.document.getElementById("bo-status").textContent}`; }]),
    ...(E.cfg.astro ? [["astro", async (run) => { await run("runAstro()"); }]] : []),
  ];
  return [];
}
