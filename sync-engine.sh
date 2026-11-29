#!/bin/sh
# Copies the app's analysis engine (the same JS used inside the Android app) into the server bundle.
A="${APP_ASSETS:-$HOME/gold-strategy/app/src/main/assets}"
D="$(dirname "$0")/engine"
for f in settings.js script.js gann.js smc.js ict.js elliott.js astro.js vp.js macro.js backtest.js dash.js risk.js breakout.js levels.js cards.js telegram.js logo.png; do cp "$A/$f" "$D/$f"; done
