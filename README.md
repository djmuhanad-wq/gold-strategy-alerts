# Gold Strategy Alerts (GitHub Actions)

Runs the Gold Strategy app engine (the same JavaScript as the Android app, in `engine/`) on a schedule and sends
image cards + formatted text to Telegram, 24/7, without the phone.

## Schedule
Each workflow run is a continuous loop (~5h40m, checks every minute) that dispatches the next run before it ends;
the `*/30` cron only restarts the chain if it ever stops. Requires a public repo (unlimited Actions minutes).

| Job | When | What |
|---|---|---|
| fast | every minute | Levels scanner (`GS_SCAN`): instant recommendations + break/retest/sweep events; strong USD news |
| slow | every 15 min | SMC/Wyckoff + modern ICT (`GS_SMC_TF`), Elliott (`GS_EW_TF`), new COT report, Dashboard decision change |
| hourly | every hour | Breakout probability (`GS_BO_TF`), Astro windows if `GS_ASTRO=true` |

Duplicates are suppressed with keys stored on the `state` branch.

## Setup
1. Repository **Settings → Secrets and variables → Actions → Secrets**: `TG_BOT_TOKEN`, `TG_CHAT_ID`.
2. Optional **Variables**:
   - `GS_SCAN` default `XAUUSD:15m,XAUUSD:1h,XAUUSD:4h,XAGUSD:1h,EURUSD:1h,BTCUSD:4h`
   - `GS_SMC_TF` default `15m,1h,4h` · `GS_EW_TF` default `4h` · `GS_BO_TF` default `1h`
   - `GS_MIN_SCORE` default `50` · `GS_TZ` default `Asia/Hebron`
   - `GS_REC`, `GS_EVENTS`, `GS_SMC`, `GS_ICT`, `GS_EW`, `GS_BREAKOUT`, `GS_DASH`, `GS_NEWS`, `GS_ASTRO`, `GS_CARDS` (`true`/`false`)
3. **Actions → Gold Strategy scan → Run workflow** (`loop`) to start the continuous scanner, or `once` for a single pass.

## Updating the engine
Copy the app's `app/src/main/assets` JS files with `APP_ASSETS=/path/to/assets ./sync-engine.sh`.

## Local dry run (no Telegram messages; cards saved to `out/`)
```
npm ci
node scripts/local-run.mjs fast   # or slow / hourly
```

Market data: biquote.io (spot), Yahoo Finance (futures fallback/history), ForexFactory calendar, CFTC COT, FRED.
Signals are technical estimates, not financial advice.
