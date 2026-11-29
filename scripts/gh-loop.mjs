/* Continuous runner for GitHub Actions: checks every minute for ~5h40m, then the workflow dispatches the next run.
   fast (Levels + news) every minute, slow (SMC/ICT, Elliott, COT, Dashboard) every 15 min, hourly (Breakout) every 60 min. */
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { runEngine, envConfig, tasksFor } from "../lib/engine.mjs";

const E = envConfig((k) => process.env[k]);
if (!E.cfg.token || !E.cfg.chat) { console.log("Set repository secrets TG_BOT_TOKEN and TG_CHAT_ID"); process.exit(0); }
const LOOP_MIN = +(process.env.GS_LOOP_MIN || 340);
const EVERY = { fast: 60e3, slow: 15 * 60e3, hourly: 60 * 60e3 };
const start = Date.now(), end = start + LOOP_MIN * 60e3;
const all = JSON.parse(fs.readFileSync("state.json", "utf8") || "{}");
let lastSave = Date.now();
const save = (push) => {
  fs.writeFileSync("state.json", JSON.stringify(all));
  if (push && process.env.REPO_URL) { try { execFileSync("sh", ["scripts/save-state.sh"], { stdio: "inherit" }); lastSave = Date.now(); } catch (e) { console.log("state push failed", e.message); } }
};
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

while (Date.now() < end) {
  const tick = Date.now();
  for (const mode of ["fast", "slow", "hourly"]) {
    if (tick - (all["last_" + mode] || 0) < EVERY[mode] - 5e3) continue;
    try {
      const r = await runEngine({ mode, cfg: E.cfg, settings: E.settings, state: all[mode] || {}, tasks: tasksFor(mode, E) });
      all[mode] = r.state; all["last_" + mode] = tick;
      const bad = r.report.filter((x) => !x.ok);
      console.log(`${new Date().toISOString().slice(11, 19)} ${mode} ${r.report.length - bad.length}/${r.report.length} ok${bad.length ? " · " + bad.map((x) => `${x.name}: ${x.info}`).join(" | ") : ""}`);
    } catch (e) { console.log(mode, "error", e.message); }
  }
  save(Date.now() - lastSave > 10 * 60e3);
  await sleep(Math.max(1000, 60e3 - (Date.now() - tick)));
}
save(true);
fs.writeFileSync(".loop-done", String(Math.round((Date.now() - start) / 60e3)));
console.log("loop finished after", Math.round((Date.now() - start) / 60e3), "min");
