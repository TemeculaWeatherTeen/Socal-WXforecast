#!/usr/bin/env bash
# Usage: wait.sh HOUR. Blocks until the forecast has written the snapshot for HOUR; fails if the forecast stopped first.
set -euo pipefail
snap="$RUNNER_TEMP/snapshots/h$1"
while [ ! -d "$snap" ]; do
  if [ -f "$RUNNER_TEMP/forecast.exit" ] && [ ! -d "$snap" ]; then
    tail -n 40 "$RUNNER_TEMP/forecast.log"
    echo "::error::forecast stopped before hour +$1"
    exit 1
  fi
  sleep "${POLL_SECONDS:-5}"
done
tail -n 3 "$RUNNER_TEMP/forecast.log"
echo "snapshot=$snap" >> "$GITHUB_OUTPUT"
