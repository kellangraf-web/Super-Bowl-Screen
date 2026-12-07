/* =====================================================================
   MVP screen + RB Watch tabs (and the tab switcher for all three tabs)
   Data: mvp.json (written weekly by mvp_data.py, same run as data.json)
   Ranks are precomputed in Python; this file only applies the cutoffs.
   ===================================================================== */

/* ---------- tabs ---------- */
let TAB = "sb";                                     // "sb" | "mvp" | "rb"
const TITLES = {
  sb:  ["Super Bowl Contender Screen", null],      // Super Bowl subtitle is set by its own render()
  mvp: ["MVP Screen", "QBs who fit the profile of every QB MVP since 2002"],
  rb:  ["RB Watch", "Running backs having an MVP-type season"],
};
function setTab(tab, push = true) {
  TAB = ["sb", "mvp", "rb"].includes(tab) ? tab : "sb";
  d3.selectAll(".tabs button").attr("aria-pressed", function () { return this.dataset.tab === TAB; })
    .attr("aria-selected", function () { return this.dataset.tab === TAB; });
  for (const t of ["sb", "mvp", "rb"]) document.getElementById("tab-" + t).hidden = t !== TAB;
  d3.select("#pageTitle").text(TITLES[TAB][0]);
  document.title = TITLES[TAB][0];
  if (push) history.replaceState(null, "", TAB === "sb" ? location.pathname : "#" + TAB);   // shareable link per tab
  renderActive();
}
function renderActive() {
  if (TAB === "sb") { if (typeof DATA !== "undefined" && DATA) render(); }
  else if (MV) TAB === "mvp" ? renderMvp() : renderRb();
}
d3.selectAll(".tabs button").on("click", function () { setTab(this.dataset.tab); });

/* ---------- shared data ---------- */
let MV = null;                                       // parsed mvp.json
const unpack = (cols, rows) => rows.map(r => Object.fromEntries(cols.map((c, i) => [c, r[i]])));
const comma = d3.format(",");
const isMvp = (season, id) => (MV.mvps[season] || []).some(m => m.id === id);
const mvpNames = s => (MV.mvps[s] || []).map(m => m.name).join(" & ");
const lastName = n => n.split(" ").slice(1).join(" ") || n;
const record = r => r.ties ? `${r.wins}-${r.losses}-${r.ties}` : `${r.wins}-${r.losses}`;

d3.json("mvp.json").then(raw => {
  MV = raw;
  MV.qbs = unpack(raw.qb_cols, raw.qbs);
  MV.rbs = unpack(raw.rb_cols, raw.rbs);
  const live = raw.current > raw.last_complete;      // current season still in progress?
  const seasons = d3.range(raw.current, raw.first - 1, -1);
  const label = s => s > raw.last_complete ? `${s} · live tracker · Wk ${raw.week}`
                                           : `${s} · MVP ${(MV.mvps[s] || []).map(m => lastName(m.name)).join(" & ")}`;
  for (const id of ["mvpSeason", "rbSeason"])
    d3.select("#" + id).selectAll("option").data(seasons).join("option").attr("value", d => d).text(label);
  M.season = R.season = raw.current;
  buildMvpShell(); buildRbShell();
  wireMvp(); wireRb();
  setTab(location.hash.slice(1), false);
}).catch(err => {
  for (const id of ["mvpApp", "rbApp"]) document.getElementById(id).textContent = "Couldn't load mvp.json: " + err;
});

/* =====================================================================
   MVP SCREEN
   A QB is a candidate when he is inside every cutoff. A #1 seed may miss
   ONE category by up to `len` ranks (the #1-seed leniency).
   ===================================================================== */
const MVP_DEFAULTS = { cut: { wp_rank: 5, yds_rank: 10, td_rank: 5, rate_rank: 10 }, len: 5 };
const CATS = [
  { key: "wp_rank",   label: "Team win %",     short: "Win %",  max: 32 },
  { key: "yds_rank",  label: "Total yards",    short: "Yds",    max: 40, tip: "pass + rush + rec, rank among all players" },
  { key: "td_rank",   label: "Total TDs",      short: "TDs",    max: 40, tip: "pass + rush + rec, rank among all players" },
  { key: "rate_rank", label: "Passer rating",  short: "Rating", max: 32, tip: "rank among qualified passers" },
];
const M = { season: null, cut: { ...MVP_DEFAULTS.cut }, len: MVP_DEFAULTS.len, sort: null };

// Screen one QB: { ok, lenient, misses: [keys] }
function evalQB(r) {
  const misses = CATS.map(c => c.key).filter(k => r[k] == null || r[k] > M.cut[k]);
  if (!misses.length) return { ok: true, lenient: false, misses };
  const k = misses[0];
  const lenient = M.len > 0 && r.seed === 1 && misses.length === 1 && r[k] <= M.cut[k] + M.len;
  return { ok: lenient, lenient, misses };
}
const qbRows = s => MV.qbs.filter(r => r.season === s);

// Every completed season: candidate count + how each QB MVP fared
function mvpBacktest() {
  const out = [];
  for (let s = MV.first; s <= MV.last_complete; s++) {
    const rows = qbRows(s), cands = rows.filter(r => evalQB(r).ok);
    const qbMvps = rows.filter(r => isMvp(s, r.player_id));
    out.push({ season: s, n: cands.length, cands, qbMvps,
               rbMvp: !qbMvps.length,                                              // MVP was not a QB
               kept: qbMvps.length > 0 && qbMvps.every(r => evalQB(r).ok),
               cutMvps: qbMvps.filter(r => !evalQB(r).ok) });
  }
  return out;
}
// Worst rank any QB MVP had in a category (sets the "buffer" note)
function worstMvp(key) {
  let w = null;
  for (const r of MV.qbs) if (isMvp(r.season, r.player_id) && r[key] != null && (!w || r[key] > w[key])) w = r;
  return w;
}

function buildMvpShell() {
  const app = document.getElementById("mvpApp"); app.className = "";
  app.innerHTML = `
    <div class="grid">
      <aside class="card" aria-labelledby="mfhead">
        <h2 id="mfhead">Cutoffs</h2>
        <p class="hint">A QB must be inside <b>every</b> cutoff. Drag to tighten or loosen; the backtest updates live.</p>
        <div id="mvpFilters"></div>
      </aside>
      <div class="stack">
        <div class="kpis" id="mvpKpis"></div>
        <section class="card" aria-labelledby="mthead">
          <h2 id="mthead">QBs this season</h2>
          <p class="hint" id="mvpTableHint"></p>
          <div class="tablewrap" id="mvpTable"></div>
        </section>
        <section class="card" aria-labelledby="mbhead">
          <h2 id="mbhead">Backtest: QB candidates each season</h2>
          <p class="hint">Bar height = QBs who passed. Click a bar to open that season.</p>
          <div class="chart" id="mvpChart"></div>
          <div class="legend">
            <span><i class="sw" style="background:var(--pass)"></i>QB MVP passed</span>
            <span><i class="sw" style="background:var(--critical)"></i>✕ QB MVP cut</span>
            <span><i class="sw" style="background:var(--out)"></i>RB won MVP</span>
          </div>
        </section>
        <section class="card" aria-labelledby="myhead">
          <h2 id="myhead">Year by year</h2>
          <p class="hint">✅ = MVP winner · <span class="len-tag" style="margin:0">#1 seed</span> = passed via #1-seed leniency · RB Watch uses that tab's thresholds.</p>
          <div class="tablewrap" id="mvpYears"></div>
        </section>
      </div>
    </div>
    <footer>Data: nflverse via nflreadpy; 2002–${MV.last_complete} passing and rushing use NFL.com's official numbers ·
      Updated <span>${MV.generated}</span> · <a href="https://github.com/kellangraf-web/Super-Bowl-Screen">Source</a></footer>`;
}

function wireMvp() {
  d3.select("#mvpSeason").on("change", function () { M.season = +this.value; renderMvp(); });
  d3.select("#mvpReset").on("click", () => { M.cut = { ...MVP_DEFAULTS.cut }; M.len = MVP_DEFAULTS.len; renderMvp(); });
}

function renderMvp() {
  d3.select("#mvpSeason").property("value", M.season);
  d3.select("#subtitle").text(`${TITLES.mvp[1]} · ${MV.current} data through Week ${MV.week}`);
  drawMvpFilters(); drawMvpLive();
}
function drawMvpLive() { drawMvpKpis(); drawMvpTable(); drawMvpChart(); drawMvpYears(); }

/* ---------- cutoff sliders ---------- */
function drawMvpFilters() {
  const box = d3.select("#mvpFilters"); box.selectAll("*").remove();
  CATS.forEach(c => {
    const w = worstMvp(c.key);
    const div = box.append("div").attr("class", "filter");
    const top = div.append("div").attr("class", "top");
    top.append("span").attr("class", "name").text(c.label);
    top.append("span").attr("class", "val").attr("id", "mv-" + c.key).text(`Top ${M.cut[c.key]}`);
    div.append("input").attr("type", "range").attr("min", 1).attr("max", c.max).attr("value", M.cut[c.key])
      .attr("aria-label", c.label + " cutoff")
      .on("input", function () {
        M.cut[c.key] = +this.value;
        d3.select("#mv-" + c.key).text(`Top ${M.cut[c.key]}`);
        meta(); drawMvpLive();
      });
    const m = div.append("div").attr("class", "meta");
    const meta = () => {
      const buf = M.cut[c.key] - w[c.key];
      m.html(`<span>Worst QB MVP: ${ord(w[c.key])} (${w.season} ${lastName(w.player_display_name)})</span>
              <span class="${buf < 0 ? "warn" : ""}">${buf < 0 ? "✕ cuts an MVP*" : "Buffer " + buf}</span>`);
    };
    meta();
    if (c.tip) div.append("div").attr("class", "meta").append("span").text(c.tip);
  });
  // Leniency slider
  const div = box.append("div").attr("class", "filter");
  const top = div.append("div").attr("class", "top");
  top.append("span").attr("class", "name").text("#1-seed leniency");
  top.append("span").attr("class", "val").attr("id", "mv-len").text(M.len ? `+${M.len} ranks` : "Off");
  div.append("input").attr("type", "range").attr("min", 0).attr("max", 10).attr("value", M.len)
    .attr("aria-label", "Number one seed leniency in ranks")
    .on("input", function () { M.len = +this.value; d3.select("#mv-len").text(M.len ? `+${M.len} ranks` : "Off"); drawMvpLive(); });
  div.append("div").attr("class", "meta").append("span")
    .text("A #1 seed may miss ONE cutoff by up to this many ranks. During the season the current seed is used.");
  box.append("p").attr("class", "hint").style("margin-top", "8px")
    .text("* Buffers ignore leniency. 2003 co-MVP McNair is the only QB MVP the defaults cut.");
}

/* ---------- KPI tiles ---------- */
function drawMvpKpis() {
  const rows = qbRows(M.season), cands = rows.filter(r => evalQB(r).ok);
  const bt = mvpBacktest(), qbSeasons = bt.flatMap(d => d.qbMvps), keptN = qbSeasons.filter(r => evalQB(r).ok).length;
  let third;
  if (M.season > MV.last_complete) {
    third = `<div class="label">Live tracker</div><div class="value">Week ${MV.week}</div>
      <div class="note">Season-to-date ranks · current playoff seeds</div>`;
  } else {
    const winners = rows.filter(r => isMvp(M.season, r.player_id));
    if (!winners.length) {
      third = `<div class="label">${M.season} MVP</div><div class="value" style="font-size:22px">${mvpNames(M.season)}</div>
        <div class="note">Running back · see the RB Watch tab</div>`;
    } else {
      // One line per winner (2003 had co-MVPs)
      const line = r => { const e = evalQB(r);
        return `<span class="status ${e.ok ? "good" : "bad"}">${e.ok ? "✓" : "✕"} ${lastName(r.player_display_name)}</span>`
          + (e.lenient ? " passed via #1-seed leniency" : e.ok ? " passed" : " cut by " + e.misses.map(k => CATS.find(c => c.key === k).short).join(", ")); };
      third = `<div class="label">${M.season} MVP</div><div class="value" style="font-size:22px">${mvpNames(M.season)}</div>
        <div class="note">${winners.map(line).join("<br>")}</div>`;
    }
  }
  d3.select("#mvpKpis").html(`
    <div class="card kpi"><div class="label">QB candidates in ${M.season}</div>
      <div class="value">${cands.length}</div><div class="note">of ${rows.length} qualified QBs</div></div>
    <div class="card kpi"><div class="label">QB MVPs kept, ${MV.first}–${MV.last_complete}</div>
      <div class="value">${keptN} / ${qbSeasons.length}</div>
      <div class="note">avg ${d3.format(".1f")(d3.mean(bt, d => d.n))} candidates/season · 3 RB MVPs excluded</div></div>
    <div class="card kpi">${third}</div>`);
}

/* ---------- this season's QB table ---------- */
function drawMvpTable() {
  const rows = qbRows(M.season).map(r => ({ r, e: evalQB(r) }));
  const live = M.season > MV.last_complete;
  d3.select("#mvpTableHint").text(live
    ? `Live, through Week ${MV.week}: season-to-date ranks; seed = current playoff seed (— = outside the playoff picture). Shaded = inside the cutoff.`
    : "Cells show the rank (value). Shaded = inside the cutoff; amber = passed via #1-seed leniency. Click a column to sort.");
  const sortKey = M.sort;
  rows.sort((a, b) => sortKey ? (a.r[sortKey] ?? 99) - (b.r[sortKey] ?? 99)
    : (b.e.ok - a.e.ok) || (a.e.misses.length - b.e.misses.length) || (a.r.yds_rank - b.r.yds_rank));

  const tbl = d3.select("#mvpTable"); tbl.selectAll("*").remove();
  const t = tbl.append("table"), hr = t.append("thead").append("tr");
  hr.append("th").text("QB").classed("sorted", !sortKey).on("click", () => { M.sort = null; drawMvpTable(); });
  hr.append("th").html(`Seed<span class="tip">${live ? "current" : "final"}</span>`);
  CATS.forEach(c => hr.append("th").classed("sorted", sortKey === c.key)
    .html(`${c.label}<span class="tip">top ${M.cut[c.key]}</span>`)
    .on("click", () => { M.sort = c.key; drawMvpTable(); }));

  const body = t.append("tbody");
  let sep = false;
  rows.forEach(({ r, e }) => {
    if (!sortKey && !e.ok && !sep) { body.append("tr").attr("class", "sep").append("td").attr("colspan", 6).text("Screened out"); sep = true; }
    const tr = body.append("tr").classed("contender", e.ok);
    const td = tr.append("td").attr("class", "team");
    td.append("span").text(r.player_display_name);
    td.append("span").attr("class", "small").text(r.recent_team);
    if (isMvp(r.season, r.player_id)) td.append("span").attr("class", "mvp-tag").text("✅ MVP");
    if (e.lenient) td.append("span").attr("class", "len-tag").text("#1 seed");
    tr.append("td").text(r.seed ? "#" + r.seed : "—");
    const vals = { wp_rank: record(r), yds_rank: comma(r.tot_yds), td_rank: r.tot_td, rate_rank: r.rating?.toFixed(1) };
    CATS.forEach(c => {
      const inside = r[c.key] != null && r[c.key] <= M.cut[c.key];
      const lenCell = e.lenient && e.misses[0] === c.key;
      tr.append("td").attr("class", "cell " + (inside ? "ok" : lenCell ? "len" : "bad"))
        .html(`${inside || lenCell ? "" : "✕ "}${r[c.key] ? ord(r[c.key]) : "—"} <span class="small">${vals[c.key]}</span>`);
    });
  });
}

/* ---------- backtest bar chart ---------- */
function drawMvpChart() {
  const data = mvpBacktest();
  const el = d3.select("#mvpChart"); el.selectAll("*").remove();
  const W = el.node().clientWidth || 700, H = 200, m = { t: 22, r: 8, b: 26, l: 30 };
  const svg = el.append("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img")
    .attr("aria-label", `QB MVP candidates per season, ${MV.first} to ${MV.last_complete}`);
  const x = d3.scaleBand().domain(data.map(d => d.season)).range([m.l, W - m.r]).padding(0.25);
  const y = d3.scaleLinear().domain([0, Math.max(6, d3.max(data, d => d.n))]).nice().range([H - m.b, m.t]);
  svg.append("g").attr("class", "axis gridline").attr("transform", `translate(${m.l},0)`)
    .call(d3.axisLeft(y).ticks(4).tickSize(-(W - m.l - m.r)).tickFormat(d3.format("d")))
    .call(g => g.selectAll("line").attr("stroke", cssVar("--grid")));
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.b})`)
    .call(d3.axisBottom(x).tickSize(0).tickPadding(8)
      .tickValues(data.map(d => d.season).filter(s => W > 600 || s % 4 === 2))
      .tickFormat(s => W > 600 ? "’" + String(s).slice(2) : s));
  const bw = x.bandwidth(), rad = Math.min(4, bw / 2);
  const bar = d => { const x0 = x(d.season), y0 = y(d.n), y1 = y(0); if (!d.n) return "";
    return `M${x0},${y1}V${y0 + rad}Q${x0},${y0} ${x0 + rad},${y0}H${x0 + bw - rad}Q${x0 + bw},${y0} ${x0 + bw},${y0 + rad}V${y1}Z`; };
  const color = d => d.rbMvp ? cssVar("--out") : d.kept ? cssVar("--pass") : cssVar("--critical");
  svg.append("g").selectAll("path").data(data).join("path").attr("d", bar).attr("fill", color)
    .attr("stroke", d => d.season === M.season ? cssVar("--text-primary") : "none").attr("stroke-width", 2);
  // Zero-candidate seasons get a small baseline mark so they stay visible
  svg.append("g").selectAll("rect").data(data.filter(d => !d.n)).join("rect")
    .attr("x", d => x(d.season)).attr("width", bw).attr("y", y(0) - 2).attr("height", 2).attr("fill", color);
  // Labels only on the exceptions: cut QB MVPs
  svg.append("g").selectAll("text").data(data.filter(d => !d.rbMvp && !d.kept)).join("text")
    .attr("class", "dlabel").attr("text-anchor", "middle").attr("x", d => x(d.season) + bw / 2).attr("y", d => y(d.n) - 6)
    .text(d => "✕ " + d.cutMvps.map(r => lastName(r.player_display_name)).join(", "));
  svg.append("g").selectAll("rect.hit").data(data).join("rect").attr("class", "hit")
    .attr("x", d => x(d.season) - x.step() * x.paddingInner() / 2).attr("width", x.step())
    .attr("y", m.t).attr("height", H - m.t - m.b).attr("fill", "transparent").style("cursor", "pointer")
    .on("mousemove", (e, d) => showTip(e, `<div class="t">${d.season} season</div>
        <div class="row">QB candidates <b>${d.n}</b></div>
        <div class="row">MVP <b>${mvpNames(d.season)}</b></div>
        <div class="row">Screen <b class="status ${d.rbMvp ? "" : d.kept ? "good" : "bad"}">${d.rbMvp ? "RB (not screened)" : d.kept ? "✓ kept" : "✕ cut"}</b></div>`))
    .on("mouseleave", hideTip)
    .on("click", (e, d) => { M.season = d.season; hideTip(); renderMvp(); });
}

/* ---------- year-by-year table (candidates + RB Watch) ---------- */
function drawMvpYears() {
  const data = mvpBacktest().reverse();
  const tbl = d3.select("#mvpYears"); tbl.selectAll("*").remove();
  const t = tbl.append("table").attr("class", "years");
  const hr = t.append("thead").append("tr");
  ["Season", "QB candidates", "RB Watch", "Result"].forEach(h => hr.append("th").text(h));
  const body = t.append("tbody");
  // Live season first (no result yet)
  if (MV.current > MV.last_complete) data.unshift({ season: MV.current, live: true, cands: qbRows(MV.current).filter(r => evalQB(r).ok) });
  data.forEach(d => {
    const tr = body.append("tr").style("cursor", "pointer").on("click", () => { M.season = d.season; renderMvp(); scrollTo({ top: 0, behavior: "smooth" }); });
    tr.append("td").html(d.live ? `${d.season}<span class="live">LIVE</span>` : d.season);
    const names = d.cands.map(r => (isMvp(r.season, r.player_id) ? "✅ " : "") + r.player_display_name
      + (evalQB(r).lenient ? ' <span class="len-tag">#1 seed</span>' : ""));
    tr.append("td").attr("class", "names").html(names.length ? names.join(", ") : '<span class="muted">no candidates</span>');
    const watch = rbOnWatch(d.season);
    tr.append("td").html(watch.length ? watch.map(r => (isMvp(r.season, r.player_id) ? "✅ " : "") + r.player_display_name).join(", ") : '<span class="muted">—</span>');
    let res;
    if (d.live) res = '<span class="muted">in progress</span>';
    else if (d.rbMvp) res = rbOnWatch(d.season).some(r => isMvp(d.season, r.player_id))
      ? '<span class="ok-mark">Caught (RB)</span>' : `<span class="bad-mark">Missed: ${mvpNames(d.season)} (RB)</span>`;
    else if (d.kept) res = `<span class="ok-mark">Caught${d.qbMvps.some(r => evalQB(r).lenient) ? " (via leniency)" : ""}</span>`;
    else res = `<span class="bad-mark">Missed: ${d.cutMvps.map(r => r.player_display_name + " (" + evalQB(r).misses.map(k => CATS.find(c => c.key === k).short + " " + ord(r[k])).join(", ") + ")").join("; ")}</span>`
      + (d.qbMvps.length > d.cutMvps.length ? ' <span class="ok-mark">· caught ' + d.qbMvps.filter(r => evalQB(r).ok).map(r => lastName(r.player_display_name)).join(", ") + "</span>" : "");
    tr.append("td").html(res);
  });
}

/* =====================================================================
   RB WATCH
   Flags a back who is top-N in rushing yards AND over both scrimmage
   thresholds. During the season the totals are projected to 17 games.
   ===================================================================== */
const RB_DEFAULTS = { rushTop: 1, td: 25, yds: 1900 };
const R = { season: null, ...RB_DEFAULTS };
const rbRows = s => MV.rbs.filter(r => r.season === s);
const live = s => s > MV.last_complete;
// Season-end projection while a season is in progress (team games played so far)
const pace = (r, v) => live(r.season) && r.tg ? v * 17 / r.tg : v;
function evalRB(r) {
  const checks = { rush: r.rush_rank <= R.rushTop, td: pace(r, r.scr_td) > R.td, yds: pace(r, r.scr_yds) > R.yds };
  return { ok: checks.rush && checks.td && checks.yds, checks };
}
const rbOnWatch = s => rbRows(s).filter(r => evalRB(r).ok);

function buildRbShell() {
  const app = document.getElementById("rbApp"); app.className = "";
  app.innerHTML = `
    <div class="grid">
      <aside class="card" aria-labelledby="rfhead">
        <h2 id="rfhead">Thresholds</h2>
        <p class="hint">A back must meet <b>all three</b>. In the live season, scrimmage totals are projected to a 17-game pace.</p>
        <div id="rbFilters"></div>
      </aside>
      <div class="stack">
        <div class="kpis" id="rbKpis"></div>
        <section class="card" aria-labelledby="rthead">
          <h2 id="rthead">Top 10 rushers</h2>
          <p class="hint" id="rbTableHint"></p>
          <div class="tablewrap" id="rbTable"></div>
        </section>
        <section class="card" aria-labelledby="ryhead">
          <h2 id="ryhead">Year by year: each season's rushing leader</h2>
          <p class="hint">✅ = won MVP. Click a row to open that season.</p>
          <div class="tablewrap" id="rbYears"></div>
        </section>
      </div>
    </div>
    <footer>Data: nflverse via nflreadpy; 2002–${MV.last_complete} rushing uses NFL.com's official numbers ·
      Updated <span>${MV.generated}</span> · <a href="https://github.com/kellangraf-web/Super-Bowl-Screen">Source</a></footer>`;
}
function wireRb() {
  d3.select("#rbSeason").on("change", function () { R.season = +this.value; renderRb(); });
  d3.select("#rbReset").on("click", () => { Object.assign(R, RB_DEFAULTS); renderRb(); });
}
function renderRb() {
  d3.select("#rbSeason").property("value", R.season);
  d3.select("#subtitle").text(`${TITLES.rb[1]} · ${MV.current} data through Week ${MV.week}`);
  drawRbFilters(); drawRbLive();
}
function drawRbLive() { drawRbKpis(); drawRbTable(); drawRbYears(); }

function drawRbFilters() {
  const box = d3.select("#rbFilters"); box.selectAll("*").remove();
  const sliders = [
    { k: "rushTop", name: "Rushing yards rank", min: 1, max: 5, step: 1, show: v => v === 1 ? "1st" : `Top ${v}`, note: "All 3 RB MVPs led the league in rushing." },
    { k: "td", name: "Scrimmage TDs", min: 10, max: 35, step: 1, show: v => `More than ${v}`, note: "Alexander 28 · Tomlinson 31 · Peterson 13" },
    { k: "yds", name: "Scrimmage yards", min: 1500, max: 2500, step: 50, show: v => `More than ${comma(v)}`, note: "Alexander 1,958 · Tomlinson 2,323 · Peterson 2,314" },
  ];
  sliders.forEach(sl => {
    const div = box.append("div").attr("class", "filter");
    const top = div.append("div").attr("class", "top");
    top.append("span").attr("class", "name").text(sl.name);
    top.append("span").attr("class", "val").attr("id", "rb-" + sl.k).text(sl.show(R[sl.k]));
    div.append("input").attr("type", "range").attr("min", sl.min).attr("max", sl.max).attr("step", sl.step).attr("value", R[sl.k])
      .attr("aria-label", sl.name).on("input", function () { R[sl.k] = +this.value; d3.select("#rb-" + sl.k).text(sl.show(R[sl.k])); drawRbLive(); });
    div.append("div").attr("class", "meta").append("span").text(sl.note);
  });
}

function drawRbKpis() {
  const watch = rbOnWatch(R.season);
  let fired = 0, firedWon = 0, caught = 0, rbMvps = 0;
  for (let s = MV.first; s <= MV.last_complete; s++) {
    const w = rbOnWatch(s); fired += w.length; firedWon += w.filter(r => isMvp(s, r.player_id)).length;
    if ((MV.mvps[s] || []).length && !MV.qbs.some(q => q.season === s && isMvp(s, q.player_id))) {
      rbMvps++; if (w.some(r => isMvp(s, r.player_id))) caught++;
    }
  }
  d3.select("#rbKpis").html(`
    <div class="card kpi"><div class="label">${live(R.season) ? "On pace in " : "On watch in "}${R.season}</div>
      <div class="value" style="font-size:${watch.length ? 22 : 28}px">${watch.length ? watch.map(r => r.player_display_name).join(", ") : "None"}</div>
      <div class="note">${live(R.season) ? `17-game pace, through Week ${MV.week}` : "final season totals"}</div></div>
    <div class="card kpi"><div class="label">RB MVPs caught, ${MV.first}–${MV.last_complete}</div>
      <div class="value">${caught} / ${rbMvps}</div><div class="note">2005 Alexander · 2006 Tomlinson · 2012 Peterson</div></div>
    <div class="card kpi"><div class="label">Times the watch fired</div>
      <div class="value">${fired}</div><div class="note">${firedWon} of ${fired} won MVP</div></div>`);
}

function drawRbTable() {
  const rows = rbRows(R.season), lv = live(R.season);
  d3.select("#rbTableHint").text(lv
    ? `Live, through Week ${MV.week}. Scrimmage cells show the 17-game pace (season-to-date total in gray). Shaded = meets the threshold.`
    : "Shaded = meets the threshold.");
  const tbl = d3.select("#rbTable"); tbl.selectAll("*").remove();
  const t = tbl.append("table"), hr = t.append("thead").append("tr");
  ["Player", "Rush yds", "Rush TD", "Rec yds", "Rec TD", lv ? "Scrimmage yds (pace)" : "Scrimmage yds", lv ? "Scrimmage TDs (pace)" : "Scrimmage TDs", "Watch"]
    .forEach(h => hr.append("th").text(h));
  const body = t.append("tbody");
  rows.forEach(r => {
    const e = evalRB(r), tr = body.append("tr").classed("contender", e.ok);
    const td = tr.append("td").attr("class", "team");
    td.append("span").text(r.player_display_name); td.append("span").attr("class", "small").text(`${r.recent_team} · ${r.games} G`);
    if (isMvp(r.season, r.player_id)) td.append("span").attr("class", "mvp-tag").text("✅ MVP");
    tr.append("td").attr("class", "cell " + (e.checks.rush ? "ok" : "bad")).html(`${ord(r.rush_rank)} <span class="small">${comma(r.rushing_yards)}</span>`);
    tr.append("td").text(r.rushing_tds); tr.append("td").text(comma(r.receiving_yards)); tr.append("td").text(r.receiving_tds);
    const cell = (ok, v, tot) => `${ok ? "" : "✕ "}${comma(Math.round(v))}${lv ? ` <span class="small">${comma(tot)}</span>` : ""}`;
    tr.append("td").attr("class", "cell " + (e.checks.yds ? "ok" : "bad")).html(cell(e.checks.yds, pace(r, r.scr_yds), r.scr_yds));
    tr.append("td").attr("class", "cell " + (e.checks.td ? "ok" : "bad")).html(cell(e.checks.td, pace(r, r.scr_td), r.scr_td));
    tr.append("td").html(e.ok ? `<span class="ok-mark">${lv ? "On pace" : "✓ Fired"}</span>` : '<span class="muted">—</span>');
  });
}

function drawRbYears() {
  const tbl = d3.select("#rbYears"); tbl.selectAll("*").remove();
  const t = tbl.append("table"), hr = t.append("thead").append("tr");
  ["Season", "Rushing leader", "Rush yds", "Scrimmage yds", "Scrimmage TDs", "Watch", "MVP"].forEach(h => hr.append("th").text(h));
  const body = t.append("tbody");
  for (let s = MV.current; s >= MV.first; s--) {
    const r = rbRows(s).find(x => x.rush_rank === 1); if (!r) continue;
    const e = evalRB(r), won = isMvp(s, r.player_id);
    const tr = body.append("tr").classed("contender", e.ok).style("cursor", "pointer")
      .on("click", () => { R.season = s; renderRb(); scrollTo({ top: 0, behavior: "smooth" }); });
    tr.append("td").html(live(s) ? `${s}<span class="live">LIVE</span>` : s);
    tr.append("td").attr("class", "team").html((won ? "✅ " : "") + r.player_display_name);
    tr.append("td").text(comma(r.rushing_yards));
    tr.append("td").attr("class", "cell " + (e.checks.yds ? "ok" : "bad")).text(comma(Math.round(pace(r, r.scr_yds))) + (live(s) ? " pace" : ""));
    tr.append("td").attr("class", "cell " + (e.checks.td ? "ok" : "bad")).text(Math.round(pace(r, r.scr_td)) + (live(s) ? " pace" : ""));
    tr.append("td").html(e.ok ? `<span class="ok-mark">${live(s) ? "On pace" : "✓ Fired"}</span>` : '<span class="muted">—</span>');
    tr.append("td").text(live(s) ? "TBD" : mvpNames(s));
  }
}

// Show the right panel right away; each tab's data fills in when it loads
setTab(location.hash.slice(1), false);
addEventListener("hashchange", () => setTab(location.hash.slice(1), false));   // back/forward and #mvp / #rb links
