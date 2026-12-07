/* =====================================================================
   MVP tab (QB screen + RB Watch) and the tab switcher for both tabs
   Data: mvp.json (written weekly by mvp_data.py, same run as data.json)
   Ranks are precomputed in Python; this file only applies the cutoffs.
   ===================================================================== */

/* ---------- tabs ---------- */
let TAB = "sb";                                     // "sb" | "mvp"
const TITLES = {
  sb:  ["Super Bowl Contender Screen", null],      // Super Bowl subtitle is set by its own render()
  mvp: ["MVP Screen", "QBs and RBs who fit the profile of past MVPs"],
};
function setTab(tab, push = true) {
  const toRb = tab === "rb";                        // old #rb links open the MVP tab at the RB Watch section
  TAB = tab === "mvp" || toRb ? "mvp" : "sb";
  d3.selectAll(".tabs button").attr("aria-pressed", function () { return this.dataset.tab === TAB; })
    .attr("aria-selected", function () { return this.dataset.tab === TAB; });
  for (const t of ["sb", "mvp"]) document.getElementById("tab-" + t).hidden = t !== TAB;
  d3.select("#pageTitle").text(TITLES[TAB][0]);
  document.title = TITLES[TAB][0];
  if (push) history.replaceState(null, "", TAB === "sb" ? location.pathname : "#" + TAB);   // shareable link per tab
  renderActive();
  if (toRb && MV) document.getElementById("rbSection").scrollIntoView();
}
function renderActive() {
  if (TAB === "sb") { if (typeof DATA !== "undefined" && DATA) render(); }
  else if (MV) renderMvp();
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
  d3.select("#mvpSeason").selectAll("option").data(seasons).join("option").attr("value", d => d).text(label);
  M.season = raw.current;
  buildMvpShell();
  wireMvp();
  setTab(location.hash.slice(1), false);
}).catch(err => {
  document.getElementById("mvpApp").textContent = "Couldn't load mvp.json: " + err;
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
const M = { season: null, cut: { ...MVP_DEFAULTS.cut }, len: MVP_DEFAULTS.len, playoff: true, sort: null };
// Playoff team = has a playoff seed (final seed for past seasons, current seed while live). Never relaxed by leniency.
const inPlayoffs = r => !M.playoff || r.seed != null;

// Screen one QB: { ok, lenient, misses: [keys] }
function evalQB(r) {
  const misses = CATS.map(c => c.key).filter(k => r[k] == null || r[k] > M.cut[k]);
  if (!inPlayoffs(r)) return { ok: false, lenient: false, misses: ["playoff", ...misses] };   // hard requirement
  if (!misses.length) return { ok: true, lenient: false, misses };
  const k = misses[0];
  const lenient = M.len > 0 && r.seed === 1 && misses.length === 1 && r[k] <= M.cut[k] + M.len;
  return { ok: lenient, lenient, misses };
}
const qbRows = s => MV.qbs.filter(r => r.season === s);
// Short label for a missed category (used in KPI and year-by-year notes)
const missLabel = (r, k) => k === "playoff" ? "no playoffs" : CATS.find(c => c.key === k).short + " " + ord(r[k]);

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
        <label class="inline" style="color:var(--text-primary);font-weight:600;margin-bottom:12px">
          <input type="checkbox" id="playoffReq" checked> Must be a playoff team (QBs and RBs)</label>
        <h2 id="mfhead">QB cutoffs</h2>
        <p class="hint">A QB must be inside <b>every</b> cutoff. Drag to tighten or loosen; the backtest updates live.</p>
        <div id="mvpFilters"></div>
        <h2 style="margin-top:16px">RB Watch</h2>
        <p class="hint">A back is on the watch if he passes <b>Path A or the AP path</b> (all of that path's thresholds).
          In the live season, scrimmage totals are projected to a 17-game pace.</p>
        <div id="rbFilters"></div>
      </aside>
      <div class="stack">
        <div class="kpis" id="mvpKpis"></div>
        <section class="card" aria-labelledby="myhead">
          <h2 id="myhead">Year by year: every candidate</h2>
          <p class="hint">✅ = MVP winner · <span class="len-tag" style="margin:0">#1 seed</span> = passed via #1-seed leniency. Click a row to open that season.</p>
          <div class="tablewrap" id="mvpYears"></div>
        </section>
        <section class="card" id="rbSection" aria-labelledby="rthead">
          <h2 id="rthead">RB Watch: top 10 rushers</h2>
          <p class="hint" id="rbTableHint"></p>
          <div class="kpis" id="rbKpis" style="margin-bottom:12px"></div>
          <div class="tablewrap" id="rbTable"></div>
        </section>
        <section class="card" aria-labelledby="ryhead">
          <h2 id="ryhead">RB Watch, year by year: each season's rushing leader</h2>
          <p class="hint">✅ = won MVP. Shaded = meets the threshold. Click a row to open that season.</p>
          <div class="tablewrap" id="rbYears"></div>
        </section>
        <section class="card" aria-labelledby="mthead">
          <h2 id="mthead">QB screen: every qualified QB</h2>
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
      </div>
    </div>
    <footer>Data: nflverse via nflreadpy; 2002–${MV.last_complete} passing and rushing use NFL.com's official numbers ·
      Updated <span>${MV.generated}</span> · <a href="https://github.com/kellangraf-web/Super-Bowl-Screen">Source</a></footer>`;
}

function wireMvp() {
  d3.select("#mvpSeason").on("change", function () { M.season = +this.value; renderMvp(); });
  d3.select("#playoffReq").on("change", function () { M.playoff = this.checked; drawMvpLive(); drawRbLive(); });
  d3.select("#mvpReset").on("click", () => {
    M.playoff = true; d3.select("#playoffReq").property("checked", true);
    M.cut = { ...MVP_DEFAULTS.cut }; M.len = MVP_DEFAULTS.len; Object.assign(R, structuredClone(RB_DEFAULTS)); renderMvp();
  });
}

function renderMvp() {
  d3.select("#mvpSeason").property("value", M.season);
  d3.select("#subtitle").text(`${TITLES.mvp[1]} · ${MV.current} data through Week ${MV.week}`);
  drawMvpFilters(); drawRbFilters(); drawMvpLive(); drawRbLive();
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
  // RB MVP seasons (no QB MVP that year) and how many the RB Watch caught
  const rbYears = bt.filter(d => d.rbMvp), rbTotal = rbYears.length;
  const rbCaught = rbYears.filter(d => rbOnWatch(d.season).some(r => isMvp(d.season, r.player_id))).length;
  let third;
  if (M.season > MV.last_complete) {
    third = `<div class="label">Live tracker</div><div class="value">Week ${MV.week}</div>
      <div class="note">Season-to-date ranks · current playoff seeds</div>`;
  } else {
    const winners = rows.filter(r => isMvp(M.season, r.player_id));
    if (!winners.length) {
      third = `<div class="label">${M.season} MVP</div><div class="value" style="font-size:22px">${mvpNames(M.season)}</div>
        <div class="note">Running back · see RB Watch below</div>`;
    } else {
      // One line per winner (2003 had co-MVPs)
      const line = r => { const e = evalQB(r);
        return `<span class="status ${e.ok ? "good" : "bad"}">${e.ok ? "✓" : "✕"} ${lastName(r.player_display_name)}</span>`
          + (e.lenient ? " passed via #1-seed leniency" : e.ok ? " passed" : " cut by " + e.misses.map(k => missLabel(r, k)).join(", ")); };
      third = `<div class="label">${M.season} MVP</div><div class="value" style="font-size:22px">${mvpNames(M.season)}</div>
        <div class="note">${winners.map(line).join("<br>")}</div>`;
    }
  }
  d3.select("#mvpKpis").html(`
    <div class="card kpi"><div class="label">MVP candidates in ${M.season}</div>
      <div class="value">${cands.length + rbOnWatch(M.season).length}</div>
      <div class="note">(${cands.length} QB${cands.length === 1 ? "" : "s"}, ${rbOnWatch(M.season).length} RB${rbOnWatch(M.season).length === 1 ? "" : "s"})</div></div>
    <div class="card kpi"><div class="label">MVPs caught, ${MV.first}–${MV.last_complete}</div>
      <div class="value">${keptN + rbCaught} / ${qbSeasons.length + rbTotal}</div>
      <div class="note">(${keptN}/${qbSeasons.length} QBs, ${rbCaught}/${rbTotal} RBs)</div></div>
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
  hr.append("th").html(`Seed<span class="tip">${M.playoff ? "must make playoffs" : live ? "current" : "final"}</span>`);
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
    tr.append("td").attr("class", M.playoff ? "cell " + (r.seed != null ? "ok" : "bad") : null)
      .text(r.seed ? "#" + r.seed : M.playoff ? "✕ out" : "—");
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
    else res = `<span class="bad-mark">Missed: ${d.cutMvps.map(r => r.player_display_name + " (" + evalQB(r).misses.map(k => missLabel(r, k)).join(", ") + ")").join("; ")}</span>`
      + (d.qbMvps.length > d.cutMvps.length ? ' <span class="ok-mark">· caught ' + d.qbMvps.filter(r => evalQB(r).ok).map(r => lastName(r.player_display_name)).join(", ") + "</span>" : "");
    tr.append("td").html(res);
  });
}

/* =====================================================================
   RB WATCH
   A back is on the watch when his team makes the playoffs (shared rule)
   AND he passes either path:
     Path A   : top-N rushing yards, team win % top N, scrimmage TDs > X,
                scrimmage yards > Y            (Alexander 2005, Tomlinson 2006)
     AP path  : top-N rushing yards, > X% of team offensive yards,
                scrimmage yards > Y, total TDs top N among non-QBs   (Peterson 2012)
   During the season scrimmage totals are projected to 17 games; the
   share of team yards is a ratio, so it needs no projection.
   ===================================================================== */
const RB_DEFAULTS = { a: { rushTop: 1, wp: 5, td: 25, yds: 1900 }, b: { rushTop: 1, share: 40, yds: 1900, tdTop: 5 } };
const R = structuredClone(RB_DEFAULTS);
const rbRows = s => MV.rbs.filter(r => r.season === s);
const live = s => s > MV.last_complete;
// Season-end projection while a season is in progress (team games played so far)
const pace = (r, v) => live(r.season) && r.tg ? v * 17 / r.tg : v;
function evalRB(r) {
  const a = { rush: r.rush_rank <= R.a.rushTop, wp: r.wp_rank != null && r.wp_rank <= R.a.wp,
              td: pace(r, r.scr_td) > R.a.td, yds: pace(r, r.scr_yds) > R.a.yds };
  const b = { rush: r.rush_rank <= R.b.rushTop, share: r.share != null && r.share > R.b.share,
              yds: pace(r, r.scr_yds) > R.b.yds, td: r.nonqb_td_rank != null && r.nonqb_td_rank <= R.b.tdTop };
  const playoff = inPlayoffs(r);
  const pathA = playoff && Object.values(a).every(Boolean), pathB = playoff && Object.values(b).every(Boolean);
  return { ok: pathA || pathB, pathA, pathB, playoff, a, b };
}
const rbOnWatch = s => rbRows(s).filter(r => evalRB(r).ok);
const pathText = e => [e.pathA && "Path A", e.pathB && "AP path"].filter(Boolean).join(" + ");

function drawRbLive() { drawRbKpis(); drawRbTable(); drawRbYears(); drawMvpYears(); drawMvpKpis(); }   // top total counts RBs   // year-by-year has an RB column

function drawRbFilters() {
  const box = d3.select("#rbFilters"); box.selectAll("*").remove();
  const groups = [
    { path: "a", title: "Path A", sliders: [
      { k: "rushTop", name: "Rushing yards rank", min: 1, max: 5, step: 1, show: v => v === 1 ? "1st" : `Top ${v}`, note: "All 3 RB MVPs led the league in rushing." },
      { k: "wp", name: "Team win %", min: 1, max: 32, step: 1, show: v => `Top ${v}`, note: "Alexander 2nd · Tomlinson 1st" },
      { k: "td", name: "Scrimmage TDs", min: 10, max: 35, step: 1, show: v => `More than ${v}`, note: "Alexander 28 · Tomlinson 31" },
      { k: "yds", name: "Scrimmage yards", min: 1500, max: 2500, step: 50, show: v => `More than ${comma(v)}`, note: "Alexander 1,958 · Tomlinson 2,323" } ] },
    { path: "b", title: "AP path (Adrian Peterson)", sliders: [
      { k: "rushTop", name: "Rushing yards rank", min: 1, max: 5, step: 1, show: v => v === 1 ? "1st" : `Top ${v}`, note: "Peterson led with 2,097." },
      { k: "share", name: "Share of team offensive yards", min: 25, max: 50, step: 1, show: v => `More than ${v}%`, note: "Peterson 43.0% · scrimmage ÷ (net passing + rushing)" },
      { k: "yds", name: "Scrimmage yards", min: 1500, max: 2500, step: 50, show: v => `More than ${comma(v)}`, note: "Peterson 2,314" },
      { k: "tdTop", name: "Total TDs among non-QBs", min: 1, max: 20, step: 1, show: v => `Top ${v}`, note: "Peterson 13 TDs, 3rd · pass + rush + rec" } ] },
  ];
  groups.forEach(g => {
    box.append("div").attr("class", "name").style("margin", "10px 0 2px").style("font-weight", 600)
      .style("color", "var(--text-secondary)").text(g.title.toUpperCase()).style("font-size", "11px").style("letter-spacing", ".04em");
    g.sliders.forEach(sl => {
      const id = `rb-${g.path}-${sl.k}`;
      const div = box.append("div").attr("class", "filter");
      const top = div.append("div").attr("class", "top");
      top.append("span").attr("class", "name").text(sl.name);
      top.append("span").attr("class", "val").attr("id", id).text(sl.show(R[g.path][sl.k]));
      div.append("input").attr("type", "range").attr("min", sl.min).attr("max", sl.max).attr("step", sl.step)
        .attr("value", R[g.path][sl.k]).attr("aria-label", `${g.title}: ${sl.name}`)
        .on("input", function () { R[g.path][sl.k] = +this.value; d3.select("#" + id).text(sl.show(R[g.path][sl.k])); drawRbLive(); });
      div.append("div").attr("class", "meta").append("span").text(sl.note);
    });
  });
}

function drawRbKpis() {
  const watch = rbOnWatch(M.season);
  let fired = 0, firedWon = 0, caught = 0, rbMvps = 0;
  for (let s = MV.first; s <= MV.last_complete; s++) {
    const w = rbOnWatch(s); fired += w.length; firedWon += w.filter(r => isMvp(s, r.player_id)).length;
    if ((MV.mvps[s] || []).length && !MV.qbs.some(q => q.season === s && isMvp(s, q.player_id))) {
      rbMvps++; if (w.some(r => isMvp(s, r.player_id))) caught++;
    }
  }
  d3.select("#rbKpis").html(`
    <div class="card kpi"><div class="label">${live(M.season) ? "On pace in " : "On watch in "}${M.season}</div>
      <div class="value" style="font-size:${watch.length ? 22 : 28}px">${watch.length ? watch.map(r => r.player_display_name).join(", ") : "None"}</div>
      <div class="note">${watch.length ? watch.map(r => pathText(evalRB(r))).join(", ") + " · " : ""}${live(M.season) ? `through Week ${MV.week}` : "final totals"}</div></div>
    <div class="card kpi"><div class="label">RB MVPs caught, ${MV.first}–${MV.last_complete}</div>
      <div class="value">${caught} / ${rbMvps}</div><div class="note">2005 Alexander · 2006 Tomlinson · 2012 Peterson</div></div>
    <div class="card kpi"><div class="label">Times the watch fired</div>
      <div class="value">${fired}</div><div class="note">${firedWon} of ${fired} won MVP</div></div>`);
}

function drawRbTable() {
  const rows = rbRows(M.season), lv = live(M.season);
  d3.select("#rbTableHint").text((lv
    ? `Live, through Week ${MV.week}: seed = current playoff seed; scrimmage cells show the 17-game pace (to-date total in gray). `
    : "") + "Shaded = meets that path's threshold (yards: either path).");
  const tbl = d3.select("#rbTable"); tbl.selectAll("*").remove();
  const t = tbl.append("table"), hr = t.append("thead").append("tr");
  [["Player", ""], ["Rush yds", "rank"], ["Seed", M.playoff ? "must make playoffs" : ""], ["Team win %", "Path A"],
   ["Scrimmage TDs", "Path A" + (lv ? " · pace" : "")], ["Share of team yds", "AP path"], ["Non-QB TD rank", "AP path"], ["Scrimmage yds", "both" + (lv ? " · pace" : "")], ["Watch", ""]]
    .forEach(([h, tip]) => hr.append("th").html(tip ? `${h}<span class="tip">${tip}</span>` : h));
  const body = t.append("tbody");
  const cell = (tr, ok, html) => tr.append("td").attr("class", "cell " + (ok ? "ok" : "bad")).html((ok ? "" : "✕ ") + html);
  rows.forEach(r => {
    const e = evalRB(r), tr = body.append("tr").classed("contender", e.ok);
    const td = tr.append("td").attr("class", "team");
    td.append("span").text(r.player_display_name); td.append("span").attr("class", "small").text(`${r.recent_team} · ${r.games} G`);
    if (isMvp(r.season, r.player_id)) td.append("span").attr("class", "mvp-tag").text("✅ MVP");
    cell(tr, e.a.rush || e.b.rush, `${ord(r.rush_rank)} <span class="small">${comma(r.rushing_yards)}</span>`);
    if (M.playoff) cell(tr, e.playoff, r.seed ? "#" + r.seed : "out"); else tr.append("td").text(r.seed ? "#" + r.seed : "—");
    cell(tr, e.a.wp, r.wp_rank ? ord(r.wp_rank) : "—");
    cell(tr, e.a.td, `${Math.round(pace(r, r.scr_td))}${lv ? ` <span class="small">${r.scr_td}</span>` : ""}`);
    cell(tr, e.b.share, r.share != null ? r.share.toFixed(1) + "%" : "—");
    cell(tr, e.b.td, r.nonqb_td_rank ? `${ord(r.nonqb_td_rank)} <span class="small">${r.tot_td}</span>` : "—");
    cell(tr, e.a.yds || e.b.yds, `${comma(Math.round(pace(r, r.scr_yds)))}${lv ? ` <span class="small">${comma(r.scr_yds)}</span>` : ""}`);
    tr.append("td").html(e.ok ? `<span class="ok-mark">${lv ? "On pace" : "✓"} · ${pathText(e)}</span>` : '<span class="muted">—</span>');
  });
}

function drawRbYears() {
  const tbl = d3.select("#rbYears"); tbl.selectAll("*").remove();
  const t = tbl.append("table"), hr = t.append("thead").append("tr");
  ["Season", "Rushing leader", "Rush yds", "Seed", "Team win %", "Scrimmage TDs", "Share of team yds", "Non-QB TD rank", "Scrimmage yds", "Watch", "MVP"]
    .forEach(h => hr.append("th").text(h));
  const body = t.append("tbody");
  const cell = (tr, ok, txt) => tr.append("td").attr("class", "cell " + (ok ? "ok" : "bad")).text(txt);
  for (let s = MV.current; s >= MV.first; s--) {
    const r = rbRows(s).find(x => x.rush_rank === 1); if (!r) continue;
    const e = evalRB(r), won = isMvp(s, r.player_id), p = live(s) ? " pace" : "";
    const tr = body.append("tr").classed("contender", e.ok).style("cursor", "pointer")
      .on("click", () => { M.season = s; renderMvp(); document.getElementById("rbSection").scrollIntoView({ behavior: "smooth" }); });
    tr.append("td").html(live(s) ? `${s}<span class="live">LIVE</span>` : s);
    tr.append("td").attr("class", "team").html((won ? "✅ " : "") + r.player_display_name + ` <span class="small">${r.recent_team}</span>`);
    tr.append("td").text(comma(r.rushing_yards));
    cell(tr, e.playoff, r.seed ? "#" + r.seed : "out");
    cell(tr, e.a.wp, r.wp_rank ? ord(r.wp_rank) : "—");
    cell(tr, e.a.td, Math.round(pace(r, r.scr_td)) + p);
    cell(tr, e.b.share, r.share != null ? r.share.toFixed(1) + "%" : "—");
    cell(tr, e.b.td, r.nonqb_td_rank ? ord(r.nonqb_td_rank) : "—");
    cell(tr, e.a.yds || e.b.yds, comma(Math.round(pace(r, r.scr_yds))) + p);
    tr.append("td").html(e.ok ? `<span class="ok-mark">${live(s) ? "On pace" : "✓"} · ${pathText(e)}</span>` : '<span class="muted">—</span>');
    tr.append("td").text(live(s) ? "TBD" : mvpNames(s));
  }
}

// Show the right panel right away; each tab's data fills in when it loads
setTab(location.hash.slice(1), false);
addEventListener("hashchange", () => setTab(location.hash.slice(1), false));   // back/forward and #mvp / #rb links
