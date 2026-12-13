#!/usr/bin/env bash
# Download the public data fumble is built from into ./data (nflverse + DynastyProcess ID crosswalk).
set -euo pipefail
SEASON="${SEASON:-$( [ "$(date +%-m)" -ge 8 ] && date +%Y || echo $(( $(date +%Y) - 1 )) )}"
NV=https://github.com/nflverse/nflverse-data/releases/download
mkdir -p data
get() { echo "→ $2"; curl -fsSL --retry 3 -o "data/$2" "$1"; }
get "$NV/stats_player/stats_player_week_${SEASON}.csv" week.csv
get "$NV/stats_player/stats_player_week_$((SEASON - 1)).csv" week_prev.csv
get "$NV/stats_player/stats_player_week_$((SEASON - 2)).csv" week_prev2.csv
get "https://github.com/ffverse/ffopportunity/releases/download/latest-data/ep_weekly_${SEASON}.csv" ep_weekly.csv
get "$NV/injuries/injuries_${SEASON}.csv"             injuries.csv
get "$NV/snap_counts/snap_counts_${SEASON}.csv"       snap_counts.csv
get "$NV/depth_charts/depth_charts_${SEASON}.csv"     depth_charts.csv
get "$NV/players/players.csv"                          players.csv
get "https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv" games.csv
get "https://raw.githubusercontent.com/dynastyprocess/data/master/files/db_playerids.csv" db_playerids.csv
# Game-day statuses (Saturday downgrades, inactive lists): ESPN's public injury feed. Optional: if ESPN doesn't
# answer, the build uses nflverse's weekly report alone.
curl -fsSL --retry 2 --max-time 90 -o data/espn_injuries.json "https://site.api.espn.com/apis/site/v2/sports/football/nfl/injuries" \
  && echo "→ espn_injuries.json" || { echo "ESPN injury feed unavailable; using the weekly report only"; rm -f data/espn_injuries.json; }
