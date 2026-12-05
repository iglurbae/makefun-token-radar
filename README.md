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
| `dashboard/` | A static page (`index.html`, `app.css`, `app.js`) that renders the board: search, chain/category/TVL filters, sorting, a per-protocol detail view with the model breakdown, confidence band and farm plan, a calibration & held-out validation panel, a model sandbox that re-ranks the board live under your own assumptions, CSV export, and a live-token reference table. |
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
The run log states which base-multiple anchor was used (calibrated or fallback) and the held-out
check's headline numbers.

## How the model works (radar-3)

A protocol counts as **pre-token** when its record carries no token at all — no market cap, no
CoinGecko id, no symbol. The board always covers every slug on the snapshot's watchlist (the
floor, never a ceiling) and adds the strongest pre-token protocols below that floor — the early
radar. Centralised exchanges and versioned pools (names ending in a release marker like `V3`)
are excluded from the early set, and protocols whose token already trades are shown separately
as the market's own reference values.

Implied value is built from five documented parts, all from the snapshot's figures:

```
base      = tvl_usd × BASE_MULTIPLE        (calibrated, see below)
momentum  = 1 + 0.9 × tanh(change_7d / 60)
maturity  = 0.55 + 0.45 × (1 − exp(−age_days / 540))
breadth   = 1 + 0.03 × min(chains − 1, 5)
category  = a small prior per category (see CATEGORY_PRIOR in lib/model.ts)
implied   = max(1, round(base × momentum × maturity × breadth × category))
```

- **Base** anchors a pre-token launch against TVL. In radar-3 the multiple is **calibrated from
  the snapshot itself**: the median market-cap-to-TVL ratio of live-token protocols (TVL ≥ $10M),
  clamped to [0.12, 0.40]. If a snapshot carries fewer than five usable live protocols, the model
  falls back to the radar-2 anchor of 0.22 and says so in the output.
- **Momentum** passes the 7-day TVL change through a tanh squash, so one wild week can lift a
  protocol but never dominate the board.
- **Maturity** is an exponential age curve: surviving two years proves more than launching last
  month, with diminishing returns. An unknown listing date is scored as one year old.
- **Breadth** credits distribution across chains, capped at five extra chains.
- **Category prior** prices fee-bearing governance (lending, DEXs, derivatives) slightly richer
  than pass-through infrastructure (bridges, oracles).

### Held-out validation

The live set is split deterministically by slug — even character-sum calibrates, odd validates —
so the base multiple is fitted on one half and tested on the other, which the fit never sees.
The full five-part model is run over the validation half and compared with the market caps those
tokens actually trade at; the dashboard reports the median |log error| and the share of held-out
protocols landing within 2× and 3×. That is the model's published error bar: it says how much
trust the ranking deserves instead of asking for trust on faith.

Every row also carries a **confidence band** in the dashboard data: ±25% for a complete record,
widening by 15 points for a missing listing date, 15 for a missing 7-day change, and 10 for a
single-chain record — a value built on missing inputs gets a wider error bar than one built on
full data.

Every sort breaks ties by slug, the calibration split is a pure function of the slug, and every
derived figure is rounded at a fixed precision, so the same snapshot always produces
byte-identical output. The dashboard's sandbox exposes the model's constants — move a slider and
the board re-ranks under your assumptions, with the detail view's multiplier bars recomputed to
match.

Each board row also carries a **farm plan**: seven steps (wallet hygiene, the category's core
action sized to the protocol's TVL, a second-chain or top-up step, a weekly cadence, a hold
window sized to the protocol's age, a safe-claim check, and a farm log), each with a cost and a
time. The plan is derived from the protocol's own record — category, chains, TVL, age, 7-day
change — and carries the protocol's own figures (its TVL tier, the share one position represents,
its actual chain names), never a hand-written list of names. A protocol whose TVL fell sharply
in the last week gets a split-entry variant instead of an all-at-once deposit.

## Layout

```
main.ts                  entry point: read snapshot, score, write outputs, dossier last
lib/model.ts             the radar-3 model: calibration, held-out check, board, farm plans
vendor/makefun-board.ts  the kit's dossier library, byte-for-byte (do not edit)
dashboard/               the static dashboard (no framework, no network)
screenshots/             board, detail and filtered views of the dashboard
```

## Risk, plainly

Implied value is a ranking device, not a price prediction. A pre-token protocol may never launch
a token, may launch one worth little, or may fail. Farming costs gas and locks capital; size
positions so a zero is survivable, keep one wallet per protocol, and never pay anyone to
“claim” an airdrop.
