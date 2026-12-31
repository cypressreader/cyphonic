#!/usr/bin/env bash
# Puts out/onair.json on the branch the app reads, with the last 14 lists beside it (nights/, newest last) so a bad night can be undone,
# and the artists' style words the job has learned (style.json) the songs' years (years.json) and what each song sounds like (sound.json).
#   publish.sh <repository URL> <branch: onair (every listener) or onair-test (nobody)> [list to put back, e.g. 2026-12-22-0307]
set -euo pipefail
URL=$1 TO=$2 BACK=${3:-} SRC=$PWD/out/onair.json W=$(mktemp -d)
cd "$W"; git init -q -b "$TO"
# an unreachable server must not read as "no earlier lists": that would erase them
set +e; git ls-remote --exit-code --heads "$URL" "$TO" >/dev/null; r=$?; set -e
if [ $r = 0 ]; then git fetch -q --depth 1 "$URL" "$TO"; git archive FETCH_HEAD | tar x; elif [ $r != 2 ]; then echo "Could not look at the $TO branch; nothing published."; exit 1; fi
mkdir -p nights
stamp() { TZ=America/Los_Angeles date -d "$(node -p "JSON.parse(require('fs').readFileSync('$1')).at")" +%Y-%m-%d-%H%M; }
# the list that is live now is kept too, also the first time
if [ -s onair.json ]; then N="nights/$(stamp onair.json).json"; [ -e "$N" ] || cp onair.json "$N"; fi
if [ -n "$BACK" ]; then
  [[ "$BACK" =~ ^[0-9-]+$ ]] && [ -s "nights/$BACK.json" ] || { echo "There is no list called $BACK. Kept: $(ls nights | tr '\n' ' ')"; exit 1; }
  cp "nights/$BACK.json" onair.json
else cp "$SRC" onair.json; for f in style years sound; do if [ -s "$(dirname "$SRC")/$f.json" ]; then cp "$(dirname "$SRC")/$f.json" .; fi; done; cp onair.json "nights/$(stamp onair.json).json"; fi
ls nights/*.json | sort | head -n -14 | xargs -r rm --
git config user.name 'Cyren nightly'; git config user.email 'actions@users.noreply.github.com'
git add -A; git commit -q -m "On the air, $(TZ=America/Los_Angeles date '+%b %-d %Y, %-I:%M %p') PT${BACK:+ (put back $BACK)}"
git push -q -f "$URL" "HEAD:refs/heads/$TO"
echo "Published to $TO. Kept: $(ls nights | tr '\n' ' ')"
