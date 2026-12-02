#!/usr/bin/env bash
# Keeps MyMK4U's data fresh. GitHub's own schedule doesn't fire reliably on this repo,
# so each run loops for ~55 minutes and the workflow then starts the next run itself.
#   every minute:    live bus positions + delays
#   every 5 minutes: everything (weather, traffic, bikes, ...) + the stale-feed record
set -u
LOOP_MINUTES="${LOOP_MINUTES:-55}"
FAST=60      # seconds between bus updates
FULL_EVERY=5 # a full refresh every 5th round
END=$(( $(date +%s) + LOOP_MINUTES * 60 ))
REPO_URL="https://x-access-token:${GH_TOKEN}@github.com/${GITHUB_REPOSITORY}.git"
PUSH_TO="${DATA_BRANCH:-data}"   # a test run can publish somewhere else

# Work in a clone of the data branch and amend its single commit each round,
# so each push only uploads the files that changed.
rm -rf out
git clone -q --depth 1 --branch data "$REPO_URL" out || { mkdir -p out && git -C out init -q -b data; }
git -C out config user.name "mymk4u-bot"
git -C out config user.email "mymk4u-bot@users.noreply.github.com"

publish() {
  ( cd out && git add -A \
    && { git rev-parse -q --verify HEAD >/dev/null && git commit -q --amend -m "$1" || git commit -q -m "$1"; } \
    && git push -qf origin "HEAD:$PUSH_TO" )
}

# bus timetables: build when tomorrow's are missing (once per run at most)
tomorrow=$(TZ=Europe/London date -d tomorrow +%Y%m%d)
if ! grep -q "\"$tomorrow\"" out/bus/dates.json 2>/dev/null; then
  echo "Building bus timetables (tomorrow $tomorrow missing)"
  python3 scripts/timetable.py out /tmp/south_east.zip || echo "::warning::timetable build failed"
fi

round=0
while :; do
  start=$(date +%s)
  if [ $(( round % FULL_EVERY )) -eq 0 ]; then
    node scripts/refresh.mjs out full || echo "::warning::full refresh failed"
    msg="Data refresh $(date -u +%FT%TZ)"
  else
    node scripts/refresh.mjs out buses || echo "::warning::bus refresh failed"
    msg="Bus refresh $(date -u +%FT%TZ)"
  fi
  publish "$msg" || echo "::warning::publish failed"
  round=$(( round + 1 ))

  next=$(( start + FAST ))
  [ "$next" -ge "$END" ] && break
  wait=$(( next - $(date +%s) ))
  [ "$wait" -gt 0 ] && sleep "$wait"
done
