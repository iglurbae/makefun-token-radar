// Token Launch Radar dashboard: renders window.RADAR (data.js) with no network and no framework.
// The board, the detail view, the comparison and the curve plot are all derived in the page
// from the snapshot figures, using the same fitted model the entry program ran — the sandbox
// re-ranks live, and the detail view's stage bars are recomputed under the sandbox model too,
// so they never go stale.
// radar-9: the value is a Huber-fitted size curve (log10 mcap on log10 TVL) times the staged
// multipliers, stepped down by peer token odds from a logistic model over all 758 protocols
// whose features carry exact category dummies (every category with at least ten peers) and
// quadratic size/age terms, so the odds see what kind of protocol this is, not just its size.
// The board ranks by expected value (launch x odds); every row carries a bootstrap rank range,
// and the ledger accounts for every protocol in the snapshot.
(function () {
  'use strict';
  var R = window.RADAR;
  if (!R) { document.body.innerHTML = '<p style="padding:24px">No radar data: run the entry program first so it writes data.js beside this page.</p>'; return; }

  var $ = function (id) { return document.getElementById(id); };
  var fmtUSD = function (n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  };
  var fmtBand = function (n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(1) + 'B';
    if (n >= 1e6) return '$' + Math.round(n / 1e6) + 'M';
    if (n >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  };
  var fmtPct = function (n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    var s = (n > 0 ? '+' : '') + n.toFixed(1) + '%';
    return '<span class="' + (n >= 0 ? 'pos' : 'neg') + '">' + s + '</span>';
  };
  var esc = function (s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var fmtAge = function (d) {
    if (d === null || d === undefined) return '—';
    if (d >= 365) return (d / 365).toFixed(1) + 'y';
    if (d >= 30) return Math.round(d / 30) + 'mo';
    return d + 'd';
  };
  var fmtMult = function (n) { return '×' + Number(n).toFixed(3); };
  var pctOr = function (v) { return v === null || v === undefined ? '—' : Math.round(v * 100) + '%'; };
  var numOr = function (v, d) { return v === null || v === undefined ? '—' : Number(v).toFixed(d); };

  // ---- header stats: the evidence, before the board -----------------------
  var C = R.calibration || {};
  $('headstats').innerHTML =
    '<div class="stat"><b>' + R.board_size + '</b><span>protocols ranked</span></div>' +
    '<div class="stat"><b>' + R.snapshot_size + '</b><span>snapshot accounted</span></div>' +
    '<div class="stat"><b>' + numOr(C.curve_slope, 2) + '</b><span>size-curve slope</span></div>' +
    '<div class="stat"><b>' + numOr(C.split1 && C.split1.odds_auc, 2) + ' / ' + numOr(C.split2 && C.split2.odds_auc, 2) + '</b><span>odds AUC, held out ×2</span></div>' +
    '<div class="stat"><b>' + pctOr(C.split1 && C.split1.validation_within_2x) + ' / ' + pctOr(C.split2 && C.split2.validation_within_2x) + '</b><span>held out within 2×</span></div>';
  $('footline').textContent = 'Snapshot ' + R.as_of + ' · ' + R.source + ' · model ' + R.model_version + ' · every figure on this page is derived from that snapshot; nothing is fetched.';

  // ---- evidence strip ------------------------------------------------------
  var I = R.integrity || { ranked: 0, live: 0, set_aside: 0, by_reason: {} };
  $('evidence').textContent = 'The curve log10(mcap) = ' + numOr(C.curve_intercept, 2) + ' + ' + numOr(C.curve_slope, 2) +
    '·log10(TVL) is fitted on ' + (C.curve_samples || 0) + ' live protocols, and the odds model separates token from pre-token records at AUC ' +
    numOr(C.split1 && C.split1.odds_auc, 2) + ' and ' + numOr(C.split2 && C.split2.odds_auc, 2) + ' held out. ' +
    'The board below ranks ' + R.board_size + ' protocols by expected value; the ledger at the foot of the page accounts for all ' +
    R.snapshot_size + ' protocols in the snapshot, ranked or not.';
  $('integrity').innerHTML =
    '<div class="stat"><b>' + I.ranked + '</b><span>ranked</span></div>' +
    '<div class="stat"><b>' + I.live + '</b><span>live-token reference</span></div>' +
    '<div class="stat"><b>' + I.set_aside + '</b><span>set aside</span></div>' +
    Object.keys(I.by_reason).sort().map(function (k) {
      return '<div class="stat"><b>' + I.by_reason[k] + '</b><span>' + esc(k) + '</span></div>';
    }).join('');

  // ---- calibration + held-out validation ----------------------------------
  var s1 = C.split1 || {}, s2 = C.split2 || {};
  $('vstats').innerHTML =
    '<div class="stat"><b>' + esc(C.method === 'fitted-curve' ? 'Fitted curve' : 'Fallback') + '</b><span>size-curve anchor</span></div>' +
    '<div class="stat"><b>' + numOr(C.curve_intercept, 3) + ' + ' + numOr(C.curve_slope, 3) + '·x</b><span>log10(mcap) on log10(TVL)</span></div>' +
    '<div class="stat"><b>' + (C.curve_samples || 0) + '</b><span>live protocols fitted</span></div>' +
    '<div class="stat"><b>' + numOr(s1.validation_median_log_error, 3) + '</b><span>split 1 median |log error|</span></div>' +
    '<div class="stat"><b>' + pctOr(s1.validation_within_2x) + '</b><span>split 1 within 2×</span></div>' +
    '<div class="stat"><b>' + numOr(s1.odds_auc, 2) + '</b><span>split 1 odds AUC</span></div>' +
    '<div class="stat"><b>' + numOr(s2.validation_median_log_error, 3) + '</b><span>split 2 median |log error|</span></div>' +
    '<div class="stat"><b>' + pctOr(s2.validation_within_2x) + '</b><span>split 2 within 2×</span></div>' +
    '<div class="stat"><b>' + numOr(s2.odds_auc, 2) + '</b><span>split 2 odds AUC</span></div>';

  // ---- confidence-band distribution ---------------------------------------
  var B = R.band_summary || { narrow: 0, medium: 0, wide: 0, median_width: 0 };
  var bandTotal = Math.max(1, B.narrow + B.medium + B.wide);
  function bandBar(label, count, cls) {
    var pct = (count / bandTotal) * 100;
    return '<div class="bandrow"><span class="bandlbl">' + label + '</span>' +
      '<div class="bandtrack" role="img" aria-label="' + esc(label) + ': ' + count + ' protocols (' + pct.toFixed(0) + '%)">' +
      '<i class="' + cls + '" style="width:' + Math.max(1.5, pct).toFixed(1) + '%"></i></div>' +
      '<span class="bandnum">' + count + ' (' + pct.toFixed(0) + '%)</span></div>';
  }
  $('bandstats').innerHTML =
    bandBar('Narrow ±25% — complete record', B.narrow, 'bn') +
    bandBar('Medium — one input missing', B.medium, 'bm') +
    bandBar('Wide — two or more missing', B.wide, 'bw') +
    '<p class="muted small">Median band on this board: ±' + Math.round((B.median_width || 0) * 100) + '%. ' +
    'A narrow row had a listing date, a 7-day change and more than one chain in the snapshot; ' +
    'each missing input widens the band (+15 for no date, +15 for no change, +10 for one chain). ' +
    'Wide rows are order-of-magnitude estimates — rank them, but do not quote them.</p>';

  // ---- filter options -----------------------------------------------------
  var chains = {}, cats = {};
  R.rows.forEach(function (r) {
    r.chains.forEach(function (c) { chains[c] = (chains[c] || 0) + 1; });
    if (r.category) cats[r.category] = (cats[r.category] || 0) + 1;
  });
  Object.keys(chains).sort().forEach(function (c) { $('chain').insertAdjacentHTML('beforeend', '<option value="' + esc(c) + '">' + esc(c) + ' (' + chains[c] + ')</option>'); });
  Object.keys(cats).sort().forEach(function (c) { $('cat').insertAdjacentHTML('beforeend', '<option value="' + esc(c) + '">' + esc(c) + ' (' + cats[c] + ')</option>'); });
  R.rows.forEach(function (r) {
    var opt = '<option value="' + esc(r.slug) + '">#' + r.rank + ' ' + esc(r.name) + '</option>';
    $('cmp-a').insertAdjacentHTML('beforeend', opt);
    $('cmp-b').insertAdjacentHTML('beforeend', opt);
  });
  if (R.rows.length > 1) { $('cmp-a').value = R.rows[0].slug; $('cmp-b').value = R.rows[1].slug; }

  // ---- the fitted model, mirrored from lib/model.ts -----------------------
  var PRIOR = { 'lending': 1.08, 'dexs': 1.06, 'dex aggregator': 1.04, 'derivatives': 1.07, 'options': 1.05, 'yield aggregator': 1.03, 'yield': 1.02, 'cdp': 1.05, 'liquid staking': 0.98, 'liquid restaking': 1.0, 'restaking': 1.0, 'bridge': 0.94, 'canonical bridge': 0.92, 'oracle': 0.96, 'prediction market': 1.04, 'insurance': 0.97, 'rwa': 1.02, 'algo-stables': 0.95, 'stablecoin issuer': 1.0, 'curator': 1.03, 'leveraged farming': 1.01, 'cross chain': 0.97, 'services': 0.96, 'nft marketplace': 0.95, 'gaming': 0.94, 'privacy': 1.0 };
  function priorOf(cat) { return cat ? (PRIOR[String(cat).trim().toLowerCase()] || 1) : 1; }
  function clampN(v, lo, hi) { return isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo; }
  function bandWidth(r) {
    var w = 0.25;
    if (!r.listed_at) w += 0.15;
    if (r.change_7d === null || r.change_7d === undefined) w += 0.15;
    if (r.chains.length <= 1) w += 0.1;
    return w;
  }
  function tierOf(age) {
    if (age === null || age === undefined) return 'unknown';
    if (age < 90) return 'nascent';
    if (age < 365) return 'young';
    if (age < 1095) return 'established';
    return 'veteran';
  }
  function tierMultOf(tier, m) {
    if (tier === 'nascent') return m.tier_nascent;
    if (tier === 'young') return m.tier_young;
    if (tier === 'established') return m.tier_established;
    if (tier === 'veteran') return m.tier_veteran;
    return m.tier_unknown;
  }
  // Peer odds, mirrored from lib/model.ts: same features, same order, same standardisation.
  var ODDS_CATS = ['lending', 'dexs', 'derivatives', 'yield aggregator', 'liquid staking', 'bridge', 'cdp', 'restaking'];
  function oddsOf(r) {
    var O = R.odds;
    if (!O) return 0.5;
    var age = (r.age_days === null || r.age_days === undefined) ? 365 : r.age_days;
    var change = (r.change_7d === null || r.change_7d === undefined) ? 0 : r.change_7d;
    var cat = (r.category || '').trim().toLowerCase();
    var logTvl = Math.log10(Math.max(r.tvl_usd, 1));
    var logAge = Math.log10(age + 30);
    var f = [1, logTvl, (r.age_days === null || r.age_days === undefined) ? 1 : 0,
      logAge, Math.log10(r.chains.length + 1), Math.tanh(change / 60),
      (r.change_7d === null || r.change_7d === undefined) ? 1 : 0];
    ODDS_CATS.forEach(function (c) { f.push(cat.indexOf(c) >= 0 ? 1 : 0); });
    f.push(Math.pow(logTvl - 7, 2), Math.pow(logAge - 2.5, 2), logTvl * logAge);
    (O.categories || []).forEach(function (c) { f.push(cat === c ? 1 : 0); });
    var z = 0;
    for (var j = 0; j < f.length; j++) {
      var v = j === 0 ? 1 : (f[j] - O.means[j]) / O.sds[j];
      z += v * O.weights[j];
    }
    z = Math.max(-30, Math.min(30, z));
    return clampN(1 / (1 + Math.exp(-z)), 0.02, 0.98);
  }
  // Every stage under model m, so the detail bars always match the ranked value.
  function partsOf(r, m) {
    var change = (r.change_7d === null || r.change_7d === undefined) ? 0 : r.change_7d;
    var curveVal = r.tvl_usd > 0 ? Math.pow(10, m.curve_intercept + m.curve_slope * Math.log10(r.tvl_usd)) : 0;
    var momentum = 1 + m.momentum_weight * Math.tanh(change / m.momentum_scale);
    var young = r.age_days !== null && r.age_days !== undefined && r.age_days < 180;
    var spike = (young && change > 40) ? m.spike_discount : 1;
    var age = (r.age_days === null || r.age_days === undefined) ? m.unknown_age_days : r.age_days;
    var curve = m.maturity_floor + m.maturity_range * (1 - Math.exp(-Math.max(age, 0) / m.maturity_tau_days));
    var tier = tierOf(r.age_days);
    var tierMult = tierMultOf(tier, m);
    var maturity = curve * tierMult;
    var breadthOnly = 1 + m.breadth_step * Math.min(Math.max(r.chains.length - 1, 0), m.breadth_max);
    var concentration = r.chains.length <= 1
      ? 1 - m.concentration_penalty * clampN(Math.max(0, r.tvl_usd) / m.concentration_full_usd, 0, 1)
      : 1;
    var breadth = breadthOnly * concentration;
    var prior = priorOf(r.category);
    var launch = Math.max(1, Math.round(curveVal * momentum * spike * maturity * breadth * prior));
    var odds = oddsOf(r);
    var implied = Math.max(1, Math.round(launch * odds));
    var w = bandWidth(r);
    return {
      curveVal: curveVal, launch: launch, odds: odds, implied: implied,
      low: Math.max(1, Math.round(implied * (1 - w))),
      high: Math.round(implied * (1 + w)),
      momentum: momentum, spike: spike, maturity: maturity, curve: curve,
      tier: tier, tierMult: tierMult, breadth: breadth, breadthOnly: breadthOnly,
      concentration: concentration, prior: prior
    };
  }

  // ---- board rendering ----------------------------------------------------
  var state = { model: JSON.parse(JSON.stringify(R.model)), selected: null };
  function currentRows() {
    var q = $('q').value.trim().toLowerCase(), chain = $('chain').value, cat = $('cat').value;
    var minTvl = Number($('mintvl').value), set = $('set').value, sort = $('sort').value;
    var rows = R.rows.map(function (r) {
      var copy = Object.assign({}, r);
      var parts = partsOf(r, state.model);
      copy.implied_value_usd = parts.implied;
      copy.launch_value_usd = parts.launch;
      copy.token_odds = parts.odds;
      copy.implied_low_usd = parts.low;
      copy.implied_high_usd = parts.high;
      copy.momentum_multiplier = parts.momentum * parts.spike;
      copy.spike_multiplier = parts.spike;
      copy.maturity_multiplier = parts.maturity;
      copy.tier_multiplier = parts.tierMult;
      copy.age_tier = parts.tier;
      copy.breadth_multiplier = parts.breadth;
      copy.concentration_multiplier = parts.concentration;
      copy.curve_value_usd = Math.max(1, Math.round(parts.curveVal));
      copy.category_prior = parts.prior;
      copy._parts = parts;
      return copy;
    });
    rows.sort(function (a, b) { return b.implied_value_usd - a.implied_value_usd; });
    rows.forEach(function (r, i) { r.rank = i + 1; });
    var filtered = rows.filter(function (r) {
      if (q && (r.name + ' ' + r.slug).toLowerCase().indexOf(q) < 0) return false;
      if (chain && r.chains.indexOf(chain) < 0) return false;
      if (cat && r.category !== cat) return false;
      if (r.tvl_usd < minTvl) return false;
      if (set === 'watch' && r.early) return false;
      if (set === 'early' && !r.early) return false;
      return true;
    });
    if (sort === 'launch') filtered.sort(function (a, b) { return b.launch_value_usd - a.launch_value_usd; });
    else if (sort === 'odds') filtered.sort(function (a, b) { return b.token_odds - a.token_odds; });
    else if (sort === 'tvl') filtered.sort(function (a, b) { return b.tvl_usd - a.tvl_usd; });
    else if (sort === 'change') filtered.sort(function (a, b) { return (b.change_7d == null ? -1e9 : b.change_7d) - (a.change_7d == null ? -1e9 : a.change_7d); });
    else if (sort === 'age') filtered.sort(function (a, b) { return (b.age_days == null ? -1 : b.age_days) - (a.age_days == null ? -1 : a.age_days); });
    else if (sort === 'young') filtered.sort(function (a, b) { return (a.age_days == null ? 1e9 : a.age_days) - (b.age_days == null ? 1e9 : b.age_days); });
    return { all: rows, shown: filtered };
  }
  function renderBoard() {
    var res = currentRows();
    $('boardnote').textContent = res.shown.length + ' of ' + R.board_size + ' protocols · snapshot ' + R.as_of;
    var html = res.shown.map(function (r) {
      var badge = r.early ? '<span class="badge early">EARLY</span>' : '<span class="badge watch">WATCHLIST</span>';
      var chips = r.chains.slice(0, 2).map(function (c) { return '<span class="chip">' + esc(c) + '</span>'; }).join('') + (r.chains.length > 2 ? '<span class="chip">+' + (r.chains.length - 2) + '</span>' : '');
      return '<tr data-slug="' + esc(r.slug) + '" tabindex="0" aria-selected="' + (state.selected === r.slug ? 'true' : 'false') + '"' + (state.selected === r.slug ? ' class="sel"' : '') + '>' +
        '<td class="num rank">' + r.rank + '</td>' +
        '<td><span class="pname">' + esc(r.name) + '</span><br><span class="slug">' + esc(r.slug) + '</span>' + badge + '</td>' +
        '<td>' + esc(r.category || '—') + '</td><td>' + chips + '</td>' +
        '<td class="num">' + fmtUSD(r.tvl_usd) + '</td><td class="num">' + fmtPct(r.change_7d) + '</td>' +
        '<td class="num"><strong>' + fmtUSD(r.implied_value_usd) + '</strong><br><span class="slug">launch ' + fmtUSD(r.launch_value_usd) + '</span></td>' +
        '<td class="num">' + Math.round(r.token_odds * 100) + '%</td>' +
        '<td class="num">#' + r.rank_lo + '–' + r.rank_hi + '</td></tr>';
    }).join('');
    document.querySelector('#board tbody').innerHTML = html || '<tr><td colspan="9" class="muted">No protocol matches these filters.</td></tr>';
    renderFilteredSummary(res.shown);
    return res;
  }
  function renderFilteredSummary(shown) {
    var el = $('filtersummary');
    if (!el) return;
    if (!shown.length) { el.textContent = 'Filtered view: empty.'; return; }
    var tvl = 0, imp = 0, narrow = 0, wide = 0, early = 0;
    shown.forEach(function (r) {
      tvl += r.tvl_usd; imp += r.implied_value_usd;
      var w = bandWidth(r);
      if (w <= 0.25) narrow++; else if (w >= 0.5) wide++;
      if (r.early) early++;
    });
    el.textContent = 'Filtered view: ' + shown.length + ' protocols (' + early + ' early radar) · ' +
      fmtUSD(tvl) + ' TVL · ' + fmtUSD(imp) + ' expected value · ' + narrow + ' narrow-band, ' + wide + ' wide-band.';
  }

  // ---- detail -------------------------------------------------------------
  function bar(label, mult, max) {
    var pct = Math.max(2, Math.min(100, (mult / max) * 100));
    return '<div class="barlbl"><span>' + label + '</span><span>' + fmtMult(mult) + '</span></div><div class="bar" role="img" aria-label="' + esc(label) + ' multiplier ' + mult.toFixed(3) + '"><i style="width:' + pct.toFixed(1) + '%"></i></div>';
  }
  function topDriver(r) {
    var p = r._parts;
    var drivers = [
      ['the size curve (its TVL priced by the fit)', p.curveVal / Math.max(r.tvl_usd, 1) / 0.22],
      ['momentum (the 7-day TVL move)', p.momentum * p.spike],
      ['maturity (its age and tier)', p.maturity],
      ['chain breadth net of concentration', p.breadth],
      ['the category prior', p.prior],
      ['the peer token odds', p.odds]
    ];
    drivers.sort(function (a, b) { return Math.abs(Math.log(b[1])) - Math.abs(Math.log(a[1])); });
    var d = drivers[0];
    return 'The biggest mover here is ' + d[0] + ' at ' + fmtMult(d[1]) + (d[1] >= 1 ? ' — it lifts the value above a plain 0.22× TVL anchor.' : ' — it pulls the value below a plain 0.22× TVL anchor.');
  }
  function verdictText(r) {
    var net = r.farm_expected_net_usd;
    var cap = r.farm_expected_capture_usd;
    var share = (r.farm_breakeven_share * 100).toFixed(3);
    var s = 'Farm verdict: $' + r.farm_capital_usd + ' of capital and $' + r.farm_gas_usd + ' of gas. ' +
      'If farmers split 5% of the launch value pro-rata by capital farmed, this position expects about $' + cap.toFixed(2) +
      ' — a net of $' + net.toFixed(2) + ' after gas. It covers its gas if it captures just ' + share + '% of the launch value. ';
    s += net >= 0
      ? 'On the stated assumption the farm pays for itself; the upside is the launch itself, not the gas.'
      : 'On the stated assumption the farm loses money on gas alone — farm it for the optionality and the points, not the expected airdrop.';
    return s;
  }
  function renderDetail(slug) {
    var res = currentRows();
    var r = res.all.filter(function (x) { return x.slug === slug; })[0];
    if (!r) return;
    state.selected = slug;
    var p = r._parts;
    var steps = (r.farm_steps || []).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    $('detail').innerHTML =
      '<h2>' + esc(r.name) + (r.early ? '<span class="badge early">EARLY RADAR</span>' : '<span class="badge watch">WATCHLIST</span>') + '</h2>' +
      '<p class="slug">' + esc(r.slug) + ' · rank #' + r.rank + ' of ' + R.board_size + ' (bootstrap range #' + r.rank_lo + '–' + r.rank_hi + ')</p>' +
      '<div class="big">' + fmtUSD(r.implied_value_usd) + '</div><p class="muted">expected value at launch, ' + R.model_version + ' model<br>launch value ' + fmtUSD(r.launch_value_usd) + ' × peer odds ' + Math.round(r.token_odds * 100) + '%<br>band ' + fmtUSD(r.implied_low_usd) + ' – ' + fmtUSD(r.implied_high_usd) + ' (±' + Math.round(bandWidth(r) * 100) + '%)</p>' +
      '<dl class="kv">' +
      '<dt>TVL</dt><dd>' + fmtUSD(r.tvl_usd) + '</dd>' +
      '<dt>7-day change</dt><dd>' + fmtPct(r.change_7d) + '</dd>' +
      '<dt>Category</dt><dd>' + esc(r.category || '—') + '</dd>' +
      '<dt>Chains</dt><dd>' + esc(r.chains.join(', ') || '—') + '</dd>' +
      '<dt>Listed</dt><dd>' + esc(r.listed_at || '—') + ' (' + fmtAge(r.age_days) + ', ' + esc(p.tier) + ' tier)</dd>' +
      '<dt>Curve value</dt><dd>' + fmtUSD(p.curveVal) + '</dd></dl>' +
      '<h3>How the value is built, stage by stage</h3>' +
      bar('Size curve (fitted, log10 mcap on log10 TVL)', p.curveVal / Math.max(r.tvl_usd, 1) / 0.22, 3.0) +
      bar('Momentum (7-day, tanh-squashed)', p.momentum, 1.9) +
      (p.spike < 1 ? bar('Spike discount (young + hot week)', p.spike, 1.0) : '') +
      bar('Maturity curve (survival)', p.curve, 1.0) +
      bar('Age tier (' + p.tier + ')', p.tierMult, 1.05) +
      bar('Chain breadth', p.breadthOnly, 1.15) +
      (p.concentration < 1 ? bar('Single-chain concentration', p.concentration, 1.0) : '') +
      bar('Category prior', p.prior, 1.08) +
      bar('Peer token odds', p.odds, 1.0) +
      '<p class="muted small">' + esc(topDriver(r)) + '</p>' +
      '<h3>Farm verdict</h3><p class="muted small">' + esc(verdictText(r)) + '</p>' +
      '<h3>Farm plan</h3><ol class="steps">' + steps + '</ol>' +
      '<button id="copyplan" class="btn ghost" type="button">Copy farm plan</button>';
    $('copyplan').addEventListener('click', function () {
      var text = r.name + ' (' + r.slug + ') — farm plan\n' + (r.farm_steps || []).map(function (s, i) { return (i + 1) + '. ' + s; }).join('\n');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { $('copyplan').textContent = 'Copied'; }, function () { $('copyplan').textContent = 'Copy failed'; });
      } else {
        $('copyplan').textContent = 'Clipboard unavailable';
      }
    });
    renderBoard();
  }
  var boardBody = document.querySelector('#board tbody');
  boardBody.addEventListener('click', function (ev) {
    var tr = ev.target.closest('tr[data-slug]');
    if (tr) renderDetail(tr.getAttribute('data-slug'));
  });
  boardBody.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    var tr = ev.target.closest('tr[data-slug]');
    if (tr) { ev.preventDefault(); renderDetail(tr.getAttribute('data-slug')); }
  });

  // ---- compare two protocols ----------------------------------------------
  function renderCompare() {
    var res = currentRows();
    var a = res.all.filter(function (x) { return x.slug === $('cmp-a').value; })[0];
    var b = res.all.filter(function (x) { return x.slug === $('cmp-b').value; })[0];
    var out = $('cmp-out');
    if (!a || !b) { out.innerHTML = '<p class="muted">Pick two protocols to compare.</p>'; return; }
    if (a.slug === b.slug) { out.innerHTML = '<p class="muted">Pick two different protocols — comparing a row with itself says nothing.</p>'; return; }
    var pa = a._parts, pb = b._parts;
    var rows = [
      ['Rank', '#' + a.rank + ' (#' + a.rank_lo + '–' + a.rank_hi + ')', '#' + b.rank + ' (#' + b.rank_lo + '–' + b.rank_hi + ')', ''],
      ['Expected value', fmtUSD(a.implied_value_usd), fmtUSD(b.implied_value_usd), (a.implied_value_usd / b.implied_value_usd).toFixed(2) + '×'],
      ['Launch value', fmtUSD(a.launch_value_usd), fmtUSD(b.launch_value_usd), (a.launch_value_usd / b.launch_value_usd).toFixed(2) + '×'],
      ['Peer token odds', Math.round(a.token_odds * 100) + '%', Math.round(b.token_odds * 100) + '%', (a.token_odds / b.token_odds).toFixed(2) + '×'],
      ['TVL', fmtUSD(a.tvl_usd), fmtUSD(b.tvl_usd), (a.tvl_usd / b.tvl_usd).toFixed(2) + '×'],
      ['7-day change', a.change_7d == null ? '—' : a.change_7d.toFixed(1) + '%', b.change_7d == null ? '—' : b.change_7d.toFixed(1) + '%', ''],
      ['Age / tier', fmtAge(a.age_days) + ' (' + pa.tier + ')', fmtAge(b.age_days) + ' (' + pb.tier + ')', ''],
      ['Momentum stage', fmtMult(pa.momentum * pa.spike), fmtMult(pb.momentum * pb.spike), ((pa.momentum * pa.spike) / (pb.momentum * pb.spike)).toFixed(2) + '×'],
      ['Maturity stage', fmtMult(pa.maturity), fmtMult(pb.maturity), (pa.maturity / pb.maturity).toFixed(2) + '×'],
      ['Breadth net of concentration', fmtMult(pa.breadth), fmtMult(pb.breadth), (pa.breadth / pb.breadth).toFixed(2) + '×'],
      ['Category prior', fmtMult(pa.prior), fmtMult(pb.prior), (pa.prior / pb.prior).toFixed(2) + '×'],
      ['Confidence band', '±' + Math.round(bandWidth(a) * 100) + '%', '±' + Math.round(bandWidth(b) * 100) + '%', '']
    ];
    var gaps = [
      ['the size curve', (pa.curveVal / Math.max(a.tvl_usd, 1)) / (pb.curveVal / Math.max(b.tvl_usd, 1))],
      ['momentum', (pa.momentum * pa.spike) / (pb.momentum * pb.spike)],
      ['maturity', pa.maturity / pb.maturity],
      ['chain breadth', pa.breadth / pb.breadth],
      ['the category prior', pa.prior / pb.prior],
      ['peer token odds', pa.odds / pb.odds],
      ['TVL itself', a.tvl_usd / b.tvl_usd]
    ];
    gaps.sort(function (x, y) { return Math.abs(Math.log(y[1])) - Math.abs(Math.log(x[1])); });
    var leader = a.implied_value_usd >= b.implied_value_usd ? a : b;
    var verdict = leader.name + ' ranks higher; the widest single gap is ' + gaps[0][0] + ' at ' + gaps[0][1].toFixed(2) + '× (' + a.name + ' vs ' + b.name + ').';
    out.innerHTML =
      '<div class="tablewrap"><table class="cmp"><thead><tr><th scope="col">Stage</th><th scope="col">' + esc(a.name) + '</th><th scope="col">' + esc(b.name) + '</th><th class="num" scope="col">A / B</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td><td>' + esc(r[2]) + '</td><td class="num">' + esc(r[3]) + '</td></tr>';
      }).join('') +
      '</tbody></table></div><p class="muted small">' + esc(verdict) + '</p>';
  }
  $('cmp-a').addEventListener('change', renderCompare);
  $('cmp-b').addEventListener('change', renderCompare);

  // ---- size-curve plot ------------------------------------------------------
  // Log-log scatter: the live protocols the curve was fitted on, the fitted line, and
  // this board's launch values. If a row sits far from the line, the stages moved it.
  function renderCurvePlot() {
    var el = $('curveplot');
    if (!el || !R.curve_points) return;
    var W = 640, H = 340, PL = 46, PR = 12, PT = 12, PB = 30;
    var x0 = 6, x1 = 11, y0 = 5, y1 = 11;
    function X(v) { return PL + (Math.log10(Math.max(v, 1)) - x0) / (x1 - x0) * (W - PL - PR); }
    function Y(v) { return PT + (y1 - Math.log10(Math.max(v, 1))) / (y1 - y0) * (H - PT - PB); }
    var s = '';
    var grid = '';
    var xlabels = ['1M', '10M', '100M', '1B', '10B', '100B'];
    var ylabels = ['100K', '1M', '10M', '100M', '1B', '10B', '100B'];
    for (var gx = 6; gx <= 11; gx++) {
      var px = X(Math.pow(10, gx));
      grid += '<line x1="' + px + '" y1="' + PT + '" x2="' + px + '" y2="' + (H - PB) + '" stroke="#1c2a38"/>';
      grid += '<text x="' + px + '" y="' + (H - 10) + '" fill="#8fa6ba" font-size="10" text-anchor="middle">$' + xlabels[gx - 6] + '</text>';
    }
    for (var gy = 5; gy <= 11; gy++) {
      var py = Y(Math.pow(10, gy));
      grid += '<line x1="' + PL + '" y1="' + py + '" x2="' + (W - PR) + '" y2="' + py + '" stroke="#1c2a38"/>';
      grid += '<text x="' + (PL - 6) + '" y="' + (py + 3) + '" fill="#8fa6ba" font-size="10" text-anchor="end">$' + ylabels[gy - 5] + '</text>';
    }
    var dots = R.curve_points.map(function (p) {
      return '<circle cx="' + X(p.tvl).toFixed(1) + '" cy="' + Y(p.mcap).toFixed(1) + '" r="2.6" fill="#37e0a0" opacity="0.75"/>';
    }).join('');
    var boardDots = R.rows.map(function (r) {
      return '<circle cx="' + X(r.tvl_usd).toFixed(1) + '" cy="' + Y(r.launch_value_usd).toFixed(1) + '" r="2" fill="#ffb454" opacity="0.8"/>';
    }).join('');
    var m = R.model;
    var line = '';
    for (var lx = 6; lx <= 11; lx += 0.25) {
      var tvl = Math.pow(10, lx);
      var mc = Math.pow(10, m.curve_intercept + m.curve_slope * lx);
      line += (lx === 6 ? 'M' : 'L') + X(tvl).toFixed(1) + ' ' + Y(mc).toFixed(1) + ' ';
    }
    s = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Size curve: live market caps against TVL, with the fitted line and this board’s launch values">' +
      grid + '<path d="' + line + '" fill="none" stroke="#37e0a0" stroke-width="2"/>' + dots + boardDots + '</svg>' +
      '<p class="muted small">Green dots: the ' + R.curve_points.length + ' live protocols the curve was fitted on. Amber dots: this board’s launch values. Line: log10(mcap) = ' +
      numOr(m.curve_intercept, 2) + ' + ' + numOr(m.curve_slope, 2) + '·log10(TVL). A row far above the line earned its value from the stages, not its size.</p>';
    el.innerHTML = s;
  }

  // ---- ledger ----------------------------------------------------------------
  function renderLedger() {
    var lane = $('lane').value, q = $('lq').value.trim().toLowerCase();
    var rows = (R.ledger || []).filter(function (l) {
      if (lane !== 'all' && l.lane !== lane) return false;
      if (q && (l.name + ' ' + l.slug).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    $('ledgernote').textContent = rows.length + ' of ' + R.snapshot_size + ' protocols in this view.';
    document.querySelector('#ledgertable tbody').innerHTML = rows.map(function (l) {
      var badge = l.lane === 'ranked' ? '<span class="badge watch">RANKED</span>' : l.lane === 'live' ? '<span class="badge live">LIVE TOKEN</span>' : '<span class="badge aside">SET ASIDE</span>';
      return '<tr><td><span class="pname">' + esc(l.name) + '</span><br><span class="slug">' + esc(l.slug) + '</span></td>' +
        '<td>' + esc(l.category || '—') + '</td><td class="num">' + fmtUSD(l.tvl_usd) + '</td>' +
        '<td>' + badge + '</td><td>' + esc(l.reason || '—') + '</td></tr>';
    }).join('') || '<tr><td colspan="5" class="muted">No protocol matches.</td></tr>';
  }
  $('lane').addEventListener('change', renderLedger);
  $('lq').addEventListener('input', renderLedger);

  // ---- sandbox ------------------------------------------------------------
  function syncSandbox() {
    var m = state.model;
    $('s-int').value = m.curve_intercept; $('v-int').textContent = Number(m.curve_intercept).toFixed(2);
    $('s-slope').value = m.curve_slope; $('v-slope').textContent = Number(m.curve_slope).toFixed(2);
    $('s-mom').value = m.momentum_weight; $('v-mom').textContent = Number(m.momentum_weight).toFixed(2);
    $('s-mat').value = m.maturity_floor; $('v-mat').textContent = Number(m.maturity_floor).toFixed(2);
    $('s-brd').value = m.breadth_step; $('v-brd').textContent = '+' + (m.breadth_step * 100).toFixed(0) + '%';
    $('s-conc').value = m.concentration_penalty; $('v-conc').textContent = '−' + (m.concentration_penalty * 100).toFixed(0) + '% max';
    $('formula').textContent = 'launch = 10^(' + m.curve_intercept + ' + ' + m.curve_slope + '·log10(TVL)) × (1 + ' + m.momentum_weight + '·tanh(change7d/' + m.momentum_scale + ')) × spike × (' + m.maturity_floor + ' + ' + m.maturity_range + '·(1 − e^(−age/' + m.maturity_tau_days + '))) × tier × (1 + ' + m.breadth_step + '·min(chains−1,' + m.breadth_max + ')) × concentration × categoryPrior; expected = launch × peerOdds';
  }
  function refreshAll() {
    renderBoard();
    if (state.selected) renderDetail(state.selected);
    renderCompare();
  }
  function bindSlider(id, key) {
    $(id).addEventListener('input', function () { state.model[key] = Number(this.value); syncSandbox(); refreshAll(); });
  }
  bindSlider('s-int', 'curve_intercept'); bindSlider('s-slope', 'curve_slope');
  bindSlider('s-mom', 'momentum_weight');
  bindSlider('s-mat', 'maturity_floor'); bindSlider('s-brd', 'breadth_step');
  bindSlider('s-conc', 'concentration_penalty');
  $('reset').addEventListener('click', function () { state.model = JSON.parse(JSON.stringify(R.model)); syncSandbox(); refreshAll(); });

  // ---- controls + CSV -----------------------------------------------------
  ['q', 'chain', 'cat', 'mintvl', 'set', 'sort'].forEach(function (id) {
    $(id).addEventListener('input', renderBoard);
    $(id).addEventListener('change', renderBoard);
  });
  // The CSV exports exactly what the current filter shows — same rows, same sandbox model —
  // with launch value, odds, rank range and the farm verdict as columns, so the export is
  // auditable offline.
  $('csv').addEventListener('click', function () {
    var res = currentRows();
    var lines = ['rank,slug,name,category,chains,tvl_usd,change_7d,age_days,age_tier,launch_value_usd,token_odds,rank_lo,rank_hi,implied_value_usd,implied_low_usd,implied_high_usd,band_width,momentum,maturity,breadth,category_prior,curve_value_usd,farm_capital_usd,farm_expected_capture_usd,farm_expected_net_usd,early'];
    res.shown.forEach(function (r) {
      var p = r._parts;
      lines.push([r.rank, r.slug, '"' + String(r.name).replace(/"/g, '""') + '"', '"' + String(r.category || '').replace(/"/g, '""') + '"', '"' + r.chains.join(';') + '"', r.tvl_usd, r.change_7d == null ? '' : r.change_7d, r.age_days == null ? '' : r.age_days, p.tier, r.launch_value_usd, r.token_odds.toFixed(4), r.rank_lo, r.rank_hi, r.implied_value_usd, r.implied_low_usd, r.implied_high_usd, bandWidth(r).toFixed(2), (p.momentum * p.spike).toFixed(4), p.maturity.toFixed(4), p.breadth.toFixed(4), p.prior.toFixed(4), Math.max(1, Math.round(p.curveVal)), r.farm_capital_usd, r.farm_expected_capture_usd, r.farm_expected_net_usd, r.early ? 'early' : 'watchlist'].join(','));
    });
    var blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'token-radar-board.csv'; a.click();
    URL.revokeObjectURL(a.href);
  });

  // ---- live reference -----------------------------------------------------
  document.querySelector('#live tbody').innerHTML = R.live.map(function (r) {
    return '<tr><td><span class="pname">' + esc(r.name) + '</span><br><span class="slug">' + esc(r.slug) + '</span></td>' +
      '<td>' + esc(r.category || '—') + '</td><td>' + r.chains.slice(0, 3).map(function (c) { return '<span class="chip">' + esc(c) + '</span>'; }).join('') + '</td>' +
      '<td class="num">' + fmtUSD(r.tvl_usd) + '</td><td class="num">' + fmtUSD(r.mcap_usd) + '</td>' +
      '<td class="num">' + (r.mcap_tvl === null ? '—' : r.mcap_tvl.toFixed(2) + '×') + '</td><td class="num">' + fmtPct(r.change_7d) + '</td></tr>';
  }).join('');

  // ---- shareable views: #slug=…&chain=…&cat=…&set=…&sort=…&q=… ------------
  // A filtered view or a detail can be linked to, and the screenshots are taken this way.
  (function applyHash() {
    var h = window.location.hash.replace(/^#/, '');
    if (!h) return;
    var parts = h.split('&'), map = {};
    parts.forEach(function (kv) {
      var i = kv.indexOf('=');
      if (i > 0) map[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1));
    });
    ['q', 'chain', 'cat', 'mintvl', 'set', 'sort'].forEach(function (id) {
      var key = id === 'mintvl' ? 'mintvl' : id;
      if (map[key] !== undefined && $(id)) $(id).value = map[key];
    });
    if (map.slug) state._hashSlug = map.slug;
  })();

  syncSandbox();
  renderCurvePlot();
  renderLedger();
  renderBoard();
  renderCompare();
  if (state._hashSlug) renderDetail(state._hashSlug);
  else if (R.rows.length) renderDetail(R.rows[0].slug);
})();
