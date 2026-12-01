#!/usr/bin/env bash
# Keeps MyMK4U's data fresh. GitHub's own 5-minute schedule is unreliable (it can skip
# runs for hours), so each run refreshes every 5 minutes for ~55 minutes and the
# workflow then starts the next run itself.
set -u
LOOP_MINUTES="${LOOP_MINUTES:-55}"
END=$(( $(date +%s) + LOOP_MINUTES * 60 ))
REPO_URL="https://x-access-token:${GH_TOKEN}@github.com/${GITHUB_REPOSITORY}.git"
tt_tried=0

publish() {
  ( cd out && rm -rf .git && git init -q -b data \
    && git config user.name "mymk4u-bot" && git config user.email "mymk4u-bot@users.noreply.github.com" \
    && git add -A && git commit -qm "$1" && git push -qf "$REPO_URL" data )
}

while :; do
  start=$(date +%s)
  # start from the latest published data each time, so a timetable build published in between is kept
  rm -rf out && mkdir -p out
  if git fetch -q --depth 1 origin data 2>/dev/null; then git archive FETCH_HEAD | tar -x -C out; fi

  # build bus timetables when tomorrow's are missing (once per run at most)
  tomorrow=$(TZ=Europe/London date -d tomorrow +%Y%m%d)
  if [ "$tt_tried" = 0 ] && ! grep -q "\"$tomorrow\"" out/bus/dates.json 2>/dev/null; then
    tt_tried=1
    echo "Building bus timetables (tomorrow $tomorrow missing)"
    python3 scripts/timetable.py out /tmp/south_east.zip || echo "::warning::timetable build failed"
  fi

  node scripts/refresh.mjs out || echo "::warning::refresh failed"
  publish "Data refresh $(date -u +%FT%TZ)" || echo "::warning::publish failed"

  next=$(( start + 300 ))
  [ "$next" -ge "$END" ] && break
  wait=$(( next - $(date +%s) ))
  [ "$wait" -gt 0 ] && sleep "$wait"
done
