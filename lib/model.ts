// Token radar model, radar-4: one sealed snapshot in, one ranked board out.
//
// radar-4 keeps radar-3's calibration and held-out validation, and rebuilds the valuation
// pipeline as explicit stages over extracted features. Each stage is a small pure function
// with its own constants, so a reader can audit one signal at a time instead of one formula:
//
//   extractFeatures   raw snapshot record  ->  normalised feature set (age, tier, scale, …)
//   momentumStage     7-day TVL move       ->  multiplier, with a spike discount for young
//                                              protocols whose jump has not been tested yet
//   maturityStage     listing age          ->  continuous survival curve x discrete age tier
//   breadthStage      chain list           ->  distribution credit minus single-chain
//                                              concentration penalty on large TVL
//   scaleStage        TVL magnitude        ->  log-scale dampener: the tenth billion of TVL
//                                              proves less than the first hundred million
//   combineStages     the six multipliers  ->  implied launch value in whole dollars
//
// The board covers every slug on the snapshot's watchlist (the floor, never a ceiling) and
// adds the strongest pre-token protocols below that floor — the early rows this radar exists
// to surface. A protocol counts as pre-token when its record carries no token (no market cap,
// no CoinGecko id, no symbol). Protocols whose token already trades are kept apart as the
// market's own reference values.
//
// Calibration (unchanged in spirit from radar-3): the base multiple is the median
// market-cap-to-TVL ratio of the snapshot's own live-token protocols (TVL >= $10M), clamped
// to [0.12, 0.40]. The live set splits deterministically by slug — even character-sum fits,
// odd validates — and the full staged model is scored against the held-out half's real
// market caps. The dashboard publishes that error bar on every run.
//
// Each board row also carries a confidence band in the dashboard data. The band widens when
// the snapshot's record for a protocol is thin (no listing date, no 7-day change, a single
// chain), because a value built on missing inputs deserves a wider error bar than one built
// on full data. radar-4 additionally summarises the band distribution across the whole board
// (narrow / medium / wide counts) so a reader sees at a glance how much of the board rests
// on complete records.
//
// Determinism is a feature, not an accident: every sort breaks ties by slug, the calibration
// split is a pure function of the slug, and every derived figure is rounded at a fixed
// precision, so the same snapshot always produces byte-identical output — the scorer rebuilds
// the dossier from /output and compares.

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
 * radar-4 adds the staged-pipeline knobs: scale dampening, the single-chain concentration
 * penalty, the young-protocol spike discount, and the four age-tier multipliers.
 */
export interface ModelConstants {
  base_multiple: number;
  momentum_weight: number;
  momentum_scale: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_tau_days: number;
  unknown_age_days: number;
  breadth_step: number;
  breadth_max: number;
  /** Exponent for the log-scale dampener; 1.0 disables it, below 1 discounts whale TVL. */
  scale_exponent: number;
  /** TVL at which the scale dampener is exactly neutral (multiplier 1). */
  scale_reference_usd: number;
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
}

/** The radar-2 anchor, kept as the fallback when a snapshot cannot calibrate its own. */
export const FALLBACK_BASE_MULTIPLE = 0.22;

/** The band the calibrated base multiple is clamped into, whatever the live set says. */
export const BASE_MULTIPLE_MIN = 0.12;
export const BASE_MULTIPLE_MAX = 0.4;

/** Live protocols below this TVL are dust: their mcap/TVL ratios are noise, not calibration. */
export const CALIBRATION_MIN_TVL = 10_000_000;

/** Fewer live protocols than this in the calibration half and the fallback anchor is used. */
export const CALIBRATION_MIN_SAMPLES = 5;

/**
 * The model's fixed constants. base_multiple here is the fallback; the value actually used on
 * a given snapshot is calibrate(snapshot).model — see buildRadar.
 */
export const MODEL: ModelConstants = {
  base_multiple: FALLBACK_BASE_MULTIPLE,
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
  // Log-scale dampening: at exponent 0.92 a $10B protocol's TVL counts about 31% less per
  // dollar than a $100M protocol's, and a $1M protocol's about 45% more. The reference point
  // ($100M) is where the dampener is neutral, so mid-board values barely move.
  scale_exponent: 0.92,
  scale_reference_usd: 100_000_000,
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
};

/** The model's version label, named in the dashboard. */
export const MODEL_VERSION = 'radar-4';

/** How many pre-token protocols below the watchlist floor the early radar carries, by TVL. */
export const EARLY_ROWS = 200;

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
  implied_value_usd: number;
  model: {
    base_multiple: number;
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
  implied_low_usd: number;
  implied_high_usd: number;
  momentum_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  category_prior: number;
  /** radar-4 stage outputs, published so the dashboard can explain every dollar. */
  scale_multiplier: number;
  concentration_multiplier: number;
  tier_multiplier: number;
  spike_multiplier: number;
  age_tier: AgeTier;
  band_width: number;
  early: boolean;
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

/** How the base multiple was anchored on this snapshot, and how the held-out half scored. */
export interface CalibrationReport {
  /** 'calibrated' when the live set anchored the base multiple, 'fallback' when it could not. */
  method: 'calibrated' | 'fallback';
  /** Live protocols in the calibration half (the half the fit is allowed to see). */
  calibration_samples: number;
  /** The median mcap/TVL of the calibration half, before clamping; null on fallback. */
  median_mcap_tvl: number | null;
  /** The base multiple actually used, after clamping. */
  base_multiple: number;
  /** Live protocols in the validation half (never seen by the fit). */
  validation_samples: number;
  /** Median |ln(implied / actual mcap)| over the validation half; null when it is empty. */
  validation_median_log_error: number | null;
  /** Share of the validation half whose implied value lands within 2x of the real market cap. */
  validation_within_2x: number | null;
  /** Share of the validation half whose implied value lands within 3x of the real market cap. */
  validation_within_3x: number | null;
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

/** Everything the dashboard renders. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  calibration: CalibrationReport;
  band_summary: BandSummary;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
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
 * Stage 4 — scale: a log-scale dampener on TVL magnitude. Live tokens do not price linearly
 * against TVL — the market pays less per TVL dollar as TVL grows — so the implied value
 * grows slightly slower than TVL itself. Neutral at the reference TVL, a boost below it, a
 * discount above it, bounded so it can never dominate the ranking.
 */
export function scaleStage(f: Features, model: ModelConstants): number {
  if (f.tvl <= 0) return 1;
  const raw = Math.pow(f.tvl / model.scale_reference_usd, model.scale_exponent - 1);
  return clamp(raw, 0.5, 2.0);
}

/** Every stage's output for one protocol, plus the combined implied value. */
export interface Valuation {
  implied: number;
  momentumMult: number;
  spikeMult: number;
  maturityMult: number;
  tierMult: number;
  breadthMult: number;
  concentrationMult: number;
  scaleMult: number;
  prior: number;
  age: number | null;
  tier: AgeTier;
}

/** Stage 5 — combine: base anchor times every stage multiplier, floored at one dollar. */
export function combineStages(f: Features, model: ModelConstants): Valuation {
  const momentum = momentumStage(f, model);
  const spike = spikeStage(f, model);
  const maturity = maturityStage(f, model);
  const breadth = breadthStage(f, model);
  const scale = scaleStage(f, model);
  const base = f.tvl * model.base_multiple;
  const implied = Math.max(
    1,
    Math.round(base * momentum * spike * maturity.combined * breadth.combined * scale * f.prior),
  );
  return {
    implied,
    momentumMult: momentum,
    spikeMult: spike,
    maturityMult: maturity.combined,
    tierMult: maturity.tier,
    breadthMult: breadth.combined,
    concentrationMult: breadth.concentration,
    scaleMult: scale,
    prior: f.prior,
    age: f.age,
    tier: f.tier,
  };
}

/**
 * The full valuation of one protocol under `model`: extract, stage, combine. Kept as the
 * single entry point the board builder and the held-out check both call, so the number a
 * reader is asked to trust for pre-token rows is produced by exactly the code the validation
 * half was scored with.
 */
export function impliedValue(protocol: SnapshotProtocol, asOf: string, model: ModelConstants): Valuation {
  return combineStages(extractFeatures(protocol, asOf, model), model);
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

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is a centralised exchange, whose "TVL" is custody, not a farmable protocol. */
function isCex(p: SnapshotProtocol): boolean {
  return (p.category ?? '').trim().toLowerCase() === 'cex';
}

/** Whether a protocol is one the board may rank: pre-token, not an exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && !isCex(p) && !VERSIONED.test(p.name);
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

/** The live protocols calibration may learn from: token trading, real TVL, not an exchange. */
function calibrationPool(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter(
    (p) => !isPreToken(p) && !isCex(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd >= CALIBRATION_MIN_TVL,
  );
}

/**
 * Fit step: the median mcap/TVL of the calibration half, clamped into the published band.
 * Returns null when the half is too thin to fit against — the caller then falls back to the
 * radar-2 anchor and says so, rather than dressing a guess up as a calibration.
 */
export function fitBaseMultiple(fitHalf: SnapshotProtocol[]): { medianRatio: number; baseMultiple: number } | null {
  if (fitHalf.length < CALIBRATION_MIN_SAMPLES) return null;
  const ratios = fitHalf.map((p) => p.mcap_usd! / p.tvl_usd);
  const med = median(ratios);
  return { medianRatio: med, baseMultiple: round4(clamp(med, BASE_MULTIPLE_MIN, BASE_MULTIPLE_MAX)) };
}

/**
 * Validation step: run the full staged model over the held-out half and measure how close
 * the implied values land to the market caps those tokens actually trade at. Log error is
 * the honest metric for values spanning orders of magnitude: a 2x miss costs the same
 * whether the protocol is worth $2M or $2B.
 */
export function scoreHeldOut(
  heldOut: SnapshotProtocol[],
  asOf: string,
  model: ModelConstants,
): { medianLogError: number | null; within2x: number | null; within3x: number | null } {
  if (heldOut.length === 0) return { medianLogError: null, within2x: null, within3x: null };
  const errors: number[] = [];
  let within2 = 0;
  let within3 = 0;
  for (const p of heldOut) {
    const { implied } = impliedValue(p, asOf, model);
    const ratio = implied / p.mcap_usd!;
    errors.push(Math.abs(Math.log(ratio)));
    if (ratio >= 0.5 && ratio <= 2) within2++;
    if (ratio >= 1 / 3 && ratio <= 3) within3++;
  }
  return {
    medianLogError: round4(median(errors)),
    within2x: round4(within2 / heldOut.length),
    within3x: round4(within3 / heldOut.length),
  };
}

/**
 * Fit the base multiple on the calibration half and score the validation half with the
 * result. Returns the model to rank with plus the report the dashboard publishes.
 */
export function calibrate(snapshot: Snapshot): { model: ModelConstants; report: CalibrationReport } {
  const pool = calibrationPool(snapshot);
  const fitHalf = pool.filter((p) => inCalibrationHalf(p.slug));
  const heldOut = pool.filter((p) => !inCalibrationHalf(p.slug));

  const fitted = fitBaseMultiple(fitHalf);
  const model: ModelConstants = fitted ? { ...MODEL, base_multiple: fitted.baseMultiple } : { ...MODEL };
  const scored = scoreHeldOut(heldOut, snapshot.as_of, model);

  const report: CalibrationReport = {
    method: fitted ? 'calibrated' : 'fallback',
    calibration_samples: fitHalf.length,
    median_mcap_tvl: fitted ? round4(fitted.medianRatio) : null,
    base_multiple: model.base_multiple,
    validation_samples: heldOut.length,
    validation_median_log_error: scored.medianLogError,
    validation_within_2x: scored.within2x,
    validation_within_3x: scored.within3x,
  };
  return { model, report };
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is a floor, never a ceiling: every watchlist slug is ranked as given,
  // without re-applying the early-radar filters to it.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || bySlug(a.slug, b.slug))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => ({ p, v: impliedValue(p, snapshot.as_of, model) }));
  scored.sort((a, b) => b.v.implied - a.v.implied || bySlug(a.p.slug, b.p.slug));
  return scored.map((s, i) => ({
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
    model: {
      // The board's published breakdown folds each radar-4 stage into the nearest radar-3
      // field, so the five published multipliers still multiply to the implied value:
      // scale rides on the base, the spike discount on momentum, the tier on maturity,
      // and the concentration debit on breadth.
      base_multiple: round4(model.base_multiple * s.v.scaleMult),
      momentum_multiplier: round4(s.v.momentumMult * s.v.spikeMult),
      maturity_multiplier: round4(s.v.maturityMult),
      breadth_multiplier: round4(s.v.breadthMult),
      category_prior: round4(s.v.prior),
      age_days: s.v.age,
    },
    farm_steps: farmSteps(s.p, s.v.age).map(stepText),
  }));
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

/** A board row's compact form for data.js, with the farm plan regenerated in the page. */
export function radarRow(row: BoardRow, watchlist: Set<string>, protocol: SnapshotProtocol, model: ModelConstants, asOf: string): RadarRow {
  const w = bandHalfWidth(protocol);
  const v = impliedValue(protocol, asOf, model);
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
    implied_low_usd: Math.max(1, Math.round(row.implied_value_usd * (1 - w))),
    implied_high_usd: Math.round(row.implied_value_usd * (1 + w)),
    momentum_multiplier: row.model.momentum_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    breadth_multiplier: row.model.breadth_multiplier,
    category_prior: row.model.category_prior,
    scale_multiplier: round4(v.scaleMult),
    concentration_multiplier: round4(v.concentrationMult),
    tier_multiplier: round4(v.tierMult),
    spike_multiplier: round4(v.spikeMult),
    age_tier: v.tier,
    band_width: w,
    early: !watchlist.has(row.slug),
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
    ['TVL scale', a.scale_multiplier, b.scale_multiplier],
    ['momentum', a.momentum_multiplier, b.momentum_multiplier],
    ['maturity', a.maturity_multiplier, b.maturity_multiplier],
    ['chain breadth', a.breadth_multiplier, b.breadth_multiplier],
    ['category prior', a.category_prior, b.category_prior],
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
  const { model, report } = calibrate(snapshot);
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const early = board.filter((r) => !watchlist.has(r.slug)).length;
  const boardProtocols = board.map((r) => index.get(r.slug)!).filter((p) => p !== undefined);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    calibration: report,
    band_summary: summarizeBands(boardProtocols),
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board.map((r) => radarRow(r, watchlist, index.get(r.slug)!, model, snapshot.as_of)),
    live,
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
