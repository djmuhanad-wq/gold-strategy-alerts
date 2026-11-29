/* Local dry run: Telegram API is intercepted and cards are saved to ./out (no real messages). */
import fs from "node:fs";
import { runEngine, envConfig, tasksFor } from "../lib/engine.mjs";
const OUT = "out"; fs.mkdirSync(OUT, { recursive: true });
const realFetch = globalThis.fetch; let n = 0;
globalThis.fetch = async (url, opts = {}) => {
  if (String(url).includes("api.telegram.org")) {
    n++;
    if (opts.body instanceof FormData) { const p = opts.body.get("photo"); fs.writeFileSync(`${OUT}/${process.argv[2]}-${n}.png`, Buffer.from(await p.arrayBuffer())); console.log("PHOTO", n, String(opts.body.get("caption")).split("\n")[0]); }
    else console.log("TEXT", n, JSON.parse(opts.body).text.split("\n")[0]);
    return new Response(JSON.stringify({ ok: true, result: { message_id: n } }), { headers: { "content-type": "application/json" } });
  }
  return realFetch(url, opts);
};
const mode = process.argv[2] || "fast";
const env = { TG_BOT_TOKEN: "LOCAL", TG_CHAT_ID: "1", GS_MIN_SCORE: process.env.GS_MIN_SCORE || "50" };
const E = envConfig((k) => env[k] ?? process.env[k]);
const stateFile = `${OUT}/state-${mode}.json`;
const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : {};
const t0 = Date.now();
const r = await runEngine({ mode, cfg: E.cfg, settings: E.settings, state, tasks: tasksFor(mode, E) });
fs.writeFileSync(stateFile, JSON.stringify(r.state));
console.log(JSON.stringify(r.report, null, 1));
console.log("total ms", Date.now() - t0);
