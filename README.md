# Super Bowl Contender Screen

A static cutoff screen built on statements like "every Super Bowl champion
since 2002 ranked top X in this stat." Each cutoff sits at least 2 spots looser
than the worst past champion, as a buffer. A team must pass **every** filter.
The cutoffs are fixed and don't recalculate. It runs **after Week 10** and
**after the regular season**.

## [▶ Open the interactive dashboard](https://kellangraf-web.github.io/Super-Bowl-Screen/)  
**Latest results → [output/RESULTS.md](output/RESULTS.md)** (auto-updates every Tuesday)

## The filters

**Every contender must be a playoff team** (final seed; current playoff position while the season is live), plus the filters below, via one of two paths:
- **Path A:** a top-4 seed (a bye or at least one home playoff game).
- **Path B:** a wild card (seed 5–7) that is also top 10 in win % and top 14 in opponent-adjusted net EPA/play, with a win % at least as good as its first-round opponent (5 plays at 4, 6 at 3, 7 at 2).
All 4 wild-card champions since 2002 (2005 PIT, 2007 NYG, 2010 GB, 2020 TB) pass Path B.

**Playoff-week warning (flag, not a filter):** a seed 1–4 that is the Vegas underdog at home in the first round (nflverse closing `spread_line`) gets a ⚠ home dog tag. Since 1999, 0 of 30 such teams reached the Super Bowl. It appears once first-round lines are posted.

**After Week 10**

| Filter | Must be | Worst champ | Buffer |
|---|---|---|---|
| Win % | top 12 | #10 (2019 KC) | 2 |
| Net EPA/play | top 16 (top half) | #13 (2011 NYG) | 3 |
| Last season's point diff | top 20 | #16 (2007 NYG) | 4 |
| Yards per play differential | top 20 | #16 (2014 NE) | 4 |
| Net EPA/play, last 6 games | top 18 | #16 (2019 KC) | 2 |

**After the regular season**

| Filter | Must be | Worst champ | Buffer |
|---|---|---|---|
| Win % | top 12 | #10 (2011 NYG) | 2 |
| Vegas rating (point spreads) | top 16 (top half) | #13 (2011 NYG) | 3 |
| Last season's point diff | top 20 | #16 (2007 NYG) | 4 |
| Yards per play differential | top 20 | #17 (2007 NYG) | 3 |
| Net EPA/play, opponent-adjusted | top 18 | #15 (2011 NYG) | 3 |

## Backtest (2002–2025)

All 24 champs pass at both checkpoints: about 8.4 contenders per season
after Week 10 (range 4–12) and 8.9 after the regular season (range 6–11). The buffers trade a slightly bigger list for protection against
a future champ who is a bit weaker than any past one in one area.

## How filters were chosen

Every stat was ranked within each season and checked for the worst rank any
champion had. The core four had the tightest worst-champ ranks and did not overlap
much. A fifth filter was added to each checkpoint: recent form (net EPA over the
last 6 games) after Week 10, and opponent-adjusted net EPA after the regular
season. Each was the best of all remaining stats, but trims less than one team
per season. Further filters add almost nothing.

## Researched markers that didn't make the cut

The well-known indicators all have one or two champion exceptions, which force
the cutoff so loose it barely filters anything:

| Marker | Champ exception | Teams that would pass |
|---|---|---|
| Passer rating differential | 2007 NYG (−10.3) | 74% |
| ANY/A differential | 2007 NYG | 66% |
| Turnover margin ≥ 0 | 2007 NYG, 2015 DEN, 2023 KC | 85% |
| 30+ sacks | 2006 IND | 95% |
| Top-10 scoring offense and defense | only 12 of 24 champs | — |

Yards differential, another commonly cited marker, did make the cut as
yards-per-play differential.

## MVP screen and RB Watch

A second dashboard tab, [MVP](https://kellangraf-web.github.io/Super-Bowl-Screen/#mvp) (QB screen + RB Watch),
built by `mvp_data.py` into `docs/mvp.json`.

**Both screens require a playoff team** (final seed; current playoff position during the season).

**QB screen (all four required):** team win % top 5 · total yards (pass + rush + rec) top 10 among all players ·
total TDs top 5 among all players · passer rating top 10 among qualified passers (14+ attempts per team game).
A **#1 seed** may miss one cutoff by up to 5 ranks. Backtest 2002–2025: 21 of 22 QB MVPs pass (only 2003 co-MVP
Steve McNair is cut), about 2.3 candidates per season.

**RB Watch (either path):**
- *Path A:* 1st in rushing yards, team win % top 5, more than 25 scrimmage TDs, more than 1,900 scrimmage yards.
- *AP path:* 1st in rushing yards, more than 40% of the team's total offensive yards (net passing + rushing),
  more than 1,900 scrimmage yards, total TDs (pass + rush + rec) top 5 among non-QBs.

Live season: scrimmage totals use a 17-game pace. Backtest 2002–2025: fired 3 times (Alexander 2005, Tomlinson 2006,
Peterson 2012), all 3 of them MVPs.

**Data accuracy:** nflverse stats were checked against NFL.com for every season 2002–2025: the top 25 passers and
rushers (1,200 player-seasons) and all 768 team records. Records and all 24 rushing leaders match exactly; nflverse
passing/rushing lines before 2011 differ slightly (a few yards), so `reference/nflcom_*.csv` holds NFL.com's
official numbers and `mvp_data.py` uses them. #1 seeds were checked against the historical record. Team totals
come from nflverse team stats; the 2002 Jaguars are missing 8 games there, so `reference/team_total_yards_fixes.csv`
holds NFL.com's full-season total.

## Files

| File | What it does |
|---|---|
| `features.py` | Play-by-play → EPA, success, 3rd down, pressure, point diff |
| `features_extra.py` | Vegas rating, opponent-adjusted EPA, recent form, playoff pedigree |
| `features_research.py` | Passer rating diff, ANY/A diff, yards/play diff, turnovers, sacks, scoring |
| `build_data.py` | Downloads and caches `data/team_stats.csv` (`--all` for full history) |
| `export_dashboard.py` | Writes `docs/data.json` for the dashboard |
| `docs/index.html` | Interactive dashboard: live filter sliders, backtest, scatter, team table |
| `screen.py` | Sets cutoffs from past champs, runs the screen, writes `output/` |
| `.github/workflows/update.yml` | Re-runs everything every Tuesday and commits results |

## Run it locally

```bash
pip install -r requirements.txt
python build_data.py --all
python features_extra.py
python features_research.py
python screen.py
```

Edit `FILTERS` at the top of `screen.py` to change a stat or its "top X" cutoff.

## Sources for the researched markers

- [SI: Passer Rating Differential](https://www.si.com/more-sports/2011/06/23/most-importantstatpasserratingdifferential)
- [Football Perspective: Super Bowl metrics](https://www.footballperspective.com/super-bowl-metrics/)
- [AJC: Super Bowl champions' statistical indicators](https://ajc.com/sports/football/super-bowl-champions-have-certain-statistical-indicators/cLOjXXg1anpPighqSL5IcP)

## Dashboard

`docs/index.html` is a single-page dashboard built with D3. It reads
`docs/data.json`, which the weekly Action regenerates. You can:

- switch between **After Week 10** and **After regular season**, and pick any season since 2002
- drag each filter's **top X** slider and watch the backtest and the champions-kept count update live
- add any of 31 stats as a new filter, or remove one
- plot any two stats against each other, with cutoff lines and the champion marked
- sort the team table by any filter

**Turn it on:** Settings → Pages → Source: *Deploy from a branch* → `main` / `/docs`.
GitHub Pages on a **private** repo needs GitHub Pro, which is free with the
GitHub Student Developer Pack. Otherwise, make the repo public.

**Preview locally:** `cd docs && python -m http.server`, then open http://localhost:8000.
