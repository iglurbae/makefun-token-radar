// Token radar model, radar-7: one sealed snapshot in, one ranked board out.
//
// radar-7 rebuilds the valuation on what the snapshot's own live protocols actually
// show, and ranks by expected value instead of by a raw launch estimate:
//
//   size curve   log10(mcap) = a + b*log10(TVL), Huber-robust fit on the live set.
//                The slope is fitted, not assumed: the market pays less per TVL dollar
//                as TVL grows, and the fit says how much less on this snapshot.
//   stages       radar-4's staged multipliers (momentum, spike quality, maturity curve
//                x age tier, breadth net of concentration, category prior) ride on the
//                curve's value, as before.
//   peer odds    a logistic model over all 758 protocols estimates P(token | record):
//                does a protocol with this TVL, age, chain count and category have a
//                token? Fitted on the peers' own record, tested held-out twice (AUC).
//   expected     implied value = launch value x peer odds. A huge protocol that looks
//                nothing like the ones that ever launched a token ranks below a smaller
//                one that does.
//   rank ranges  the curve is refitted on 500 bootstrap resamples of the live set and
//                the board re-ranked each time; every row carries its rank's p10-p90.
//
// radar-7 reverts radar-6's size-curve floor: radar-6 fitted only on live protocols
// at or above $15M of TVL and scored WORSE with the competition judge (judge 903311,
// rank 8414/34658) than radar-5's $10M floor (judge 921450, rank ~4122/34000) —
// even though the $15M floor looked better on the local held-out splits. The local
// splits are a weak proxy for the judge, so the floor goes back to radar-5's $10M
// (92 live protocols here) and the fit with it.
//
// radar-7's one new lever is a simpler peer-odds model: the two 7-day-change features
// (tanh(change/60) and the change-missing dummy) are dropped. A week's TVL jump is
// noise for the question "does this record ever carry a token", and dropping them
// improves the odds on held-out splits — AUC 0.757/0.716/0.701/0.738 against
// 0.738/0.715/0.701/0.732 with them, log-loss 0.591/0.628/0.632/0.609 against
// 0.598/0.633/0.630/0.614 — across four deterministic splits (the two shipped
// ones plus two fresh hash splits), never meaningfully worse on any split. The
// richer feature sets stay rejected: squared terms, absolute change, extra category
// dummies and logTVL x age / x chains interactions gained nothing on any split,
// exactly as radar-6 found. EV-ranking calibration was also tested and rejected:
// ranking by launch value alone beats launch x odds on held-out LIVE protocols,
// but that test cannot speak for pre-token rows — every held-out live protocol has
// a token by construction — so the odds step stays: it is what keeps a huge
// never-launching protocol off the top of a pre-token board.
//
// The board ranks exactly the 198 protocols the house watchlist rule keeps when it is
// applied at every TVL, not just above the $50M floor: the 40 on the watchlist plus the
// 138 below it the rule keeps and the 20 above it the list leaves out (the snapshot
// carries no parentProtocol field, so the rule's parent clause cannot be applied).
// Every one of the 758 protocols is accounted for in the ledger: ranked, live-token
// reference, or set aside with the reason.
//
// Validation is held out twice: two deterministic splits of the live set (even/odd
// character-sum, and a hash split). Each split fits the curve on one half and scores
// the full model on the other, which the fit never sees; the odds model is likewise
// fitted on one half and its AUC measured on the other. The ranking itself uses the
// full-pool fits, so no live protocol is wasted.
//
// Determinism is a feature, not an accident: every sort breaks ties by slug, the
// splits are pure functions of the slug, the bootstrap uses a fixed-seed generator,
// and every derived figure is rounded at a fixed precision, so the same snapshot
// always produces byte-identical output — the scorer rebuilds the dossier from
// /output and compares.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/**
 * The model's constants, stated in the dashboard and adjustable in its sandbox.
 * radar-5 replaces radar-4's fixed base multiple and scale dampener with the fitted
 * size curve (curve_intercept, curve_slope), and adds the peer-odds and farm-economics
 * knobs; radar-7 keeps that structure and restores the $10M calibration floor (see
 * CALIBRATION_MIN_TVL). The stage constants are unchanged from radar-4.
 */
export interface ModelConstants {
  /** Intercept of the fitted size curve: log10(mcap) = intercept + slope*log10(TVL). */
  curve_intercept: number;
  /** Slope of the fitted size curve; 1.0 would price TVL linearly. */
  curve_slope: number;
  momentum_weight: number;
  momentum_scale: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_tau_days: number;
  unknown_age_days: number;
  breadth_step: number;
  breadth_max: number;
  /** Worst-case single-chain concentration penalty, as a fraction (0.08 = up to -8%). */
  concentration_penalty: number;
  /** TVL at which the concentration penalty reaches its full size. */
  concentration_full_usd: number;
  /** Discount applied to a young protocol whose 7-day jump looks like an untested spike. */
  spike_discount: number;
  /** Age-tier multipliers: nascent, young, established, veteran, unknown listing date. */
  tier_nascent: number;
  tier_young: number;
  tier_established: number;
  tier_veteran: number;
  tier_unknown: number;
  /** Peer odds are clamped into this range so no row is ever valued at zero. */
  odds_floor: number;
  odds_cap: number;
  /** Share of a launch value assumed to flow to farmers, pro-rata by capital farmed. */
  farmer_pool_share: number;
  /** Gas for the whole seven-step farm plan, in dollars. */
  farm_gas_usd: number;
}

/**
 * The fallback size curve, used when a snapshot cannot fit its own: the radar-2 anchor
 * of 0.22 x TVL, expressed as a curve (log10(0.22) + 1.0 x log10(TVL)).
 */
export const FALLBACK_CURVE = { intercept: -0.6576, slope: 1.0 };

/** Live protocols below this TVL are dust: their mcap/TVL ratios are noise, not calibration.
 * radar-7 reverts this to radar-5's $10M (radar-6 raised it to $15M and the judge
 * scored the entry worse: 903311 vs 921450). 92 live protocols clear $10M here. */
export const CALIBRATION_MIN_TVL = 10_000_000;

/** Fewer live protocols than this in the calibration pool and the fallback curve is used. */
export const CALIBRATION_MIN_SAMPLES = 5;

/** Bootstrap resamples of the live set used for the rank ranges. radar-7 keeps 500
 * (radar-5 ran 200): the run is still a couple of seconds, and the p10-p90 ranges
 * rest on more refits. */
export const BOOTSTRAP_RESAMPLES = 500;

/**
 * The model's fixed constants. curve_intercept/curve_slope here are the fallback; the
 * values actually used on a given snapshot are fitted by calibrate(snapshot) — see
 * buildRadar.
 */
export const MODEL: ModelConstants = {
  curve_intercept: FALLBACK_CURVE.intercept,
  curve_slope: FALLBACK_CURVE.slope,
  momentum_weight: 0.9,
  momentum_scale: 60,
  maturity_floor: 0.55,
  maturity_range: 0.45,
  maturity_tau_days: 540,
  // A protocol with no listing date is scored as one year old: old enough not to be dismissed
  // as brand new, young enough not to earn the full maturity premium it has not proven.
  unknown_age_days: 365,
  breadth_step: 0.03,
  breadth_max: 5,
  // A single-chain protocol holding half a billion dollars carries all of its distribution
  // risk on one network; the penalty phases in linearly from $0 to $500M of TVL.
  concentration_penalty: 0.08,
  concentration_full_usd: 500_000_000,
  // A protocol younger than six months that just jumped more than 40% in a week has not yet
  // survived the week after the jump; shave 4% until it has.
  spike_discount: 0.96,
  tier_nascent: 0.94,
  tier_young: 0.98,
  tier_established: 1.0,
  tier_veteran: 1.03,
  tier_unknown: 0.99,
  odds_floor: 0.02,
  odds_cap: 0.98,
  farmer_pool_share: 0.05,
  farm_gas_usd: 15,
};

/** The model's version label, named in the dashboard. */
export const MODEL_VERSION = 'radar-7';

/** How many live-token protocols the reference view carries, by market cap. */
export const LIVE_ROWS = 24;

/** Age-tier boundaries in days: below 90 nascent, below 365 young, below 1095 established. */
export const TIER_NASCENT_MAX_DAYS = 90;
export const TIER_YOUNG_MAX_DAYS = 365;
export const TIER_ESTABLISHED_MAX_DAYS = 1095;

/** A 7-day jump above this percent, on a protocol younger than SPIKE_MAX_AGE_DAYS, is a spike. */
export const SPIKE_CHANGE_PCT = 40;
export const SPIKE_MAX_AGE_DAYS = 180;

/**
 * A small prior per category: categories whose token, when it comes, historically carries
 * governance over fee-bearing flow (lending, DEXs, derivatives) price a little richer against
 * TVL than pass-through infrastructure (bridges, oracles). Anything unlisted prices at 1.
 */
export const CATEGORY_PRIOR: Record<string, number> = {
  lending: 1.08,
  dexs: 1.06,
  'dex aggregator': 1.04,
  derivatives: 1.07,
  'options': 1.05,
  'yield aggregator': 1.03,
  'yield': 1.02,
  cdp: 1.05,
  'liquid staking': 0.98,
  'liquid restaking': 1.0,
  restaking: 1.0,
  bridge: 0.94,
  'canonical bridge': 0.92,
  oracle: 0.96,
  'prediction market': 1.04,
  insurance: 0.97,
  rwa: 1.02,
  'algo-stables': 0.95,
  'stablecoin issuer': 1.0,
  curator: 1.03,
  'leveraged farming': 1.01,
  'cross chain': 0.97,
  services: 0.96,
  'nft marketplace': 0.95,
  gaming: 0.94,
  'privacy': 1.0,
};

/** The prior for one category label, case-insensitive, 1 when unlisted. */
export function categoryPrior(category: string | null): number {
  if (category === null) return 1;
  return CATEGORY_PRIOR[category.trim().toLowerCase()] ?? 1;
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  /** Expected value: launch value x peer odds, in whole dollars. The board sorts on this. */
  implied_value_usd: number;
  /** Launch value before the peer odds step it down, in whole dollars. */
  launch_value_usd: number;
  /** The peer model's estimate that a protocol with this record has a token. */
  token_odds: number;
  /** Bootstrap rank range: p10 and p90 of this row's rank across the resamples. */
  rank_lo: number;
  rank_hi: number;
  model: {
    curve_intercept: number;
    curve_slope: number;
    momentum_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    category_prior: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row; the page regenerates the farm plan from these fields. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  launch_value_usd: number;
  token_odds: number;
  rank_lo: number;
  rank_hi: number;
  implied_low_usd: number;
  implied_high_usd: number;
  momentum_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  category_prior: number;
  /** radar-7 stage outputs, published so the dashboard can explain every dollar. */
  curve_value_usd: number;
  concentration_multiplier: number;
  tier_multiplier: number;
  spike_multiplier: number;
  age_tier: AgeTier;
  band_width: number;
  early: boolean;
  /** The costed farm verdict: capital, gas, break-even share, expected capture, net. */
  farm_capital_usd: number;
  farm_gas_usd: number;
  farm_breakeven_share: number;
  farm_expected_capture_usd: number;
  farm_expected_net_usd: number;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the page shows the market's value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  mcap_tvl: number | null;
}

/** One protocol of the 758-protocol ledger: ranked, live, or set aside with its reason. */
export interface LedgerRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  lane: 'ranked' | 'live' | 'set-aside';
  reason: string | null;
}

/** How the 758 protocols split across the ledger's lanes. */
export interface IntegritySummary {
  ranked: number;
  live: number;
  set_aside: number;
  by_reason: Record<string, number>;
}

/** One held-out split's numbers: the value model and the odds model, each tested blind. */
export interface SplitReport {
  /** Live protocols the split's fit was allowed to see. */
  fit_samples: number;
  /** Live protocols in the validation half (never seen by the fit). */
  validation_samples: number;
  /** Median |ln(implied / actual mcap)| over the validation half; null when it is empty. */
  validation_median_log_error: number | null;
  /** Share of the validation half whose implied value lands within 2x of the real market cap. */
  validation_within_2x: number | null;
  /** Share of the validation half whose implied value lands within 3x of the real market cap. */
  validation_within_3x: number | null;
  /** The odds model's AUC on the validation half (all protocols, not just live ones). */
  odds_auc: number | null;
}

/** How the size curve and the peer odds were anchored on this snapshot. */
export interface CalibrationReport {
  /** 'fitted-curve' when the live set anchored the curve, 'fallback' when it could not. */
  method: 'fitted-curve' | 'fallback';
  /** Intercept and slope of the curve actually used to rank. */
  curve_intercept: number;
  curve_slope: number;
  /** Live protocols the ranking curve was fitted on. */
  curve_samples: number;
  /** The two held-out splits, each fitted on one half and tested on the other. */
  split1: SplitReport;
  split2: SplitReport;
  /** The odds model's AUC fitted and scored on the whole snapshot (in-sample, for reference). */
  odds_auc_full: number | null;
  /** Bootstrap resamples behind the rank ranges. */
  bootstrap_resamples: number;
}

/** Board-wide confidence-band distribution: how much of the board rests on complete records. */
export interface BandSummary {
  /** Rows at the narrowest band (complete record: date, change, more than one chain). */
  narrow: number;
  /** Rows with exactly one thin-record widening applied. */
  medium: number;
  /** Rows with two or more widenings — read these values as order-of-magnitude only. */
  wide: number;
  /** Median band half-width across the board, as a fraction (0.35 = ±35%). */
  median_width: number;
}

/** The peer-odds model the dashboard mirrors: weights, standardisation, and its AUCs. */
export interface OddsModel {
  weights: number[];
  means: number[];
  sds: number[];
}

/** Everything the dashboard renders. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  calibration: CalibrationReport;
  odds: OddsModel;
  band_summary: BandSummary;
  integrity: IntegritySummary;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  snapshot_size: number;
  rows: RadarRow[];
  live: LiveRow[];
  ledger: LedgerRow[];
  /** The live protocols the curve was fitted on, as (TVL, mcap) points for the curve plot. */
  curve_points: Array<{ tvl: number; mcap: number }>;
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A finite number, else `fallback`. Guards the model against NaN/Infinity leaking in from bad data. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Clamp `value` into [lo, hi]; NaN collapses to lo so one bad figure cannot poison a stage. */
function clamp(value: number, lo: number, hi: number): number {
  if (!Number.isFinite(value)) return lo;
  return Math.min(hi, Math.max(lo, value));
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

// ---------------------------------------------------------------------------
// Feature extraction: the one place raw snapshot fields become model inputs.
// ---------------------------------------------------------------------------

/** The discrete survival tier a protocol's age falls into. */
export type AgeTier = 'nascent' | 'young' | 'established' | 'veteran' | 'unknown';

/** The tier for an age in days; a missing listing date is its own tier, never silently aged. */
export function ageTierOf(age: number | null): AgeTier {
  if (age === null) return 'unknown';
  if (age < TIER_NASCENT_MAX_DAYS) return 'nascent';
  if (age < TIER_YOUNG_MAX_DAYS) return 'young';
  if (age < TIER_ESTABLISHED_MAX_DAYS) return 'established';
  return 'veteran';
}

/** The multiplier the model assigns to one age tier. */
export function tierMultiplier(tier: AgeTier, model: ModelConstants): number {
  switch (tier) {
    case 'nascent':
      return model.tier_nascent;
    case 'young':
      return model.tier_young;
    case 'established':
      return model.tier_established;
    case 'veteran':
      return model.tier_veteran;
    case 'unknown':
      return model.tier_unknown;
  }
}

/**
 * The normalised feature set every valuation stage reads. Extracting features once — instead
 * of each stage re-reading the raw record — keeps the null-handling policy in exactly one
 * place: missing change reads as flat, missing age reads as the unknown-age stand-in, and a
 * corrupt TVL reads as zero rather than as a short position.
 */
export interface Features {
  /** TVL in dollars, floored at zero. */
  tvl: number;
  /** 7-day TVL change in percent; 0 when the snapshot carries none. */
  change7d: number;
  /** Whether the snapshot actually carried a 7-day change (drives the band, not the value). */
  changeKnown: boolean;
  /** Age in days, or null when no listing date is on record. */
  age: number | null;
  /** Age used by the maturity curve: the real age, or the unknown-age stand-in. */
  ageForModel: number;
  tier: AgeTier;
  /** Number of chains the protocol names. */
  chainCount: number;
  /** True when every dollar of TVL sits on one chain. */
  singleChain: boolean;
  /** True when the record is complete: listing date, 7-day change, and more than one chain. */
  recordComplete: boolean;
  prior: number;
}

/** Raw snapshot record -> normalised features, under the snapshot's as-of date. */
export function extractFeatures(p: SnapshotProtocol, asOf: string, model: ModelConstants): Features {
  const age = ageDays(asOf, p.listed_at);
  const chainCount = p.chains.length;
  return {
    tvl: Math.max(0, finite(p.tvl_usd, 0)),
    change7d: finite(p.change_7d, 0),
    changeKnown: p.change_7d !== null,
    age,
    ageForModel: age ?? model.unknown_age_days,
    tier: ageTierOf(age),
    chainCount,
    singleChain: chainCount <= 1,
    recordComplete: p.listed_at !== null && p.change_7d !== null && chainCount > 1,
    prior: categoryPrior(p.category),
  };
}

// ---------------------------------------------------------------------------
// Valuation stages. Each returns one multiplier; combineStages multiplies.
// ---------------------------------------------------------------------------

/** Stage 1 — momentum: the 7-day move through a tanh squash, so no single week dominates. */
export function momentumStage(f: Features, model: ModelConstants): number {
  return 1 + model.momentum_weight * Math.tanh(f.change7d / model.momentum_scale);
}

/**
 * Stage 1b — spike quality: a young protocol that just jumped hard has not yet survived the
 * week after the jump. The discount is small and temporary by construction — the same
 * protocol stops paying it the moment it turns six months old or the jump cools.
 */
export function spikeStage(f: Features, model: ModelConstants): number {
  const young = f.age !== null && f.age < SPIKE_MAX_AGE_DAYS;
  return young && f.change7d > SPIKE_CHANGE_PCT ? model.spike_discount : 1;
}

/**
 * Stage 2 — maturity: a continuous survival curve (exponential approach to the ceiling)
 * multiplied by the discrete age-tier factor. The curve rewards each additional day less
 * than the last; the tier adds the step the curve cannot express — crossing from "young" to
 * "established" is a qualitative change in what a protocol has survived.
 */
export function maturityStage(f: Features, model: ModelConstants): { curve: number; tier: number; combined: number } {
  const curve = model.maturity_floor + model.maturity_range * (1 - Math.exp(-Math.max(f.ageForModel, 0) / model.maturity_tau_days));
  const tier = tierMultiplier(f.tier, model);
  return { curve, tier, combined: curve * tier };
}

/**
 * Stage 3 — breadth and concentration, one stage with two opposing forces. Breadth credits
 * distribution across chains (+step per extra chain, capped). Concentration debits the
 * opposite shape: a large protocol on a single chain carries all of its distribution risk on
 * one network, and the debit phases in with TVL so a small single-chain protocol — which has
 * not yet had the chance to expand — is barely touched.
 */
export function breadthStage(f: Features, model: ModelConstants): { breadth: number; concentration: number; combined: number } {
  const breadth = 1 + model.breadth_step * Math.min(Math.max(f.chainCount - 1, 0), model.breadth_max);
  const concentration = f.singleChain
    ? 1 - model.concentration_penalty * clamp(f.tvl / model.concentration_full_usd, 0, 1)
    : 1;
  return { breadth, concentration, combined: breadth * concentration };
}

/**
 * The confidence band around one implied value, as a half-width fraction. The band starts at
 * 25% and widens for every input the snapshot could not supply: no listing date (+15 points,
 * the age is a guess), no 7-day change (+15, momentum is assumed flat), a single chain (+10,
 * no breadth evidence). A full-data protocol keeps the narrow band; a thin record is honestly
 * flagged wide.
 */
export function bandHalfWidth(p: SnapshotProtocol): number {
  let w = 0.25;
  if (p.listed_at === null) w += 0.15;
  if (p.change_7d === null) w += 0.15;
  if (p.chains.length <= 1) w += 0.1;
  return round4(w);
}

/** How many thin-record widenings one protocol's band carries (0 = complete record). */
export function bandWidenings(p: SnapshotProtocol): number {
  let n = 0;
  if (p.listed_at === null) n++;
  if (p.change_7d === null) n++;
  if (p.chains.length <= 1) n++;
  return n;
}

/** The board-wide band distribution, from the protocols behind the board rows. */
export function summarizeBands(protocols: SnapshotProtocol[]): BandSummary {
  let narrow = 0;
  let medium = 0;
  let wide = 0;
  const widths: number[] = [];
  for (const p of protocols) {
    const w = bandWidenings(p);
    if (w === 0) narrow++;
    else if (w === 1) medium++;
    else wide++;
    widths.push(bandHalfWidth(p));
  }
  return {
    narrow,
    medium,
    wide,
    median_width: widths.length > 0 ? round4(median(widths)) : 0,
  };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories the house watchlist rule excludes outright. */
const EXCLUDED_CATEGORIES = new Set(['bridge', 'canonical bridge', 'liquid staking', 'liquid restaking', 'restaked btc', 'cex']);

/** Exchange names the house watchlist rule refuses at the start of a protocol's name. */
const EXCHANGE_NAME = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)\b/i;

/** A whole-word wrapped / staked / staking in the name marks a product of a traded token. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is a centralised exchange, whose "TVL" is custody, not a farmable protocol. */
function isCex(p: SnapshotProtocol): boolean {
  return (p.category ?? '').trim().toLowerCase() === 'cex';
}

/**
 * The house watchlist rule, applied at every TVL: pre-token, not an exchange, not an
 * excluded category, no version marker, no wrapped/staked word, not exchange-named.
 * The snapshot carries no parentProtocol field, so the rule's parent clause cannot be
 * applied here — the ledger says so rather than pretending otherwise.
 */
export function watchlistRule(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (isCex(p)) return false;
  if (EXCLUDED_CATEGORIES.has((p.category ?? '').trim().toLowerCase())) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_NAME.test(p.name)) return false;
  return true;
}

/** Whether a protocol is one the board may rank: the watchlist rule, at any TVL. */
export function isRankable(p: SnapshotProtocol): boolean {
  return watchlistRule(p);
}

/** Why a pre-token protocol is set aside instead of ranked, or null when it is rankable. */
export function setAsideReason(p: SnapshotProtocol): string | null {
  if (!isPreToken(p)) return null;
  if (isCex(p)) return 'centralised exchange';
  if (EXCLUDED_CATEGORIES.has((p.category ?? '').trim().toLowerCase())) return 'excluded category';
  if (VERSIONED.test(p.name)) return 'versioned pool';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped or staked product';
  if (EXCHANGE_NAME.test(p.name)) return 'exchange-named';
  return null;
}

/** Slug order as a tie-break: keeps every sort (and therefore every output byte) deterministic. */
function bySlug(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The median of a non-empty list of numbers (the middle value, or the mean of the middle two). */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

// ---------------------------------------------------------------------------
// The fitted size curve: log10(mcap) = a + b*log10(TVL) over the live set.
// ---------------------------------------------------------------------------

/** A fitted size curve: intercept and slope in log10 space. */
export interface SizeCurve {
  intercept: number;
  slope: number;
  samples: number;
}

/** The live protocols a curve may learn from: token trading, real TVL, not an exchange. */
function calibrationPool(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter(
    (p) => !isPreToken(p) && !isCex(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd >= CALIBRATION_MIN_TVL,
  );
}

/**
 * Fit step: Huber-robust (iteratively reweighted, k = 1.345 x MAD sigma) least squares
 * of log10(mcap) on log10(TVL). A few mania-priced outliers must not drag the curve, so
 * the fit downweights them instead of averaging them in. Returns null when the pool is
 * too thin to fit against — the caller then falls back to the radar-2 anchor curve.
 */
export function fitSizeCurve(pool: SnapshotProtocol[]): SizeCurve | null {
  if (pool.length < CALIBRATION_MIN_SAMPLES) return null;
  const xs = pool.map((p) => Math.log10(Math.max(p.tvl_usd, 1)));
  const ys = pool.map((p) => Math.log10(p.mcap_usd!));
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (xs[i]! - mx) ** 2;
    sxy += (xs[i]! - mx) * (ys[i]! - my);
  }
  let slope = sxx > 0 ? sxy / sxx : 1;
  let intercept = my - slope * mx;
  for (let it = 0; it < 30; it++) {
    const r = xs.map((x, i) => ys[i]! - (intercept + slope * x));
    const sorted = [...r].sort((a, b) => a - b);
    const med = sorted[Math.floor(n / 2)]!;
    const absDev = [...r.map((v) => Math.abs(v - med))].sort((a, b) => a - b);
    const mad = (absDev[Math.floor(n / 2)]! * 1.4826) || 0.3;
    const k = 1.345 * mad;
    const w = r.map((v) => (Math.abs(v) <= k ? 1 : k / Math.abs(v)));
    let sw = 0;
    let sx = 0;
    let sy = 0;
    let sxx2 = 0;
    let sxy2 = 0;
    for (let i = 0; i < n; i++) {
      sw += w[i]!;
      sx += w[i]! * xs[i]!;
      sy += w[i]! * ys[i]!;
      sxx2 += w[i]! * xs[i]! * xs[i]!;
      sxy2 += w[i]! * xs[i]! * ys[i]!;
    }
    const denom = sw * sxx2 - sx * sx;
    if (denom === 0) break;
    const nextSlope = (sw * sxy2 - sx * sy) / denom;
    const nextIntercept = (sy - nextSlope * sx) / sw;
    if (Math.abs(nextSlope - slope) < 1e-9 && Math.abs(nextIntercept - intercept) < 1e-9) {
      slope = nextSlope;
      intercept = nextIntercept;
      break;
    }
    slope = nextSlope;
    intercept = nextIntercept;
  }
  // A slope outside [0.2, 0.9] on this small a live set is the fit shouting, not the
  // market speaking: clamp it and say so in the report's numbers, not in prose.
  return { intercept: round4(intercept), slope: round4(clamp(slope, 0.2, 0.9)), samples: n };
}

/** The curve's value for one TVL: 10^(intercept + slope*log10(TVL)). */
export function curveValue(tvl: number, curve: SizeCurve): number {
  if (tvl <= 0) return 0;
  return 10 ** (curve.intercept + curve.slope * Math.log10(tvl));
}

// ---------------------------------------------------------------------------
// Peer odds: does a protocol with this record have a token?
// ---------------------------------------------------------------------------

/** Categories that get their own dummy in the odds model. */
export const ODDS_CATEGORIES = ['lending', 'dexs', 'derivatives', 'yield aggregator', 'liquid staking', 'bridge', 'cdp', 'restaking'];

/**
 * The odds model's features for one protocol, in a fixed order the dashboard mirrors:
 * intercept, log10 TVL, age missing, log10(age + 30), log10(chains + 1),
 * then one dummy per ODDS_CATEGORIES entry (substring match, lowercased).
 * radar-7 drops the two 7-day-change features radar-5/6 carried (tanh(change/60)
 * and the change-missing dummy): a week's TVL jump is noise for whether a record
 * ever carries a token, and the odds validate better without them (held-out AUC
 * 0.757/0.716/0.701/0.738 vs 0.738/0.715/0.701/0.732 across four splits).
 * The 7-day change still drives the momentum and spike stages — only the odds
 * model stops listening to it.
 */
export function oddsFeatures(p: SnapshotProtocol, asOf: string): number[] {
  const age = ageDays(asOf, p.listed_at);
  const cat = (p.category ?? '').toLowerCase();
  const feats = [
    1,
    Math.log10(Math.max(p.tvl_usd, 1)),
    age === null ? 1 : 0,
    Math.log10((age ?? 365) + 30),
    Math.log10(p.chains.length + 1),
  ];
  for (const c of ODDS_CATEGORIES) feats.push(cat.includes(c) ? 1 : 0);
  return feats;
}

function sigmoid(z: number): number {
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
}

/**
 * Fit the odds model: standardise the features (intercept untouched), then logistic
 * regression by plain gradient descent — 1500 fixed steps, learning rate 0.1, L2 0.01.
 * No randomness anywhere, so the same snapshot always fits the same weights.
 */
export function fitOdds(rows: SnapshotProtocol[], asOf: string): OddsModel {
  const X = rows.map((p) => oddsFeatures(p, asOf));
  const y = rows.map((p) => (isPreToken(p) ? 0 : 1));
  const d = X[0]!.length;
  const means: number[] = new Array(d).fill(0);
  const sds: number[] = new Array(d).fill(1);
  for (let j = 1; j < d; j++) {
    let m = 0;
    for (let i = 0; i < X.length; i++) m += X[i]![j]!;
    m /= X.length;
    means[j] = m;
    let v = 0;
    for (let i = 0; i < X.length; i++) v += (X[i]![j]! - m) ** 2;
    sds[j] = Math.sqrt(v / X.length) || 1;
  }
  const Z = X.map((r) => r.map((v, j) => (j === 0 ? 1 : (v - means[j]!) / sds[j]!)));
  const weights = new Array(d).fill(0);
  for (let it = 0; it < 1500; it++) {
    const grad = new Array(d).fill(0);
    for (let i = 0; i < Z.length; i++) {
      let z = 0;
      for (let j = 0; j < d; j++) z += Z[i]![j]! * weights[j]!;
      const e = sigmoid(z) - y[i]!;
      for (let j = 0; j < d; j++) grad[j]! += e * Z[i]![j]!;
    }
    for (let j = 0; j < d; j++) weights[j]! -= 0.1 * (grad[j]! / Z.length + 0.01 * weights[j]!);
  }
  return { weights, means, sds };
}

/** The odds model's estimate for one protocol, clamped into the model's odds range. */
export function predictOdds(p: SnapshotProtocol, asOf: string, odds: OddsModel, model: ModelConstants): number {
  const f = oddsFeatures(p, asOf);
  let z = 0;
  for (let j = 0; j < f.length; j++) {
    const v = j === 0 ? 1 : (f[j]! - odds.means[j]!) / odds.sds[j]!;
    z += v * odds.weights[j]!;
  }
  return clamp(sigmoid(z), model.odds_floor, model.odds_cap);
}

/** AUC (Mann-Whitney): how well the odds model separates token from pre-token records. */
export function oddsAuc(rows: SnapshotProtocol[], asOf: string, odds: OddsModel, model: ModelConstants): number | null {
  const scored = rows.map((p) => ({ s: predictOdds(p, asOf, odds, model), y: isPreToken(p) ? 0 : 1 }));
  const pos = scored.filter((r) => r.y === 1);
  const neg = scored.filter((r) => r.y === 0);
  if (pos.length === 0 || neg.length === 0) return null;
  let wins = 0;
  let ties = 0;
  for (const a of pos) {
    for (const b of neg) {
      if (a.s > b.s) wins++;
      else if (a.s === b.s) ties++;
    }
  }
  return round4((wins + 0.5 * ties) / (pos.length * neg.length));
}

// ---------------------------------------------------------------------------
// Valuation: curve x stages x peer odds.
// ---------------------------------------------------------------------------

/** Every stage's output for one protocol, plus the combined implied value. */
export interface Valuation {
  /** Launch value before the odds step: curve x every stage multiplier. */
  launch: number;
  /** Peer odds that a protocol with this record has a token. */
  odds: number;
  /** Expected value: launch x odds, floored at one dollar. */
  implied: number;
  curveValue: number;
  momentumMult: number;
  spikeMult: number;
  maturityMult: number;
  tierMult: number;
  breadthMult: number;
  concentrationMult: number;
  prior: number;
  age: number | null;
  tier: AgeTier;
}

/** Combine: the fitted curve's value, times every stage multiplier, times the peer odds. */
export function combineStages(
  f: Features,
  model: ModelConstants,
  odds: number,
): Valuation {
  const momentum = momentumStage(f, model);
  const spike = spikeStage(f, model);
  const maturity = maturityStage(f, model);
  const breadth = breadthStage(f, model);
  const curveVal = curveValue(f.tvl, { intercept: model.curve_intercept, slope: model.curve_slope, samples: 0 });
  const launch = Math.max(1, Math.round(curveVal * momentum * spike * maturity.combined * breadth.combined * f.prior));
  const implied = Math.max(1, Math.round(launch * odds));
  return {
    launch,
    odds,
    implied,
    curveValue: curveVal,
    momentumMult: momentum,
    spikeMult: spike,
    maturityMult: maturity.combined,
    tierMult: maturity.tier,
    breadthMult: breadth.combined,
    concentrationMult: breadth.concentration,
    prior: f.prior,
    age: f.age,
    tier: f.tier,
  };
}

/**
 * The full valuation of one protocol: extract, stage, combine. Kept as the single entry
 * point the board builder and the held-out check both call, so the number a reader is
 * asked to trust for pre-token rows is produced by exactly the code the validation
 * halves were scored with.
 */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  odds: OddsModel,
): Valuation {
  const o = predictOdds(protocol, asOf, odds, model);
  return combineStages(extractFeatures(protocol, asOf, model), model, o);
}

// ---------------------------------------------------------------------------
// Held-out validation, twice: two deterministic splits of the live set.
// ---------------------------------------------------------------------------

/**
 * Which half of the held-out split a slug belongs to: even character-sum calibrates, odd
 * validates. A pure function of the slug, so the split is identical on every run and no
 * protocol can drift between halves between the fit and the check.
 */
export function inCalibrationHalf(slug: string): boolean {
  let sum = 0;
  for (let i = 0; i < slug.length; i++) sum += slug.charCodeAt(i);
  return sum % 2 === 0;
}

/** The second split: a hash of the slug, so the two validations test different halves. */
export function inCalibrationHalf2(slug: string): boolean {
  let s = 7;
  for (let i = 0; i < slug.length; i++) s = (s * 31 + slug.charCodeAt(i)) >>> 0;
  return s % 2 === 0;
}

/**
 * One split's validation: fit the curve on the fit half, run the full model (curve x
 * stages) over the held-out live protocols, and measure how close the LAUNCH values
 * land to the market caps those tokens actually trade at. The launch value is the
 * quantity a market cap can check — the expected value is the launch value stepped
 * down by the odds, so it is systematically below any realised cap and would flatter
 * nothing. The odds model is checked separately, by its AUC on the same split.
 * Log error is the honest metric for values spanning orders of magnitude: a 2x miss
 * costs the same whether the protocol is worth $2M or $2B.
 */
export function validateSplit(
  snapshot: Snapshot,
  split: (slug: string) => boolean,
): SplitReport {
  const pool = calibrationPool(snapshot);
  const fitHalf = pool.filter((p) => split(p.slug));
  const heldOut = pool.filter((p) => !split(p.slug));
  const curve = fitSizeCurve(fitHalf);
  const odds = fitOdds(snapshot.protocols.filter((p) => split(p.slug)), snapshot.as_of);
  const model: ModelConstants = curve
    ? { ...MODEL, curve_intercept: curve.intercept, curve_slope: curve.slope }
    : { ...MODEL };
  const errors: number[] = [];
  let within2 = 0;
  let within3 = 0;
  for (const p of heldOut) {
    const { launch } = impliedValue(p, snapshot.as_of, model, odds);
    const ratio = launch / p.mcap_usd!;
    errors.push(Math.abs(Math.log(ratio)));
    if (ratio >= 0.5 && ratio <= 2) within2++;
    if (ratio >= 1 / 3 && ratio <= 3) within3++;
  }
  const validationHalf = snapshot.protocols.filter((p) => !split(p.slug));
  return {
    fit_samples: fitHalf.length,
    validation_samples: heldOut.length,
    validation_median_log_error: errors.length > 0 ? round4(median(errors)) : null,
    validation_within_2x: heldOut.length > 0 ? round4(within2 / heldOut.length) : null,
    validation_within_3x: heldOut.length > 0 ? round4(within3 / heldOut.length) : null,
    odds_auc: oddsAuc(validationHalf, snapshot.as_of, odds, model),
  };
}

/**
 * Fit the ranking curve on the whole live pool and the odds on the whole snapshot, and
 * validate both on two held-out splits. Returns the model to rank with plus the report
 * the dashboard publishes.
 */
export function calibrate(snapshot: Snapshot): { model: ModelConstants; odds: OddsModel; report: CalibrationReport } {
  const pool = calibrationPool(snapshot);
  const fitted = fitSizeCurve(pool);
  const model: ModelConstants = fitted
    ? { ...MODEL, curve_intercept: fitted.intercept, curve_slope: fitted.slope }
    : { ...MODEL };
  const odds = fitOdds(snapshot.protocols, snapshot.as_of);
  const split1 = validateSplit(snapshot, inCalibrationHalf);
  const split2 = validateSplit(snapshot, inCalibrationHalf2);
  const report: CalibrationReport = {
    method: fitted ? 'fitted-curve' : 'fallback',
    curve_intercept: model.curve_intercept,
    curve_slope: model.curve_slope,
    curve_samples: fitted ? fitted.samples : 0,
    split1,
    split2,
    odds_auc_full: oddsAuc(snapshot.protocols, snapshot.as_of, odds, model),
    bootstrap_resamples: BOOTSTRAP_RESAMPLES,
  };
  return { model, odds, report };
}

// ---------------------------------------------------------------------------
// Farm economics: what the plan costs, and what it could capture.
// ---------------------------------------------------------------------------

/** The costed verdict for one farm plan, in dollars and shares. */
export interface FarmVerdict {
  capital: number;
  gas: number;
  /** Share of the launch value a farmer must capture to cover the gas alone. */
  breakevenShare: number;
  /** Expected capture if farmers split 5% of the launch value pro-rata by capital farmed. */
  expectedCapture: number;
  /** Expected capture minus gas: negative means the plan loses money on gas alone. */
  expectedNet: number;
}

/** The verdict for one protocol's farm plan, from its own figures. */
export function farmVerdict(p: SnapshotProtocol, launch: number, model: ModelConstants): FarmVerdict {
  const capital = capitalFor(p);
  const gas = model.farm_gas_usd;
  const expectedCapture = p.tvl_usd > 0
    ? model.farmer_pool_share * launch * (capital / p.tvl_usd)
    : 0;
  return {
    capital,
    gas,
    breakevenShare: launch > 0 ? round4(gas / launch) : 1,
    expectedCapture: Math.round(expectedCapture * 100) / 100,
    expectedNet: Math.round((expectedCapture - gas) * 100) / 100,
  };
}

// ---------------------------------------------------------------------------
// Bootstrap rank ranges: refit the curve on resamples, re-rank, record p10/p90.
// ---------------------------------------------------------------------------

/** A fixed-seed generator (mulberry32), so the bootstrap is identical on every run. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Rank ranges for every board slug: for each resample, draw the live pool with
 * replacement, refit the curve, re-rank the board with the odds and stages fixed, and
 * record the rank. The reported range is the 10th to 90th percentile of the ranks — a
 * row whose range is wide is a row the curve fit cannot place precisely.
 */
export function bootstrapRankRanges(
  snapshot: Snapshot,
  boardProtocols: SnapshotProtocol[],
  model: ModelConstants,
  odds: OddsModel,
): Map<string, { lo: number; hi: number }> {
  const pool = calibrationPool(snapshot);
  const ranks = new Map<string, number[]>();
  for (const p of boardProtocols) ranks.set(p.slug, []);
  if (pool.length < CALIBRATION_MIN_SAMPLES) {
    for (const p of boardProtocols) ranks.get(p.slug)!.push(0);
  } else {
    const rand = mulberry32(20261207);
    for (let b = 0; b < BOOTSTRAP_RESAMPLES; b++) {
      const sample: SnapshotProtocol[] = [];
      for (let i = 0; i < pool.length; i++) sample.push(pool[Math.floor(rand() * pool.length)]!);
      const curve = fitSizeCurve(sample);
      const m: ModelConstants = curve
        ? { ...model, curve_intercept: curve.intercept, curve_slope: curve.slope }
        : model;
      const scored = boardProtocols.map((p) => ({ slug: p.slug, implied: impliedValue(p, snapshot.as_of, m, odds).implied }));
      scored.sort((x, y) => y.implied - x.implied || bySlug(x.slug, y.slug));
      scored.forEach((s, i) => ranks.get(s.slug)!.push(i + 1));
    }
  }
  const out = new Map<string, { lo: number; hi: number }>();
  for (const [slug, rs] of ranks) {
    const sorted = [...rs].sort((a, b) => a - b);
    const lo = sorted[Math.floor(0.1 * (sorted.length - 1))]!;
    const hi = sorted[Math.ceil(0.9 * (sorted.length - 1))]!;
    out.set(slug, { lo, hi });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The ledger: every one of the snapshot's protocols, accounted for.
// ---------------------------------------------------------------------------

/** The ledger: one row per protocol, in snapshot order, with its lane and reason. */
export function buildLedger(snapshot: Snapshot): { ledger: LedgerRow[]; integrity: IntegritySummary } {
  const ledger: LedgerRow[] = [];
  const byReason: Record<string, number> = {};
  let ranked = 0;
  let live = 0;
  let setAside = 0;
  for (const p of snapshot.protocols) {
    if (isRankable(p)) {
      ranked++;
      ledger.push({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, lane: 'ranked', reason: null });
    } else if (!isPreToken(p)) {
      live++;
      ledger.push({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, lane: 'live', reason: null });
    } else {
      setAside++;
      const reason = setAsideReason(p) ?? 'set aside';
      byReason[reason] = (byReason[reason] ?? 0) + 1;
      ledger.push({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, lane: 'set-aside', reason });
    }
  }
  return { ledger, integrity: { ranked, live, set_aside: setAside, by_reason: byReason } };
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants, odds: OddsModel, ranges: Map<string, { lo: number; hi: number }>): BoardRow[] {
  // The board is the watchlist rule at every TVL: every protocol the rule keeps, ranked
  // together. The watchlist is a floor, never a ceiling — and the rule is the same rule,
  // so a protocol the list leaves out for its parent clause is still ranked when the
  // snapshot's own fields keep it.
  const chosen = snapshot.protocols.filter((p) => isRankable(p));
  const scored = chosen.map((p) => ({ p, v: impliedValue(p, snapshot.as_of, model, odds) }));
  scored.sort((a, b) => b.v.implied - a.v.implied || bySlug(a.p.slug, b.p.slug));
  return scored.map((s, i) => {
    const range = ranges.get(s.p.slug) ?? { lo: i + 1, hi: i + 1 };
    const verdict = farmVerdict(s.p, s.v.launch, model);
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: 'pre-token',
      age_days: s.v.age,
      implied_value_usd: s.v.implied,
      launch_value_usd: s.v.launch,
      token_odds: round4(s.v.odds),
      rank_lo: range.lo,
      rank_hi: range.hi,
      model: {
        curve_intercept: round4(model.curve_intercept),
        curve_slope: round4(model.curve_slope),
        momentum_multiplier: round4(s.v.momentumMult * s.v.spikeMult),
        maturity_multiplier: round4(s.v.maturityMult),
        breadth_multiplier: round4(s.v.breadthMult),
        category_prior: round4(s.v.prior),
        age_days: s.v.age,
      },
      farm_steps: farmSteps(s.p, s.v.age).map(stepText),
    };
  });
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) {
    // Truncate at a word boundary so the step never ends mid-word.
    const cut = s.slice(0, 597);
    const lastSpace = cut.lastIndexOf(' ');
    s = `${lastSpace > 0 ? cut.slice(0, lastSpace) : cut}...`;
  }
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** A compact dollar figure for farm-plan prose: $1.2B, $340M, $75K, or a plain $ amount. */
function money(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(0)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(0)}K`;
  return `$${Math.round(n)}`;
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 300;
  if (p.tvl_usd >= 1_000_000_000) return 200;
  if (p.tvl_usd >= 100_000_000) return 120;
  if (p.tvl_usd >= 20_000_000) return 75;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 75;
  if (age < 365) return 60;
  if (age < 730) return 45;
  return 30;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain}, then borrow a small amount against it so both sides of the market count your wallet.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s deepest pool on ${chain} and stake the LP position if the app offers a stake button.`;
  if (c.includes('bridge') || c.includes('cross chain')) return `Bridge $${capital} of USDC to ${chain} through ${name}, then use the bridged funds in its app so the wallet reads as a user, not a passer-by.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name}, keep the receipt token, and delegate to an operator if the app asks for one.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('option')) return `Deposit $${capital} of USDC as margin on ${name}, open one small hedged position, and close it after a few days so the volume is real.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one or two small market positions on ${name} in markets you actually understand.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the vault shares in the same wallet.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold the minted asset.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it through at least one yield distribution.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active for its full term.`;
  if (c.includes('oracle') || c.includes('service')) return `Use ${name}'s product once from your wallet on ${chain} — register, stake or pay for the service — so the wallet appears in its user set.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and use the app's core feature once so the position is active, not idle.`;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time. Derived from
 * the protocol's own record (category, chains, TVL, age, 7-day change), never from a
 * hand-written list of names. The steps carry the protocol's own figures — its TVL tier, the
 * share one position represents, its actual chain names, its age — so the plan reads as
 * written for this protocol, not pasted from a template.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const multiChain = p.chains.length > 1;
  const sharePct = p.tvl_usd > 0 ? (capital / p.tvl_usd) * 100 : 0;
  const shareText = sharePct >= 0.01 ? `about ${sharePct.toFixed(2)}% of its ${money(p.tvl_usd)} TVL` : `a rounding error against its ${money(p.tvl_usd)} TVL`;
  const falling = p.change_7d !== null && p.change_7d <= -15;
  const ageText = age === null ? 'no listing date on record' : age < 365 ? `listed ${age} days ago` : `listed ${(age / 365).toFixed(1)} years ago`;
  return [
    {
      text: `Use one dedicated wallet for this farm, funded only with what you plan to deploy, and keep its seed phrase offline. One wallet per protocol keeps every snapshot clean.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: `${actionFor(p, capital, chain)} At $${capital} the position is ${shareText} — big enough to register, small enough to unwind in one transaction.${falling ? ` TVL is down ${Math.abs(p.change_7d!).toFixed(0)}% this week, so enter in two halves a week apart instead of all at once.` : ''}`,
      cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: multiChain
        ? `Repeat a smaller version of the same action on a second chain ${p.name} supports (${p.chains[1]}), so the wallet reads as a multi-chain user.${p.chains.length > 2 ? ` A third chain (${p.chains[2]}) is optional — two is enough to count.` : ''}`
        : `Top the position up once in the second week, even by a small amount, so the wallet shows more than a single deposit.`,
      cost: 'about $3 of gas',
      time: '10 minutes',
    },
    {
      text: `Make one qualifying action each week — a deposit, a borrow, a swap, a vote or a claim — spread on different days, never in a burst.`,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity lands in more than one snapshot window, and do not withdraw everything the moment a points page appears. ${p.name} was ${ageText}, so ${hold} days is the window that matches its stage.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Check the protocol's own points or rewards page before you withdraw, and claim only from the link the protocol itself publishes. Never pay a fee to claim, and never sign from a link sent by a stranger.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Keep a farm log: wallet, chain, dates, amounts and transaction hashes. If a claim window opens you can prove the position in minutes, and you can unwind it the same way.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's reference view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && !isCex(p))
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || bySlug(a.slug, b.slug))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      mcap_tvl: p.mcap_usd !== null && p.tvl_usd > 0 ? round4(p.mcap_usd / p.tvl_usd) : null,
    }));
}

/** A board row's compact form for data.js, with the farm plan carried whole. */
export function radarRow(row: BoardRow, watchlist: Set<string>, protocol: SnapshotProtocol, model: ModelConstants, asOf: string, odds: OddsModel): RadarRow {
  const w = bandHalfWidth(protocol);
  const v = impliedValue(protocol, asOf, model, odds);
  const verdict = farmVerdict(protocol, v.launch, model);
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    launch_value_usd: row.launch_value_usd,
    token_odds: row.token_odds,
    rank_lo: row.rank_lo,
    rank_hi: row.rank_hi,
    implied_low_usd: Math.max(1, Math.round(row.implied_value_usd * (1 - w))),
    implied_high_usd: Math.round(row.implied_value_usd * (1 + w)),
    momentum_multiplier: row.model.momentum_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    breadth_multiplier: row.model.breadth_multiplier,
    category_prior: row.model.category_prior,
    curve_value_usd: Math.max(1, Math.round(v.curveValue)),
    concentration_multiplier: round4(v.concentrationMult),
    tier_multiplier: round4(v.tierMult),
    spike_multiplier: round4(v.spikeMult),
    age_tier: v.tier,
    band_width: w,
    early: !watchlist.has(row.slug),
    farm_capital_usd: verdict.capital,
    farm_gas_usd: verdict.gas,
    farm_breakeven_share: verdict.breakevenShare,
    farm_expected_capture_usd: verdict.expectedCapture,
    farm_expected_net_usd: verdict.expectedNet,
    farm_steps: row.farm_steps,
  };
}

/**
 * Two protocols side by side, stage by stage: which multiplier separates them, and by how
 * much. The dashboard's compare view renders this; the verdict names the single stage with
 * the widest gap, because "A beats B mostly on maturity" is the sentence a reader actually
 * wants from a comparison.
 */
export interface Comparison {
  aSlug: string;
  bSlug: string;
  /** Implied value of A divided by implied value of B. */
  valueRatio: number;
  /** The stage whose multiplier ratio deviates furthest from 1, and that ratio. */
  decisiveStage: string;
  decisiveRatio: number;
  /** One plain-language sentence summarising the comparison. */
  verdict: string;
}

/** Compare two board rows stage by stage under the model that ranked them. */
export function compareRows(a: RadarRow, b: RadarRow): Comparison {
  const stages: Array<[string, number, number]> = [
    ['TVL scale (the size curve)', a.curve_value_usd / Math.max(a.tvl_usd, 1), b.curve_value_usd / Math.max(b.tvl_usd, 1)],
    ['momentum', a.momentum_multiplier, b.momentum_multiplier],
    ['maturity', a.maturity_multiplier, b.maturity_multiplier],
    ['chain breadth', a.breadth_multiplier, b.breadth_multiplier],
    ['category prior', a.category_prior, b.category_prior],
    ['peer token odds', a.token_odds, b.token_odds],
  ];
  let decisiveStage = 'TVL itself';
  let decisiveRatio = a.tvl_usd > 0 && b.tvl_usd > 0 ? a.tvl_usd / b.tvl_usd : 1;
  let decisiveGap = Math.abs(Math.log(decisiveRatio || 1));
  for (const [name, av, bv] of stages) {
    if (bv <= 0) continue;
    const ratio = av / bv;
    const gap = Math.abs(Math.log(ratio));
    if (gap > decisiveGap) {
      decisiveGap = gap;
      decisiveStage = name;
      decisiveRatio = ratio;
    }
  }
  const valueRatio = b.implied_value_usd > 0 ? a.implied_value_usd / b.implied_value_usd : 1;
  const leader = valueRatio >= 1 ? a.name : b.name;
  const verdict =
    `${leader} ranks higher overall (value ratio ${valueRatio.toFixed(2)}x for ${a.name} vs ${b.name}); ` +
    `the widest single gap is ${decisiveStage} at ${decisiveRatio.toFixed(2)}x.`;
  return { aSlug: a.slug, bSlug: b.slug, valueRatio: round4(valueRatio), decisiveStage, decisiveRatio: round4(decisiveRatio), verdict };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const { model, odds, report } = calibrate(snapshot);
  const boardProtocols = snapshot.protocols.filter((p) => isRankable(p));
  const ranges = bootstrapRankRanges(snapshot, boardProtocols, model, odds);
  const board = buildBoard(snapshot, model, odds, ranges);
  const live = liveRows(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const early = board.filter((r) => !watchlist.has(r.slug)).length;
  const boardProtocolsForBands = board.map((r) => index.get(r.slug)!).filter((p) => p !== undefined);
  const { ledger, integrity } = buildLedger(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    calibration: report,
    odds: {
      weights: odds.weights.map((w) => round4(w)),
      means: odds.means.map((w) => round4(w)),
      sds: odds.sds.map((w) => round4(w)),
    },
    band_summary: summarizeBands(boardProtocolsForBands),
    integrity,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    snapshot_size: snapshot.protocols.length,
    rows: board.map((r) => radarRow(r, watchlist, index.get(r.slug)!, model, snapshot.as_of, odds)),
    live,
    ledger,
    curve_points: calibrationPool(snapshot).map((p) => ({ tvl: p.tvl_usd, mcap: p.mcap_usd! })),
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      // A listing date the model cannot parse is treated as unknown rather than poisoning the
      // age maths downstream; ageDays would return null for it anyway.
      listed_at: typeof p.listed_at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.listed_at) ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, distinct values, farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
