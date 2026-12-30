# Fourth & Flex

Fantasy football tools for NFL season-long leagues, with no betting data anywhere: no odds, lines, props or sportsbook links.

The app has four tabs (a bottom tab bar on phones): **Week**, **Players**, **League** and **Tools**.

- **Week** (home page once your league is imported): before kickoff, your matchup and win chance (plus the league-median game if your league has one), a checklist of the moves that matter most with a deadline tied to each player's kickoff (fix your lineup, improve your roster from your league's free agents, prepare for injuries and early kickoffs; each with Review and Why), a heads-up briefing, 4&F's best lineup with kickoff times, the rest of your league's matchups, and your games this week. Once your matchup's first game kicks off it switches to live mode: live scores from your league's site, a win chance from the points already scored plus projections for what's left, a plain answer to what you need ("You win if Ja'Marr Chase scores under 13.0"), and a timeline of the week by kickoff window with the running score after each
- **League**: every matchup in your league this week with projected scores, win chances and live scores, plus the full NFL slate (kickoffs in your time zone, final scores, byes) showing which of your players and your opponent's starters are in each game
- **Report Card**: how 4&F's advice would have done for your team, every completed week. 4&F's lineup is rebuilt from projections made before that week's games (no hindsight), applied to your roster as it stood then, and scored with your league's actual points. Shows points gained or lost against your lineups, calls 4&F won where it disagreed with you, results it would have flipped (including the league-median game), and points left on your bench compared with your best possible lineup
- **Rankings**: this week, rest of season and dynasty, by position or overall, with tiers, matchup grades and floor-to-ceiling ranges. This week's rankings use the same consensus of 4&F, Sleeper and ESPN projections as Start / Sit; rest-of-season and dynasty rankings use 4&F's own projections
- **Start / Sit**: your best lineup from your actual roster, built from the consensus of 4&F, Sleeper and ESPN projections and checked against the lineup you have set in your league (with the exact changes to make, and warnings for starters who are out or on bye). Each starting spot shows your best bench alternative and how close the call is; the closest call opens automatically in the comparison tool. Compare up to four players across several lenses: projections from 4&F, Sleeper and ESPN (averaged into a consensus), recent form, usage-based expected points, matchup, every game against this week's opponent since two seasons ago, home/road splits, and last season. Plus an optimal lineup for your roster
- **Trade Analyzer**: rest-of-season value over a replacement-level starter in your league
- **Waiver Wire**: pickups ranked by value and rising usage; uses your real league rosters after a league import
- **Draft Room**: mock draft against bots and a tiered cheat sheet
- **Dynasty and keeper leagues**: dynasty rankings, values that count future seasons (age curves, draft capital, last season's production), rookie picks in the trade analyzer, a contending/balanced/rebuilding switch, and taxi-squad and IR-slot players kept out of your lineup
- **Sleeper import**: enter your username, pick a league or import all of them (switch between leagues from a menu; each keeps its own roster, scoring and settings); brings in your roster, everyone's rosters, scoring and lineup settings, league type, and every team's rookie picks (including traded ones). Re-syncs automatically each time you open the app
- **ESPN import**: paste your league link; works for leagues set to public, no sign-in needed
- **Yahoo import**: sign in with Yahoo and approve read-only access to your fantasy leagues. The sign-in goes through the small service in `worker/`, which also sends injury alerts

## Use it as an app

Open the site, then:

- **Chrome (Windows, Mac, Chromebook):** the install icon in the address bar, or ⋮ › Cast, save and share › Install page as app
- **Android (Chrome):** ⋮ › Add to Home screen › Install
- **iPhone (Safari):** Share › Add to Home Screen

It opens full screen with its own icon and works offline with the last projections it loaded.

## How it updates

- **Every hour**, a GitHub Action (`.github/workflows/update.yml`) downloads the latest public data and rebuilds the projections. It redeploys only when something changed, so most hourly runs finish without a deploy.
- **Every hour**, the same run also rebuilds 4&F's past weekly projections (`scripts/history.py`, no lookahead) for the Report Card.
- **Every time you open or refresh the app**, it loads the newest projections (`data.json`, never from the browser cache) and re-syncs your league. If the app has been sitting open in the background, it checks again when you come back to it.
- Run an update by hand from the **Actions** tab › *Update projections and deploy* › **Run workflow**.

The week projected is the one after the last week whose games are all final. Before Week 1 finishes, the build stops with a message and the previous site stays up.

## Data

| Source | Used for |
| --- | --- |
| [nflverse](https://github.com/nflverse/nflverse-data) | weekly player stats (this season and the two before), schedule, injury reports, snap counts, depth charts, player status, age and draft capital |
| [DynastyProcess](https://github.com/dynastyprocess/data) | Sleeper ID ↔ NFL ID crosswalk |
| [Sleeper API](https://docs.sleeper.com/) | league import and trending adds, called from your browser (free for non-commercial use) |
| Sleeper projections | weekly projections in Rankings and Start / Sit, loaded in your browser from Sleeper's public projections feed (not part of the documented API, so it can change) |
| ESPN | league import, plus weekly projections in Rankings and Start / Sit, loaded in your browser from ESPN's public fantasy feed (unofficial; can change) |
| Yahoo Fantasy API | league import, read-only, after you sign in |
| [ffopportunity](https://github.com/ffverse/ffopportunity) | expected fantasy points from each player's usage |

The schedule file includes betting columns; `scripts/model.py` drops them before anything else runs.

Licenses: nflverse data is CC BY 4.0, ffopportunity data is CC BY-SA 4.0, the DynastyProcess ID crosswalk is GPL-3.0, and the Sleeper API is free for non-commercial use. The Sleeper and ESPN projection feeds are unofficial. `python scripts/build.py data/data.json site --licensed-only` builds a version without those two feeds. The site's footer links to a full credits page.

## Accuracy

`scripts/backtest.py` re-runs the model for past weeks using only what was known before each week (games, snaps, injury reports and depth charts up to that point) and compares projected with actual PPR points. Results are in `backtest/`.

| 2026, Weeks 2–16 (PPR, 2,763 player-games) | Average miss | Correlation | Close calls right |
| --- | --- | --- | --- |
| First estimate only (the old model) | 5.73 | 0.477 | 58.0% |
| With the usage correction (current) | 5.67 | 0.492 | 59.1% |

Counted: players who played and were projected for 5 or more points by the first estimate. A close call is two players at one position projected within 4 points, the higher at 8 or more. The correction was fitted on 2025 only, so all of 2026 is unseen. It was better in 11 of 15 weeks; quarterbacks, running backs and receivers improved, tight ends were slightly worse (4.93 to 5.01).

These figures aren't comparable with ESPN's or Sleeper's published projections, which need the same players and weeks. An earlier like-for-like test of the old model (Weeks 2–7) had the consensus at 5.30, Sleeper 5.31, ESPN 5.39 and 4&F alone 5.56. 4&F's weight in the consensus was set in that test and hasn't been retuned for the new model.

## Projection method

`scripts/model.py`: per-game volume (attempts, carries, targets) weighted toward recent weeks; efficiency (yards and TDs per opportunity) shrunk toward position averages; adjusted by each defense's fantasy points allowed to the position; discounted for injury status; summed over the remaining schedule with byes. This week's projection then gets a second step, `scripts/adjust.py`: a linear correction per position from recent expected points, scoring form, snap share, matchup and last season. It scales the whole stat line and doesn't touch rest-of-season numbers. `M_ADJUST=0` turns it off. Its coefficients (`scripts/adjust.json`) are fitted on last season only, so past weeks in the Report Card never see this season's results; refit once a year with `SEASON=<last season> scripts/fetch_data.sh && python3 scripts/train_adjust.py data <last season>`. Kickers and defenses project from team scoring and opponent tendencies. Every number is stored as a stat line, so the page rescores it for your league's settings.

Dynasty values (computed in the page, so they follow your scoring): this season's points over a replacement starter, plus the next four seasons. Each future season starts from a healthy per-game level (this season, plus last season at half weight, pulled toward replacement on small samples; rookies with no games start from draft round and position), ages by position (RBs fall off from 27, WRs from 28, TEs from 29, QBs from 33), gets a lift for young high picks, and counts expected points over replacement with uncertainty that widens each year out. Seasons are weighted by team outlook: contending, balanced or rebuilding. In superflex leagues QB replacement sits deeper, since nearly every team rosters a third QB. A rookie pick is worth about what the player taken in that slot becomes; next year's slots are estimated from current standings.

## Run locally

```bash
pip install pandas numpy
scripts/fetch_data.sh
python scripts/model.py data data/data.json
python scripts/build.py data/data.json site
python -m http.server -d site 8000   # open http://localhost:8000
```
