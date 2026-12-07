"""
Build docs/mvp.json for the MVP and RB Watch tabs.

For every regular season from 2002 to the current one it records:
  * every qualified QB (14+ pass attempts per team game) with the screen's four ranks:
      - team win %            (rank among 32 teams)
      - total yards           (passing + rushing + receiving, rank among ALL players)
      - total TDs             (passing + rushing + receiving, rank among ALL players)
      - passer rating         (rank among qualified passers)
    plus the team's playoff seed (current seed while a season is in progress)
  * the top 10 rushers with scrimmage yards / TDs and their share of the team's total
    offensive yards (passing net of sacks + rushing), for the RB Watch
  * the AP MVP winner(s)

Stats come from nflverse (via nflreadpy). For completed seasons 2002-2025, passing and
rushing lines for every player in NFL.com's top 25 are replaced by NFL.com's official
numbers (reference/nflcom_*.csv), so the dashboard matches NFL.com exactly.
Team totals use nflverse team stats, with known gaps fixed from NFL.com
(reference/team_total_yards_fixes.csv; e.g. the 2002 Jaguars are missing 8 games).
Runs weekly in .github/workflows/update.yml, right after export_dashboard.py.
"""
import json
from datetime import datetime, timezone

import nflreadpy as nfl      # official Python loader for nflverse data
import polars as pl          # DataFrame library (nflreadpy returns polars frames)

c = pl.col
FIRST = 2002
STANDINGS_URL = "https://raw.githubusercontent.com/nflverse/nfldata/master/data/standings.csv"
OLD_CODES = {"OAK": "LV", "SD": "LAC", "STL": "LA"}   # standings use old codes; player stats use current ones

# AP MVP winners, by nflverse player id (stable even when two players share a name)
MVPS = {
    2002: ["00-0005741"], 2003: ["00-0010346", "00-0011024"], 2004: ["00-0010346"], 2005: ["00-0019647"],
    2006: ["00-0020536"], 2007: ["00-0019596"], 2008: ["00-0010346"], 2009: ["00-0010346"],
    2010: ["00-0019596"], 2011: ["00-0023459"], 2012: ["00-0025394"], 2013: ["00-0010346"],
    2014: ["00-0023459"], 2015: ["00-0027939"], 2016: ["00-0026143"], 2017: ["00-0019596"],
    2018: ["00-0033873"], 2019: ["00-0034796"], 2020: ["00-0023459"], 2021: ["00-0023459"],
    2022: ["00-0033873"], 2023: ["00-0034796"], 2024: ["00-0034857"], 2025: ["00-0026498"],
}


def latest_week(sched: pl.DataFrame | None = None) -> tuple[int, int, bool]:
    """(season, week, complete) for the latest regular-season week with any game played.
    complete = every game that week has a result. The weekly Tuesday run (after Monday Night
    Football) gives e.g. (2026, 13, True) -> "after Week 13"; a mid-week run gives
    (2026, 13, False) -> "during Week 13"."""
    sched = nfl.load_schedules() if sched is None else sched
    season = int(sched.filter(c("result").is_not_null())["season"].max())
    reg = sched.filter((c("season") == season) & (c("game_type") == "REG"))
    played = reg.filter(c("result").is_not_null())
    if not played.height:
        return season, 0, True
    week = int(played["week"].max())
    complete = bool(reg.filter(c("week") == week)["result"].is_not_null().all())
    return season, week, complete


def passer_rating(cmp, att, yds, td, ints):
    """Official NFL passer rating: four parts, each capped between 0 and 2.375."""
    clip = lambda e: pl.min_horizontal(pl.max_horizontal(e, pl.lit(0.0)), pl.lit(2.375))
    att = att.cast(pl.Float64)
    return (clip((cmp / att - 0.3) * 5) + clip((yds / att - 3) * 0.25)
            + clip(td / att * 20) + clip(2.375 - ints / att * 25)) / 6 * 100


def apply_official(ps: pl.DataFrame, path: str, cols: dict) -> pl.DataFrame:
    """Swap in NFL.com's official numbers for players on NFL.com's leaderboards.
    Same-name players are matched to the nflverse row whose stats are closest."""
    ref = pl.read_csv(path).rename({"player": "player_display_name"}).with_row_index("rid")
    cand = ref.join(ps.select("season", "player_display_name", "player_id", *cols.values()),
                    on=["season", "player_display_name"])
    cand = cand.with_columns(err=pl.sum_horizontal([(c(r) - c(o)).abs() for r, o in cols.items()]))
    best = cand.sort("err").group_by("rid").first()                       # one nflverse row per NFL.com row
    best = best.select("season", "player_id", *[c(r).cast(pl.Float64).alias("ref_" + o) for r, o in cols.items()])
    ps = ps.join(best, on=["season", "player_id"], how="left")
    return ps.with_columns([pl.coalesce(c("ref_" + o), c(o).cast(pl.Float64)).alias(o) for o in cols.values()]
                           ).drop([f"ref_{o}" for o in cols.values()])


def main():
    current, week, week_done = latest_week()        # e.g. (2026, 13, True) on the Tuesday after Week 13

    # ---- team records, win % rank and playoff seed (current seed during the season) ----
    st = (pl.read_csv(STANDINGS_URL).filter(c("season").is_between(FIRST, current))
          .with_columns(team=c("team").replace(OLD_CODES), tg=c("wins") + c("losses") + c("ties"))
          .with_columns(wp_rank=c("pct").rank("min", descending=True).over("season").cast(pl.Int32)))

    # ---- team total offensive yards (net passing + rushing), for the RB share-of-offense path ----
    tt = (nfl.load_team_stats(list(range(FIRST, current + 1)), summary_level="reg")
          .select("season", "team", (c("passing_yards") + c("sack_yards_lost") + c("rushing_yards")).alias("team_yds")))
    fix = pl.read_csv("reference/team_total_yards_fixes.csv").select("season", "team", c("total_yds").alias("fix"))
    tt = tt.join(fix, on=["season", "team"], how="left").with_columns(team_yds=pl.coalesce("fix", "team_yds")).drop("fix")

    # ---- player season totals (regular season) ----
    ps = nfl.load_player_stats(list(range(FIRST, current + 1)), summary_level="reg")
    num = ["completions", "attempts", "passing_yards", "passing_tds", "passing_interceptions",
           "rushing_yards", "rushing_tds", "receiving_yards", "receiving_tds"]
    ps = ps.select("season", "player_id", "player_display_name", "position", "recent_team", "games",
                   *[c(x).fill_null(0).cast(pl.Float64) for x in num])
    ps = ps.with_columns(rating=passer_rating(c("completions"), c("attempts"), c("passing_yards"),
                                              c("passing_tds"), c("passing_interceptions")))
    # Official NFL.com numbers for completed seasons
    ps = apply_official(ps, "reference/nflcom_passing.csv",
                        {"pass_yds": "passing_yards", "att": "attempts", "cmp": "completions",
                         "pass_td": "passing_tds", "int": "passing_interceptions", "rating": "rating"})
    ps = apply_official(ps, "reference/nflcom_rushing.csv", {"rush_yds": "rushing_yards", "rush_td": "rushing_tds"})

    ps = (ps.with_columns(tot_yds=c("passing_yards") + c("rushing_yards") + c("receiving_yards"),
                          tot_td=c("passing_tds") + c("rushing_tds") + c("receiving_tds"),
                          scr_yds=c("rushing_yards") + c("receiving_yards"),
                          scr_td=c("rushing_tds") + c("receiving_tds"))
          .join(st.select("season", c("team").alias("recent_team"), "tg", "seed", "wp_rank", "wins", "losses", "ties"),
                on=["season", "recent_team"], how="left")
          .join(tt.select("season", c("team").alias("recent_team"), "team_yds"), on=["season", "recent_team"], how="left")
          .with_columns(yds_rank=c("tot_yds").rank("min", descending=True).over("season").cast(pl.Int32),
                        td_rank=c("tot_td").rank("min", descending=True).over("season").cast(pl.Int32),
                        rush_rank=c("rushing_yards").rank("min", descending=True).over("season").cast(pl.Int32),
                        qual=c("attempts") >= 14 * c("tg")))           # passer-rating qualifier
    # Total TDs (pass + rush + rec) ranked among non-QBs only, for the RB Watch AP path
    nonqb = ps.filter(c("position") != "QB").with_columns(
        nonqb_td_rank=c("tot_td").rank("min", descending=True).over("season").cast(pl.Int32))
    ps = ps.join(nonqb.select("season", "player_id", "nonqb_td_rank"), on=["season", "player_id"], how="left")
    rated = ps.filter("qual").with_columns(rate_rank=c("rating").rank("min", descending=True).over("season").cast(pl.Int32))
    ps = ps.join(rated.select("season", "player_id", "rate_rank"), on=["season", "player_id"], how="left")

    r1 = lambda e: e.round(1)
    qbs = (ps.filter((c("position") == "QB") & c("qual")).sort(["season", "yds_rank"])
           .select("season", "player_id", "player_display_name", "recent_team", "games", "tg", "seed", "wp_rank",
                   "wins", "losses", "ties", "tot_yds", "yds_rank", "tot_td", "td_rank", r1(c("rating")), "rate_rank",
                   "passing_yards", "passing_tds", "passing_interceptions", "rushing_yards", "rushing_tds"))
    rbs = (ps.filter(c("rush_rank") <= 10).sort(["season", "rush_rank"])
           .select("season", "player_id", "player_display_name", "position", "recent_team", "games", "tg",
                   "rushing_yards", "rush_rank", "rushing_tds", "receiving_yards", "receiving_tds", "scr_yds", "scr_td",
                   "seed", "wp_rank", "team_yds", "tot_td", "nonqb_td_rank", (c("scr_yds") / c("team_yds") * 100).round(1).alias("share")))
    to_int = lambda v: int(v) if isinstance(v, float) and v.is_integer() else v   # 4689.0 -> 4689 in the JSON
    names = dict(zip(ps["player_id"], ps["player_display_name"]))

    out = {
        "generated": datetime.now(timezone.utc).strftime("%b %-d, %Y"),
        "current": current, "week": week, "week_done": week_done, "first": FIRST, "last_complete": max(MVPS),
        "mvps": {str(s): [{"id": i, "name": names.get(i, "?")} for i in ids] for s, ids in MVPS.items()},
        "qb_cols": qbs.columns, "qbs": [[to_int(v) for v in r] for r in qbs.rows()],
        "rb_cols": rbs.columns, "rbs": [[to_int(v) for v in r] for r in rbs.rows()],
    }
    with open("docs/mvp.json", "w") as f:
        json.dump(out, f, separators=(",", ":"))
    print(f"docs/mvp.json: {qbs.height} QB rows, {rbs.height} RB rows, {current} through week {week}")


if __name__ == "__main__":
    main()
