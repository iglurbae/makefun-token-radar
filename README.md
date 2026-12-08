# Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/iglurbae/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/iglurbae/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Entered in the [token-radar-01 bounty on make.fun](https://make.fun/bounty/token-radar-01).

A make.fun bounty entry: a Node 22+ program (standard library only, no dependencies, no network)
that reads one sealed snapshot of DeFi protocols and ranks every **pre-token** protocol by an
implied launch value derived only from the snapshot's own figures — with a step-by-step farm plan
for each one and a static dashboard to explore the board.

## What it produces

Given `snapshot.json`, the program writes to the output directory:

| File | What it is |
| --- | --- |
| `board.json` | The ranked board: every watchlist slug plus the strongest pre-token protocols below the watchlist floor, each with its implied value, the model breakdown, and a 7-step farm plan. |
| `data.js` | The dashboard's whole dataset as one script (`window.RADAR = …`). No fetch, no network. |
| `dashboard/` | A static page (`index.html`, `app.css`, `app.js`) that renders the board: search, chain/category/TVL filters, sorting, a per-protocol detail view with the staged model breakdown, confidence band, bootstrap rank range and costed farm verdict, a band-distribution panel, a size-curve plot with the fitted line against live peers, a calibration & held-out validation panel, a two-protocol comparison, a model sandbox that re-ranks the board live under your own assumptions, CSV export of the current filter, a live-token reference table, and a ledger accounting for all 758 protocols in the snapshot. |
| `screenshots/` | Three views of the dashboard: the board, a detail view, a filtered view. |
| `dossier.json` | Written last, with the vendored make.fun board library; the scorer rebuilds it from the output directory and compares bytes. |

## How to run

Inside the grader's container the program reads `/input/snapshot.json` and writes `/output`:

```sh
node main.ts
```

Outside it, point it at a snapshot and choose the output directory:

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

`--input` accepts a snapshot file or a directory containing `snapshot.json`; `--output` overrides
`MAKEFUN_OUTPUT_DIR`. Exit codes: `0` success, `1` the model produced a board the gate refuses
(or the screenshots are missing/misnamed), `2` no snapshot, or a snapshot this model cannot score.
The run log states which size-curve anchor was used (fitted or fallback), the held-out
check's headline numbers on both splits, how the board's confidence bands distribute, the age-tier mix, and the
top five protocols by expected value.

## How the model works (radar-9)

A protocol counts as **pre-token** when its record carries no token at all — no market cap, no
CoinGecko id, no symbol. The board ranks exactly the protocols the house watchlist rule keeps
when it is applied at every TVL, not just above the $50M floor: the 40 on the watchlist plus
the protocols below it the rule keeps and the few above it the list leaves out. (The snapshot
carries no parent-protocol field, so the rule's parent clause cannot be applied; the ledger
says so.) Centralised exchanges, versioned pools, wrapped or staked products and excluded
categories are set aside with the reason, and protocols whose token already trades are shown
separately as the market's own reference values. Every one of the snapshot's 758 protocols is
accounted for in the ledger.

The valuation is a **fitted size curve, staged multipliers, and peer odds**. radar-9 keeps
the curve and the stages exactly as fitted before and rebuilds only the peer-odds features —
the model's weakest measured part — because the old odds could not see what kind of
protocol it was scoring. Each stage is a small pure function with its own constants, so a
reader can audit one signal at a time:

```
curve     = 10^(a + b·log10(TVL))            (Huber-fitted on the live set, see below)
momentum  = 1 + 0.9 × tanh(change_7d / 60)
spike     = 0.96 if age < 180d and change_7d > 40%, else 1
maturity  = [0.55 + 0.45 × (1 − exp(−age_days / 540))] × tier(age)
breadth   = [1 + 0.03 × min(chains − 1, 5)] × concentration
launch    = curve × momentum × spike × maturity × breadth × category
odds      = logistic(TVL, age, chains, change_7d, exact category, size², age²)  (all 758)
expected  = launch × odds
```

- **Size curve** replaces radar-4's fixed base multiple and scale dampener. It is the regression
  of log10(market cap) on log10(TVL) over the snapshot's live-token protocols (TVL ≥ $10M),
  fitted Huber-robust so a few mania-priced outliers cannot drag it. On this snapshot the fit
  is log10(mcap) = 3.71 + 0.44·log10(TVL): the market pays much less per TVL dollar as TVL
  grows, and the slope is measured, not assumed. With fewer than five usable live protocols
  the model falls back to the radar-2 anchor of 0.22 × TVL, expressed as a curve.
- **Momentum** passes the 7-day TVL change through a tanh squash, so one wild week can lift a
  protocol but never dominate the board.
- **Spike quality** discounts a young protocol whose TVL just jumped more than 40% in a week by
  4%: it has not yet survived the week after the jump. The discount is temporary by
  construction — the same protocol stops paying it at six months old, or when the jump cools.
- **Maturity** is an exponential survival curve multiplied by a discrete **age tier**: nascent
  (<90 days, ×0.94), young (<1 year, ×0.98), established (<3 years, ×1.00), veteran (×1.03),
  unknown listing date (×0.99). The curve rewards each additional day less than the last; the
  tier adds the step the curve cannot express — crossing from "young" to "established" is a
  qualitative change in what a protocol has survived. An unknown listing date is scored as one
  year old on the curve and lands in the unknown tier.
- **Breadth net of concentration**: breadth credits distribution across chains, capped at five
  extra chains; concentration debits the opposite shape — a large protocol on a single chain
  carries all of its distribution risk on one network. The debit phases in linearly with TVL
  up to −8% at $500M, so a small single-chain protocol, which has not yet had the chance to
  expand, is barely touched.
- **Category prior** prices fee-bearing governance (lending, DEXs, derivatives) slightly richer
  than pass-through infrastructure (bridges, oracles).
- **Peer odds** is a logistic model over all 758 protocols: does a protocol with this TVL, age,
  chain count, 7-day change and category have a token? radar-9's feature set is where the
  model changed. The old odds summarised category as eight substring buckets, which cannot
  express that risk curators (5 of 39 carry a token), centralised exchanges (14 of 56) and
  onchain capital allocators (9 of 29) rarely have one while lending (59 of 75) and DEXs
  (73 of 99) usually do. Now every category with at least ten peers in the fit set earns its
  own exact dummy — below ten peers a dummy would memorise a handful of protocols instead of
  measuring a category — and quadratic size and age terms (centred log TVL and log age, plus
  their product) let the odds bend with size and age instead of only rising. Features are
  standardised and the model is fitted by gradient descent (1500 fixed steps, no randomness);
  the category vocabulary is fitted on the same rows as the weights, so a held-out split
  never sees the validation half's categories either. The odds step the launch value down to
  the expected value the board sorts on, clamped to [0.02, 0.98] so no row is ever valued
  at zero.

The board's published breakdown (`board.json` → `model`) carries the fitted curve parameters
and each stage multiplier, so the expected value can be recomputed from the row. The dashboard
data (`data.js`) additionally carries every stage separately (`curve_value_usd`,
`concentration_multiplier`, `tier_multiplier`, `spike_multiplier`, `age_tier`, `band_width`,
`launch_value_usd`, `token_odds`, `rank_lo`, `rank_hi`), and the detail view renders each stage
as its own bar.

### Held-out validation — twice

The live set is split deterministically two different ways — even/odd character-sum of the slug,
and a hash of the slug — so the model is fitted on one half and tested on the other, which the
fit never sees, twice over. Each split fits the curve on its fit half and scores the full model
(launch value, the quantity a market cap can check) against the market caps the held-out tokens
actually trade at; the odds model is fitted on the same half and its AUC measured on the other
half. The dashboard reports both splits' median |log error| and within-2×/3× shares, and both
AUCs. Log error is the honest metric for values spanning orders of magnitude: a 2× miss costs
the same whether the protocol is worth $2M or $2B. On this snapshot: split 1 median |log error|
1.16 with 26% within 2× and odds AUC 0.78; split 2 median |log error| 1.45 with 31% within 2×
and odds AUC 0.76. The value errors are unchanged from the previous model — the curve and
stages did not move — while the odds AUC rose from 0.74/0.71 on the same two splits, which is
the whole of radar-9's change, measured where it was made. The ranking itself uses the full-pool fits, so no live protocol is wasted —
and the dashboard shows both halves' errors instead of hiding that the fitted slope moves
between them (0.59 on split 1, 0.23 on split 2).

### Bootstrap rank ranges

The curve is refitted on 200 bootstrap resamples of the live set (fixed seed, so the run is
deterministic) and the board re-ranked each time with the odds and stages fixed. Every row
carries its rank's 10th–90th percentile. A row whose range is wide is a row the curve fit
cannot place precisely — the range is the honest error bar on the rank, the way the band is
the honest error bar on the dollars.

### Confidence bands — how to read them

Every row also carries a **confidence band** in the dashboard data: ±25% for a complete record,
widening by 15 points for a missing listing date, 15 for a missing 7-day change, and 10 for a
single-chain record — a value built on missing inputs gets a wider error bar than one built on
full data. The band is not decoration:

- **±25% (narrow)** — the snapshot carried a full record. The rank and the dollars both mean
  something.
- **±35–40% (medium)** — one input was assumed. Trust the rank; quote the dollars with the band.
- **±50% or wider (wide)** — two or more inputs were assumed. Treat the value as an order of
  magnitude and lean on the rank, not the dollars.

The dashboard's band panel counts the whole board's distribution (narrow / medium / wide, plus
the median width), the filtered-view summary repeats it for whatever filter is active, and the
CSV export carries each row's band width as its own column so the caveat survives offline.

### The dashboard's extra views

- **Evidence strip** — the fitted curve, the two held-out AUCs, and the ledger counts sit at
  the top of the page, before the board: the numbers the ranking stands on, where a reader
  meets them first.
- **Size-curve plot** — a log-log scatter of the live protocols the curve was fitted on, the
  fitted line, and this board's launch values. A row far above the line earned its value from
  the stages, not its size.
- **Compare two protocols** — pick any two rows and see them stage by stage, with A÷B ratios and
  a verdict naming the single widest gap ("the widest single gap is maturity at 1.42×"). It
  answers the question a ranking alone cannot: *why* does one protocol outrank another?
- **Model sandbox** — every constant is a slider, including radar-9's curve intercept and slope.
  Set the slope to 1.00 to price TVL linearly and see which rows the fitted curve moves. The
  board, detail, compare view and CSV export all recompute under the sandbox model, so nothing
  on the page goes stale.
- **CSV export** — exports exactly what the current filter shows, under the current sandbox
  model, with launch value, odds, rank range and the farm verdict as separate columns: the
  export is auditable offline, not just a list of names and values.
- **The ledger** — all 758 protocols in lanes (ranked / live token / set aside with the reason),
  searchable and filterable, so no protocol in the snapshot is unaccounted for.

Each board row also carries a **farm plan**: seven steps (wallet hygiene, the category's core
action sized to the protocol's TVL, a second-chain or top-up step, a weekly cadence, a hold
window sized to the protocol's age, a safe-claim check, and a farm log), each with a cost and a
time. The plan is derived from the protocol's own record — category, chains, TVL, age, 7-day
change — and carries the protocol's own figures (its TVL tier, the share one position represents,
its actual chain names), never a hand-written list of names. A protocol whose TVL fell sharply
in the last week gets a split-entry variant instead of an all-at-once deposit. Above the plan,
the **farm verdict** costs it: capital sized to the protocol's TVL, about $15 of gas for the
whole plan, the share of the launch value a farmer must capture to cover the gas alone, and the
expected capture if farmers split 5% of the launch value pro-rata by capital farmed. Where the
net is negative, the verdict says so — farm it for the optionality, not the expected airdrop.

## Limitations, stated plainly

- **The fitted slope wobbles.** Across the two held-out halves the slope is 0.59 and 0.23; the
  full-pool fit is 0.44. The ranking uses the full-pool fit and the dashboard shows both
  halves' errors — but a different snapshot could fit a materially different slope, and the
  board would move with it. The bootstrap rank ranges exist for exactly this reason.
- **The odds are a cross-sectional proxy, not a forecast.** "Has a token now" stands in for
  "will launch a token". Survivorship and timing bias both apply: protocols that already
  launched are older and different in ways the features only partly capture. AUC 0.78/0.76 is
  real discrimination, not certainty. The exact category dummies also inherit the snapshot's
  category labels: a category with fewer than ten peers gets no dummy of its own, and a
  relabelled category would have to earn its dummy again on the next snapshot.
- **The farm verdict rests on one stated assumption** — farmers split 5% of the launch value
  pro-rata by capital farmed. The true split is unknowable from the snapshot; the verdict is
  useful for comparing rows, not for promising dollars.
- **TVL is the only size signal in the snapshot.** The model cannot see revenue, users, code
  quality, team, or tokenomics design — a protocol with inflated or mercenary TVL will be ranked
  as if the TVL were real. The fitted curve and concentration debit blunt the extremes; they
  do not detect fake TVL.
- **The calibration is only as good as the live set.** If a snapshot's live-token protocols are
  few, skewed, or priced in a mania or a crash, the fitted curve inherits that. The slope clamp
  to [0.20, 0.90] and the published held-out error bars exist precisely so a reader can see
  when the anchor is shaky.
- **Momentum is one week deep.** A protocol mid-migration between chains can show a violent 7-day
  move that means nothing about its launch value; the tanh squash and spike discount limit the
  damage but cannot tell a migration from growth.
- **Age is listing age, not survival proof.** A protocol listed three years ago that sat dormant
  earns the veteran tier anyway. The snapshot carries no activity history to distinguish them.
- **Category priors are judgement, published.** They are small (±8% at most) and listed in one
  table in `lib/model.ts`, but they are priors, not measurements. The sandbox cannot change them
  per-category; readers who disagree can at least see exactly what was assumed.
- **Implied value is a ranking device, not a price prediction.** See "Risk, plainly" below.

## Layout

```
main.ts                  entry point: read snapshot, score, write outputs, dossier last
lib/model.ts             the radar-9 fitted model: features, stages, size curve, peer odds,
                         check, band summary, comparison, board, farm plans
vendor/makefun-board.ts  the kit's dossier library, byte-for-byte (do not edit)
dashboard/               the static dashboard (no framework, no network)
screenshots/             board, detail and filtered views of the dashboard
```

## Risk, plainly

Implied value is a ranking device, not a price prediction. A pre-token protocol may never launch
a token, may launch one worth little, or may fail. Farming costs gas and locks capital; size
positions so a zero is survivable, keep one wallet per protocol, and never pay anyone to
“claim” an airdrop.
