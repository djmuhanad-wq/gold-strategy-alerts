/* GitHub Actions entry: decides which job sets are due (every run = fast, quarter hours = slow, top of hour = hourly). */
import fs from "node:fs";
import { runEngine, envConfig, tasksFor } from "../lib/engine.mjs";
const E = envConfig((k) => process.env[k]);
if (!E.cfg.token || !E.cfg.chat) { console.log("Set repository secrets TG_BOT_TOKEN and TG_CHAT_ID"); process.exit(0); }
const all = JSON.parse(fs.readFileSync("state.json", "utf8") || "{}");
const now = new Date(), m = now.getUTCMinutes(), forced = process.env.GS_MODE;
const due = forced && forced !== "all" ? [forced] : ["fast", ...(forced === "all" || m < 5 || (m >= 15 && m < 20) || (m >= 30 && m < 35) || (m >= 45 && m < 50) || Date.now() - (all.last_slow || 0) > 16 * 60e3 ? ["slow"] : []), ...(forced === "all" || Date.now() - (all.last_hourly || 0) > 58 * 60e3 ? ["hourly"] : [])];
for (const mode of due) {
  const r = await runEngine({ mode, cfg: E.cfg, settings: E.settings, state: all[mode] || {}, tasks: tasksFor(mode, E) });
  all[mode] = r.state; all["last_" + mode] = Date.now();
  console.log(`== ${mode}`); r.report.forEach((x) => console.log(`${x.ok ? "✔" : "✕"} ${x.name} ${x.ms}ms ${x.info}`));
}
fs.writeFileSync("state.json", JSON.stringify(all));
