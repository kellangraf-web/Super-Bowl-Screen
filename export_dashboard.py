"""
export_dashboard.py
Writes docs/data.json for the interactive dashboard (docs/index.html).

The JSON is compact: a list of metric definitions, then one array per
team/season/checkpoint holding raw values in metric order. The page computes
ranks in the browser, so any metric can become a filter on the fly.

Run after screen.py:  python export_dashboard.py
"""

import json
from datetime import datetime, timezone
from pathlib import Path
import nflreadpy as nfl
import polars as pl
from screen import FILTERS, WILDCARD, seeds
from mvp_data import latest_week   # same week rule as the MVP tab

ROOT = Path(__file__).parent
DATA = ROOT / "data"
DOCS = ROOT / "docs"

# key -> (label, higher_is_better, display format, group)
#   format: "pct3" = .650   "n1"/"n2"/"n3" = decimals   "int" = whole number
METRICS = {
    "win_pct":                ("Win %",                              True,  "pct3", "Results"),
    "point_diff_pg":          ("Point diff / game",                  True,  "n1",   "Results"),
    "pf_pg":                  ("Points scored / game",               True,  "n1",   "Results"),
    "pa_pg":                  ("Points allowed / game",              False, "n1",   "Results"),
    "prev_pd":                ("Last season's point diff / game",    True,  "n1",   "Pedigree"),
    "po_wins_3yr":            ("Playoff wins, prior 3 seasons",      True,  "int",  "Pedigree"),
    "market_rating":          ("Vegas rating (pts vs avg team)",     True,  "n1",   "Market"),
    "net_epa":                ("Net EPA / play",                     True,  "n3",   "Efficiency"),
    "adj_net_epa":            ("Net EPA / play, opp-adjusted",       True,  "n3",   "Efficiency"),
    "recent_net_epa":         ("Net EPA / play, last 6 games",       True,  "n3",   "Form"),
    "recent_pd":              ("Point diff / game, last 6",          True,  "n1",   "Form"),
    "ypp_diff":               ("Yards / play differential",          True,  "n2",   "Efficiency"),
    "off_epa_play":           ("Offense EPA / play",                 True,  "n3",   "Offense"),
    "adj_off_epa":            ("Offense EPA / play, opp-adjusted",   True,  "n3",   "Offense"),
    "off_pass_epa":           ("Offense EPA / dropback",             True,  "n3",   "Offense"),
    "qb_composite":           ("QB composite (EPA + CPOE z-score)",  True,  "n2",   "Offense"),
    "off_early_success":      ("Offense early-down success",         True,  "pct3", "Offense"),
    "off_3rd_conv":           ("Offense 3rd-down conv %",            True,  "pct3", "Offense"),
    "off_explosive":          ("Offense explosive play rate",        True,  "pct3", "Offense"),
    "oline_pressure_allowed": ("O-line sack+hit rate allowed",       False, "pct3", "Offense"),
    "def_epa_play":           ("Defense EPA / play allowed",         False, "n3",   "Defense"),
    "adj_def_epa":            ("Defense EPA / play, opp-adjusted",   False, "n3",   "Defense"),
    "def_pass_epa":           ("Defense EPA / dropback allowed",     False, "n3",   "Defense"),
    "def_early_success":      ("Defense early-down success allowed", False, "pct3", "Defense"),
    "def_3rd_conv":           ("Defense 3rd-down conv % allowed",    False, "pct3", "Defense"),
    "def_explosive":          ("Defense explosive rate allowed",     False, "pct3", "Defense"),
    "def_pressure_generated": ("Pass rush sack+hit rate",            True,  "pct3", "Defense"),
    "sacks_pg":               ("Sacks / game",                       True,  "n2",   "Defense"),
    "prd":                    ("Passer rating differential",         True,  "n1",   "Passing"),
    "anya_diff":              ("ANY/A differential",                 True,  "n2",   "Passing"),
    "to_margin_pg":           ("Turnover margin / game",             True,  "n2",   "Ball security"),
}


def load() -> pl.DataFrame:
    """Join the three stat files and build the QB composite."""
    df = pl.read_csv(DATA / "team_stats.csv", infer_schema_length=None)
    for f in ["team_extra.csv", "team_research.csv"]:
        df = df.join(pl.read_csv(DATA / f, infer_schema_length=None),
                     on=["season", "team", "checkpoint"], how="left")
    by = ["checkpoint", "season"]
    # z-score within each season, so eras compare fairly
    z = lambda c: (pl.col(c) - pl.col(c).mean().over(by)) / pl.col(c).std().over(by)
    return df.with_columns(
        # QB composite = avg of EPA/dropback z and CPOE z (CPOE starts 2006; EPA only before)
        pl.when(pl.col("off_cpoe").is_null()).then(z("off_pass_epa"))
          .otherwise((z("off_pass_epa") + z("off_cpoe")) / 2).alias("qb_composite"),
    )
    # Missing values stay null; the page ranks them last (e.g. no prior season)


def first_round_lines() -> dict:
    """Closing Vegas spread for every first-round (wild card) game, from each team's side:
    positive = favored by that many points, negative = underdog. Empty until the lines are posted.
    A HOME underdog here has never reached the Super Bowl (0 for 30 since 1999)."""
    fix = {"OAK": "LV", "SD": "LAC", "STL": "LA"}          # old team codes -> current
    wc = (nfl.load_schedules().filter((pl.col("game_type") == "WC") & pl.col("spread_line").is_not_null())
          .with_columns(pl.col("home_team").replace(fix), pl.col("away_team").replace(fix)))
    out = {}
    for r in wc.iter_rows(named=True):
        s = out.setdefault(str(r["season"]), {})
        s[r["home_team"]] = {"line": r["spread_line"], "home": True, "opp": r["away_team"]}     # home view
        s[r["away_team"]] = {"line": -r["spread_line"], "home": False, "opp": r["home_team"]}  # away view
    return out


def main():
    DOCS.mkdir(exist_ok=True)
    df = load().sort(["season", "checkpoint", "team"])
    keys = list(METRICS)
    cp_index = {"wk10": 0, "full": 1}

    # One compact array per row: [season, checkpoint index, team, games, *metric values]
    rows = []
    for r in df.select(["season", "checkpoint", "team", "games"] + keys).iter_rows():
        vals = [None if v is None else round(float(v), 4) for v in r[4:]]
        rows.append([r[0], cp_index[r[1]], r[2], r[3]] + vals)

    champs = pl.read_csv(DATA / "champions.csv").filter(pl.col("season") >= df["season"].min())

    week_season, week, week_done = latest_week()
    out = {
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        "week_season": week_season, "week": week, "week_done": week_done,   # live label
        "checkpoints": ["wk10", "full"],
        "metrics": [{"key": k, "label": v[0], "hib": v[1], "fmt": v[2], "group": v[3]}
                    for k, v in METRICS.items()],
        "champions": {str(s): t for s, t in champs.iter_rows()},
        # The screen's official filters, used as the dashboard's starting point
        "defaults": {cp: [{"key": c, "top": top} for c, _, _, top in fl] for cp, fl in FILTERS.items()},
        "rows": rows,
        "fr_lines": first_round_lines(),   # first-round spreads, for the home-underdog warning
        "wildcard": WILDCARD,   # Path B defaults: wild cards must be top N in these
        # Playoff seed by season/team (teams missing from a season = no playoffs; live = current seed)
        "seeds": {str(s): {t: sd for t, sd in g.select("team", "seed").iter_rows()}
                  for (s,), g in seeds().filter(pl.col("seed").is_not_null()).group_by("season")},
        # Conference of each playoff team, to find first-round matchups (5 v 4, 6 v 3, 7 v 2)
        "confs": {str(s): {t: cf for t, cf in g.select("team", "conf").iter_rows()}
                  for (s,), g in seeds().filter(pl.col("seed").is_not_null()).group_by("season")},
    }
    path = DOCS / "data.json"
    path.write_text(json.dumps(out, separators=(",", ":")))
    print(f"Saved {len(rows)} rows, {len(keys)} metrics -> {path} ({path.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    main()
