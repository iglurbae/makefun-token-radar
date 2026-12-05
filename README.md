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
| `dashboard/` | A static page (`index.html`, `app.css`, `app.js`) that renders the board: search, chain/category/TVL filters, sorting, a per-protocol detail view with the staged model breakdown, confidence band and farm plan, a band-distribution panel, a calibration & held-out validation panel, a two-protocol comparison, a model sandbox that re-ranks the board live under your own assumptions, CSV export of the current filter, and a live-token reference table. |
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
The run log states which base-multiple anchor was used (calibrated or fallback), the held-out
check's headline numbers, how the board's confidence bands distribute, the age-tier mix, and the
top five protocols by implied value.

## How the model works (radar-4)

A protocol counts as **pre-token** when its record carries no token at all — no market cap, no
CoinGecko id, no symbol. The board always covers every slug on the snapshot's watchlist (the
floor, never a ceiling) and adds the strongest pre-token protocols below that floor — the early
radar. Centralised exchanges and versioned pools (names ending in a release marker like `V3`)
are excluded from the early set, and protocols whose token already trades are shown separately
as the market's own reference values.

radar-4 rebuilds the valuation as a **staged pipeline** over extracted features. Each stage is a
small pure function with its own constants, so a reader can audit one signal at a time:

```
features  = extract(record)                      (age, tier, chain count, completeness, prior)
base      = tvl_usd × BASE_MULTIPLE              (calibrated, see below)
momentum  = 1 + 0.9 × tanh(change_7d / 60)
spike     = 0.96 if age < 180d and change_7d > 40%, else 1
maturity  = [0.55 + 0.45 × (1 − exp(−age_days / 540))] × tier(age)
breadth   = [1 + 0.03 × min(chains − 1, 5)] × concentration
scale     = (tvl_usd / $100M)^(0.92 − 1), clamped to [0.5, 2.0]
category  = a small prior per category (see CATEGORY_PRIOR in lib/model.ts)
implied   = max(1, round(base × momentum × spike × maturity × breadth × scale × category))
```

- **Base** anchors a pre-token launch against TVL. The multiple is **calibrated from the snapshot
  itself**: the median market-cap-to-TVL ratio of live-token protocols (TVL ≥ $10M), clamped to
  [0.12, 0.40]. If a snapshot carries fewer than five usable live protocols in the calibration
  half, the model falls back to the radar-2 anchor of 0.22 and says so in the output.
- **Momentum** passes the 7-day TVL change through a tanh squash, so one wild week can lift a
  protocol but never dominate the board.
- **Spike quality** (new in radar-4) discounts a young protocol whose TVL just jumped more than
  40% in a week by 4%: it has not yet survived the week after the jump. The discount is temporary
  by construction — the same protocol stops paying it at six months old, or when the jump cools.
- **Maturity** is an exponential survival curve multiplied by a discrete **age tier** (new in
  radar-4): nascent (<90 days, ×0.94), young (<1 year, ×0.98), established (<3 years, ×1.00),
  veteran (×1.03), unknown listing date (×0.99). The curve rewards each additional day less than
  the last; the tier adds the step the curve cannot express — crossing from "young" to
  "established" is a qualitative change in what a protocol has survived. An unknown listing date
  is scored as one year old on the curve and lands in the unknown tier.
- **Breadth net of concentration** (concentration new in radar-4): breadth credits distribution
  across chains, capped at five extra chains; concentration debits the opposite shape — a large
  protocol on a single chain carries all of its distribution risk on one network. The debit
  phases in linearly with TVL up to −8% at $500M, so a small single-chain protocol, which has
  not yet had the chance to expand, is barely touched.
- **TVL scale** (new in radar-4) is a log-scale dampener: live tokens do not price linearly
  against TVL — the market pays less per TVL dollar as TVL grows. At exponent 0.92 a $10B
  protocol's TVL counts about 31% less per dollar than a $100M protocol's, and a $1M protocol's
  about 45% more; the dampener is neutral at $100M and bounded to [0.5, 2.0] so it can never
  dominate the ranking.
- **Category prior** prices fee-bearing governance (lending, DEXs, derivatives) slightly richer
  than pass-through infrastructure (bridges, oracles).

The board's published breakdown (`board.json` → `model`) folds each radar-4 stage into the
nearest of the five classic fields — scale rides on the base multiple, the spike discount on
momentum, the tier on maturity, the concentration debit on breadth — so the five published
multipliers still multiply to the implied value. The dashboard data (`data.js`) additionally
carries every stage separately (`scale_multiplier`, `concentration_multiplier`, `tier_multiplier`,
`spike_multiplier`, `age_tier`, `band_width`), and the detail view renders each stage as its own
bar.

### Held-out validation

The live set is split deterministically by slug — even character-sum calibrates, odd validates —
so the base multiple is fitted on one half and tested on the other, which the fit never sees.
The full staged model is run over the validation half and compared with the market caps those
tokens actually trade at; the dashboard reports the median |log error| and the share of held-out
protocols landing within 2× and 3×. Log error is the honest metric for values spanning orders of
magnitude: a 2× miss costs the same whether the protocol is worth $2M or $2B. That panel is the
model's published error bar: it says how much trust the ranking deserves instead of asking for
trust on faith. Read it as follows: a median |log error| near 0.69 means the typical held-out
value lands within about 2× of the real market cap; the within-2× share is the fraction of
held-out protocols the model prices that closely.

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

- **Compare two protocols** — pick any two rows and see them stage by stage, with A÷B ratios and
  a verdict naming the single widest gap ("the widest single gap is maturity at 1.42×"). It
  answers the question a ranking alone cannot: *why* does one protocol outrank another?
- **Model sandbox** — every constant is a slider, including radar-4's scale exponent and
  concentration penalty. Set the exponent to 1.00 and the penalty to 0% to recover the radar-3
  shape and see which rows the new stages move. The board, detail, compare view and CSV export
  all recompute under the sandbox model, so nothing on the page goes stale.
- **CSV export** — exports exactly what the current filter shows, under the current sandbox
  model, with every stage multiplier and the band width as separate columns: the export is
  auditable offline, not just a list of names and values.

Every sort breaks ties by slug, the calibration split is a pure function of the slug, and every
derived figure is rounded at a fixed precision, so the same snapshot always produces
byte-identical output.

Each board row also carries a **farm plan**: seven steps (wallet hygiene, the category's core
action sized to the protocol's TVL, a second-chain or top-up step, a weekly cadence, a hold
window sized to the protocol's age, a safe-claim check, and a farm log), each with a cost and a
time. The plan is derived from the protocol's own record — category, chains, TVL, age, 7-day
change — and carries the protocol's own figures (its TVL tier, the share one position represents,
its actual chain names), never a hand-written list of names. A protocol whose TVL fell sharply
in the last week gets a split-entry variant instead of an all-at-once deposit.

## Limitations, stated plainly

- **TVL is the only size signal in the snapshot.** The model cannot see revenue, users, code
  quality, team, or tokenomics design — a protocol with inflated or mercenary TVL will be ranked
  as if the TVL were real. The scale dampener and concentration debit blunt the extremes; they
  do not detect fake TVL.
- **The calibration is only as good as the live set.** If a snapshot's live-token protocols are
  few, skewed, or priced in a mania or a crash, the fitted base multiple inherits that. The
  clamp to [0.12, 0.40] and the published held-out error bar exist precisely so a reader can
  see when the anchor is shaky.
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
lib/model.ts             the radar-4 staged model: features, stages, calibration, held-out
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
