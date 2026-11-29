#!/bin/sh
# Pushes state.json to the orphan "state" branch (dedupe keys + news cache).
set -e
D=$(mktemp -d)
cp state.json "$D/state.json"
cd "$D"
git init -q -b state
git config user.name "gold-strategy-bot"
git config user.email "bot@users.noreply.github.com"
git add state.json
git commit -qm "state $(date -u +%FT%TZ)"
git push -qf "$REPO_URL" state:state
rm -rf "$D"
