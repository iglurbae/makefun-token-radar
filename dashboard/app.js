// Token Launch Radar dashboard: renders window.RADAR (data.js) with no network and no framework.
// The board, the detail view and the farm plans are all derived in the page from the snapshot
// figures, using the same model the entry program ran — the sandbox re-ranks live, and the detail
// view's multiplier bars are recomputed under the sandbox model too, so they never go stale.
// radar-3: the calibration + held-out validation panel renders from data.js, every row shows its
// confidence band, and the detail names the multiplier doing the most work for that protocol.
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
  // Compact band figures for the board table: whole millions, so the column stays narrow.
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

  // ---- header stats -------------------------------------------------------
  var totalTvl = R.rows.reduce(function (a, r) { return a + r.tvl_usd; }, 0);
  var totalImplied = R.rows.reduce(function (a, r) { return a + r.implied_value_usd; }, 0);
  $('headstats').innerHTML =
    '<div class="stat"><b>' + R.board_size + '</b><span>protocols ranked</span></div>' +
    '<div class="stat"><b>' + R.watchlist_size + '</b><span>watchlist</span></div>' +
    '<div class="stat"><b>' + R.early_size + '</b><span>early radar</span></div>' +
    '<div class="stat"><b>' + fmtUSD(totalTvl) + '</b><span>TVL covered</span></div>' +
    '<div class="stat"><b>' + fmtUSD(totalImplied) + '</b><span>implied value</span></div>';
  $('footline').textContent = 'Snapshot ' + R.as_of + ' · ' + R.source + ' · model ' + R.model_version + ' · every figure on this page is derived from that snapshot; nothing is fetched.';

  // ---- calibration + held-out validation ----------------------------------
  var C = R.calibration || {};
  var pctOr = function (v) { return v === null || v === undefined ? '—' : Math.round(v * 100) + '%'; };
  var numOr = function (v, d) { return v === null || v === undefined ? '—' : Number(v).toFixed(d); };
  $('vstats').innerHTML =
    '<div class="stat"><b>' + esc(C.method === 'calibrated' ? 'Calibrated' : 'Fallback') + '</b><span>base anchor</span></div>' +
    '<div class="stat"><b>×' + numOr(C.base_multiple, 4) + '</b><span>base multiple used</span></div>' +
    '<div class="stat"><b>' + (C.calibration_samples || 0) + '</b><span>live protocols fitted</span></div>' +
    '<div class="stat"><b>' + numOr(C.median_mcap_tvl, 3) + '×</b><span>median mcap/TVL (fit half)</span></div>' +
    '<div class="stat"><b>' + (C.validation_samples || 0) + '</b><span>held out (never fitted)</span></div>' +
    '<div class="stat"><b>' + numOr(C.validation_median_log_error, 3) + '</b><span>median |log error| held out</span></div>' +
    '<div class="stat"><b>' + pctOr(C.validation_within_2x) + '</b><span>held out within 2×</span></div>' +
    '<div class="stat"><b>' + pctOr(C.validation_within_3x) + '</b><span>held out within 3×</span></div>';

  // ---- filter options -----------------------------------------------------
  var chains = {}, cats = {};
  R.rows.forEach(function (r) {
    r.chains.forEach(function (c) { chains[c] = (chains[c] || 0) + 1; });
    if (r.category) cats[r.category] = (cats[r.category] || 0) + 1;
  });
  Object.keys(chains).sort().forEach(function (c) { $('chain').insertAdjacentHTML('beforeend', '<option value="' + esc(c) + '">' + esc(c) + ' (' + chains[c] + ')</option>'); });
  Object.keys(cats).sort().forEach(function (c) { $('cat').insertAdjacentHTML('beforeend', '<option value="' + esc(c) + '">' + esc(c) + ' (' + cats[c] + ')</option>'); });

  // ---- the model, mirrored from lib/model.ts ------------------------------
  var PRIOR = { 'lending': 1.08, 'dexs': 1.06, 'dex aggregator': 1.04, 'derivatives': 1.07, 'options': 1.05, 'yield aggregator': 1.03, 'yield': 1.02, 'cdp': 1.05, 'liquid staking': 0.98, 'liquid restaking': 1.0, 'restaking': 1.0, 'bridge': 0.94, 'canonical bridge': 0.92, 'oracle': 0.96, 'prediction market': 1.04, 'insurance': 0.97, 'rwa': 1.02, 'algo-stables': 0.95, 'stablecoin issuer': 1.0, 'curator': 1.03, 'leveraged farming': 1.01, 'cross chain': 0.97, 'services': 0.96, 'nft marketplace': 0.95, 'gaming': 0.94, 'privacy': 1.0 };
  function priorOf(cat) { return cat ? (PRIOR[String(cat).trim().toLowerCase()] || 1) : 1; }
  // The band half-width, mirrored from lib/model.ts: wider when the snapshot record is thin.
  function bandWidth(r) {
    var w = 0.25;
    if (!r.listed_at) w += 0.15;
    if (r.change_7d === null || r.change_7d === undefined) w += 0.15;
    if (r.chains.length <= 1) w += 0.1;
    return w;
  }
  // The full breakdown under model m, so the detail bars always match the ranked value.
  function partsOf(r, m) {
    var change = (r.change_7d === null || r.change_7d === undefined) ? 0 : r.change_7d;
    var momentum = 1 + m.momentum_weight * Math.tanh(change / m.momentum_scale);
    var age = (r.age_days === null || r.age_days === undefined) ? m.unknown_age_days : r.age_days;
    var maturity = m.maturity_floor + m.maturity_range * (1 - Math.exp(-Math.max(age, 0) / m.maturity_tau_days));
    var breadth = 1 + m.breadth_step * Math.min(Math.max(r.chains.length - 1, 0), m.breadth_max);
    var prior = priorOf(r.category);
    var implied = Math.max(1, Math.round(Math.max(0, r.tvl_usd) * m.base_multiple * momentum * maturity * breadth * prior));
    var w = bandWidth(r);
    return { implied: implied, low: Math.max(1, Math.round(implied * (1 - w))), high: Math.round(implied * (1 + w)), momentum: momentum, maturity: maturity, breadth: breadth, prior: prior };
  }

  // ---- farm plan, mirrored from lib/model.ts ------------------------------
  function capitalFor(tvl) { return tvl >= 5e9 ? 300 : tvl >= 1e9 ? 200 : tvl >= 1e8 ? 120 : tvl >= 2e7 ? 75 : 50; }
  function holdFor(age) { return age === null || age === undefined ? 45 : age < 180 ? 75 : age < 365 ? 60 : age < 730 ? 45 : 30; }
  function money(n) { return n >= 1e9 ? '$' + (n / 1e9).toFixed(1) + 'B' : n >= 1e6 ? '$' + (n / 1e6).toFixed(0) + 'M' : n >= 1e3 ? '$' + (n / 1e3).toFixed(0) + 'K' : '$' + Math.round(n); }
  function actionFor(r, capital, chain) {
    var c = (r.category || '').toLowerCase(), name = r.name;
    if (/lend|cdp|collateral/.test(c)) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ', then borrow a small amount against it so both sides of the market count your wallet.';
    if (/dex|yield|leveraged farm/.test(c)) return 'Provide $' + capital + ' of liquidity to ' + name + '’s deepest pool on ' + chain + ' and stake the LP position if the app offers a stake button.';
    if (/bridge|cross chain/.test(c)) return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ', then use the bridged funds in its app so the wallet reads as a user, not a passer-by.';
    if (/staking|restak/.test(c)) return 'Stake $' + capital + ' of the chain’s staking asset through ' + name + ', keep the receipt token, and delegate to an operator if the app asks for one.';
    if (/perpetual|derivative|option/.test(c)) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ', open one small hedged position, and close it after a few days so the volume is real.';
    if (/prediction/.test(c)) return 'Fund $' + capital + ' and place one or two small market positions on ' + name + ' in markets you actually understand.';
    if (/curator|allocator/.test(c)) return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the vault shares in the same wallet.';
    if (/stable/.test(c)) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + ' and hold the minted asset.';
    if (/rwa/.test(c)) return 'Mint $' + capital + ' of the protocol’s yield asset on ' + chain + ' and hold it through at least one yield distribution.';
    if (/insurance/.test(c)) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy active for its full term.';
    if (/oracle|service/.test(c)) return 'Use ' + name + '’s product once from your wallet on ' + chain + ' — register, stake or pay for the service — so the wallet appears in its user set.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and use the app’s core feature once so the position is active, not idle.';
  }
  function farmPlan(r) {
    var chain = r.chains.length ? r.chains[0] : 'its main chain';
    var capital = capitalFor(r.tvl_usd), hold = holdFor(r.age_days);
    var sharePct = r.tvl_usd > 0 ? (capital / r.tvl_usd) * 100 : 0;
    var shareText = sharePct >= 0.01 ? 'about ' + sharePct.toFixed(2) + '% of its ' + money(r.tvl_usd) + ' TVL' : 'a rounding error against its ' + money(r.tvl_usd) + ' TVL';
    var falling = r.change_7d !== null && r.change_7d !== undefined && r.change_7d <= -15;
    var ageText = (r.age_days === null || r.age_days === undefined) ? 'no listing date on record' : r.age_days < 365 ? 'listed ' + r.age_days + ' days ago' : 'listed ' + (r.age_days / 365).toFixed(1) + ' years ago';
    return [
      ['Use one dedicated wallet for this farm, funded only with what you plan to deploy, and keep its seed phrase offline. One wallet per protocol keeps every snapshot clean.', 'under $3 of gas for the first transaction', '5 minutes'],
      [actionFor(r, capital, chain) + ' At $' + capital + ' the position is ' + shareText + ' — big enough to register, small enough to unwind in one transaction.' + (falling ? ' TVL is down ' + Math.abs(r.change_7d).toFixed(0) + '% this week, so enter in two halves a week apart instead of all at once.' : ''), '$' + capital + ' of capital and about $' + (capital >= 150 ? 8 : 4) + ' of gas', '15 minutes to set up'],
      [r.chains.length > 1 ? 'Repeat a smaller version of the same action on a second chain ' + r.name + ' supports (' + r.chains[1] + '), so the wallet reads as a multi-chain user.' + (r.chains.length > 2 ? ' A third chain (' + r.chains[2] + ') is optional — two is enough to count.' : '') : 'Top the position up once in the second week, even by a small amount, so the wallet shows more than a single deposit.', 'about $3 of gas', '10 minutes'],
      ['Make one qualifying action each week — a deposit, a borrow, a swap, a vote or a claim — spread on different days, never in a burst.', 'about $2 of gas a week', '10 minutes a week'],
      ['Hold the position for at least ' + hold + ' days so the activity lands in more than one snapshot window, and do not withdraw everything the moment a points page appears. ' + r.name + ' was ' + ageText + ', so ' + hold + ' days is the window that matches its stage.', 'the $' + capital + ' stays in the position', hold + ' days'],
      ['Check the protocol’s own points or rewards page before you withdraw, and claim only from the link the protocol itself publishes. Never pay a fee to claim, and never sign from a link sent by a stranger.', 'no fee to check, and never pay to claim', '10 minutes'],
      ['Keep a farm log: wallet, chain, dates, amounts and transaction hashes. If a claim window opens you can prove the position in minutes, and you can unwind it the same way.', 'nothing but the log', '5 minutes']
    ];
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
      copy.implied_low_usd = parts.low;
      copy.implied_high_usd = parts.high;
      copy.momentum_multiplier = parts.momentum;
      copy.maturity_multiplier = parts.maturity;
      copy.breadth_multiplier = parts.breadth;
      copy.category_prior = parts.prior;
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
    if (sort === 'tvl') filtered.sort(function (a, b) { return b.tvl_usd - a.tvl_usd; });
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
        '<td class="num"><strong>' + fmtUSD(r.implied_value_usd) + '</strong></td>' +
        '<td class="num band">' + fmtBand(r.implied_low_usd) + '–' + fmtBand(r.implied_high_usd) + '</td></tr>';
    }).join('');
    document.querySelector('#board tbody').innerHTML = html || '<tr><td colspan="8" class="muted">No protocol matches these filters.</td></tr>';
    return res;
  }

  // ---- detail -------------------------------------------------------------
  function bar(label, mult, max) {
    var pct = Math.max(2, Math.min(100, (mult / max) * 100));
    return '<div class="barlbl"><span>' + label + '</span><span>×' + mult.toFixed(3) + '</span></div><div class="bar" role="img" aria-label="' + esc(label) + ' multiplier ' + mult.toFixed(3) + '"><i style="width:' + pct.toFixed(1) + '%"></i></div>';
  }
  // Which multiplier moves this protocol furthest from a neutral 1.0 — the one-sentence "why".
  function topDriver(r) {
    var drivers = [
      ['momentum (the 7-day TVL move)', r.momentum_multiplier],
      ['maturity (its age)', r.maturity_multiplier],
      ['chain breadth', r.breadth_multiplier],
      ['the category prior', r.category_prior]
    ];
    drivers.sort(function (a, b) { return Math.abs(Math.log(b[1])) - Math.abs(Math.log(a[1])); });
    var d = drivers[0];
    return 'The biggest mover here is ' + d[0] + ' at ×' + d[1].toFixed(3) + (d[1] >= 1 ? ' — it lifts the value above the plain TVL anchor.' : ' — it pulls the value below the plain TVL anchor.');
  }
  function renderDetail(slug) {
    var res = currentRows();
    var r = res.all.filter(function (x) { return x.slug === slug; })[0];
    if (!r) return;
    state.selected = slug;
    var base = r.tvl_usd * state.model.base_multiple;
    var steps = farmPlan(r).map(function (s) {
      return '<li>' + esc(s[0]) + '<br><span class="meta">Cost: ' + esc(s[1]) + ' · Time: ' + esc(s[2]) + '</span></li>';
    }).join('');
    $('detail').innerHTML =
      '<h2>' + esc(r.name) + (r.early ? '<span class="badge early">EARLY RADAR</span>' : '<span class="badge watch">WATCHLIST</span>') + '</h2>' +
      '<p class="slug">' + esc(r.slug) + ' · rank #' + r.rank + ' of ' + R.board_size + '</p>' +
      '<div class="big">' + fmtUSD(r.implied_value_usd) + '</div><p class="muted">implied value at launch, ' + R.model_version + ' model<br>band ' + fmtUSD(r.implied_low_usd) + ' – ' + fmtUSD(r.implied_high_usd) + ' (±' + Math.round(bandWidth(r) * 100) + '%)</p>' +
      '<dl class="kv">' +
      '<dt>TVL</dt><dd>' + fmtUSD(r.tvl_usd) + '</dd>' +
      '<dt>7-day change</dt><dd>' + fmtPct(r.change_7d) + '</dd>' +
      '<dt>Category</dt><dd>' + esc(r.category || '—') + '</dd>' +
      '<dt>Chains</dt><dd>' + esc(r.chains.join(', ') || '—') + '</dd>' +
      '<dt>Listed</dt><dd>' + esc(r.listed_at || '—') + ' (' + fmtAge(r.age_days) + ')</dd>' +
      '<dt>Base (TVL × ' + state.model.base_multiple + ')</dt><dd>' + fmtUSD(base) + '</dd></dl>' +
      '<h3>How the value is built</h3>' +
      bar('Momentum (7-day, tanh-squashed)', r.momentum_multiplier, 1.9) +
      bar('Maturity (age curve)', r.maturity_multiplier, 1.0) +
      bar('Chain breadth', r.breadth_multiplier, 1.15) +
      bar('Category prior', r.category_prior, 1.08) +
      '<p class="muted small">' + esc(topDriver(r)) + '</p>' +
      '<h3>Farm plan</h3><ol class="steps">' + steps + '</ol>' +
      '<button id="copyplan" class="btn ghost" type="button">Copy farm plan</button>';
    $('copyplan').addEventListener('click', function () {
      var text = r.name + ' (' + r.slug + ') — farm plan\n' + farmPlan(r).map(function (s, i) { return (i + 1) + '. ' + s[0] + ' Cost: ' + s[1] + '. Time: ' + s[2] + '.'; }).join('\n');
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
  // Rows are keyboard-operable: Enter or Space opens the same detail a click would.
  boardBody.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    var tr = ev.target.closest('tr[data-slug]');
    if (tr) { ev.preventDefault(); renderDetail(tr.getAttribute('data-slug')); }
  });

  // ---- sandbox ------------------------------------------------------------
  function syncSandbox() {
    var m = state.model;
    $('s-base').value = m.base_multiple; $('v-base').textContent = '×' + Number(m.base_multiple).toFixed(2);
    $('s-mom').value = m.momentum_weight; $('v-mom').textContent = Number(m.momentum_weight).toFixed(2);
    $('s-mat').value = m.maturity_floor; $('v-mat').textContent = Number(m.maturity_floor).toFixed(2);
    $('s-brd').value = m.breadth_step; $('v-brd').textContent = '+' + (m.breadth_step * 100).toFixed(0) + '%';
    $('formula').textContent = 'implied = TVL × ' + m.base_multiple + ' × (1 + ' + m.momentum_weight + '·tanh(change7d/' + m.momentum_scale + ')) × (' + m.maturity_floor + ' + ' + m.maturity_range + '·(1 − e^(−age/' + m.maturity_tau_days + '))) × (1 + ' + m.breadth_step + '·min(chains−1,' + m.breadth_max + ')) × categoryPrior';
  }
  function bindSlider(id, key) {
    $(id).addEventListener('input', function () { state.model[key] = Number(this.value); syncSandbox(); renderBoard(); if (state.selected) renderDetail(state.selected); });
  }
  bindSlider('s-base', 'base_multiple'); bindSlider('s-mom', 'momentum_weight');
  bindSlider('s-mat', 'maturity_floor'); bindSlider('s-brd', 'breadth_step');
  $('reset').addEventListener('click', function () { state.model = JSON.parse(JSON.stringify(R.model)); syncSandbox(); renderBoard(); if (state.selected) renderDetail(state.selected); });

  // ---- controls + CSV -----------------------------------------------------
  ['q', 'chain', 'cat', 'mintvl', 'set', 'sort'].forEach(function (id) {
    $(id).addEventListener('input', renderBoard);
    $(id).addEventListener('change', renderBoard);
  });
  $('csv').addEventListener('click', function () {
    var res = currentRows();
    var lines = ['rank,slug,name,category,chains,tvl_usd,change_7d,age_days,implied_value_usd,implied_low_usd,implied_high_usd,early'];
    res.shown.forEach(function (r) {
      lines.push([r.rank, r.slug, '"' + String(r.name).replace(/"/g, '""') + '"', '"' + String(r.category || '').replace(/"/g, '""') + '"', '"' + r.chains.join(';') + '"', r.tvl_usd, r.change_7d == null ? '' : r.change_7d, r.age_days == null ? '' : r.age_days, r.implied_value_usd, r.implied_low_usd, r.implied_high_usd, r.early ? 'early' : 'watchlist'].join(','));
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

  syncSandbox();
  renderBoard();
  if (R.rows.length) renderDetail(R.rows[0].slug);
})();
