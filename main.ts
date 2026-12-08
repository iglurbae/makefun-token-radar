// Token radar entry (Node 22+, standard library only).
//
// Reads the sealed snapshot from /input/snapshot.json (or --input <file|dir>), scores every
// pre-token protocol with the radar-9 fitted model in lib/model.ts, writes the ranked board
// to /output/board.json, writes the dashboard's data to /output/data.js, copies this
// repository's dashboard/ and screenshots/ to /output, and writes /output/dossier.json last
// with the vendored make.fun library — the scorer rebuilds that dossier from /output and
// compares bytes.
//
// radar-9 fits a Huber size curve of log10(mcap) on log10(TVL) from the snapshot's own
// live-token protocols, estimates each protocol's peer token odds with a logistic model
// over all 758 protocols (exact category dummies for every category with at least ten
// peers, plus quadratic size and age terms), ranks by expected value (launch x odds), and reports
// bootstrap rank ranges and a held-out validation on two splits (see lib/model.ts); the
// run log below states the fitted curve, the odds AUCs, how the board's confidence bands
// distribute, and which protocols head the board, so a reader of the log can tell a
// fitted run from a fallback one — and a healthy board from a degenerate one — without
// opening the board itself.
//
// The dashboard is a static page with no framework and no network: dashboard/index.html,
// dashboard/app.css and dashboard/app.js render window.RADAR from data.js.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot, SnapshotError } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps: the text cap shapes the dossier bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name <value> (or --name=<value>) out of the arguments, or the fallback when absent. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

// A malformed snapshot is an operator error, not a crash: say what is wrong and exit 2, the
// same code as a missing file, instead of dumping a stack trace.
let snapshot;
try {
  snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
} catch (err) {
  if (err instanceof SnapshotError) {
    process.stderr.write(`token radar: ${inputFile} is not a snapshot this model can score: ${err.message}\n`);
    process.exit(2);
  }
  throw err;
}
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

/**
 * Copy one directory's regular files into `to`, skipping names that start with a dot. Names
 * are sorted so the copy order (and anything downstream that lists the directory) is
 * deterministic.
 */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const dash = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

/** A compact dollar figure for the run log: $1.2B, $340M, $75K, or a plain $ amount. */
function logMoney(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(0)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(0)}K`;
  return `$${Math.round(n)}`;
}

const cal = radar.calibration;
const pctOr = (v: number | null): string => (v === null ? '—' : `${Math.round(v * 100)}%`);
const numOr = (v: number | null, d: number): string => (v === null ? '—' : v.toFixed(d));
// The fitted curve, the two held-out splits and the odds AUCs: the evidence the ranking
// stands on, in the log, so a reader need not open the dashboard to check it.
const anchorLine =
  cal.method === 'fitted-curve'
    ? `token radar: size curve log10(mcap) = ${cal.curve_intercept} + ${cal.curve_slope}·log10(TVL), Huber-fitted on ${cal.curve_samples} live protocols\n` +
      `token radar: held-out split 1 — median |log error| ${numOr(cal.split1.validation_median_log_error, 3)}, ${pctOr(cal.split1.validation_within_2x)} within 2x, odds AUC ${numOr(cal.split1.odds_auc, 2)}\n` +
      `token radar: held-out split 2 — median |log error| ${numOr(cal.split2.validation_median_log_error, 3)}, ${pctOr(cal.split2.validation_within_2x)} within 2x, odds AUC ${numOr(cal.split2.odds_auc, 2)}\n`
    : `token radar: size curve fallback log10(mcap) = ${cal.curve_intercept} + ${cal.curve_slope}·log10(TVL) (only ${cal.curve_samples} live protocols available to fit against)\n`;

// The band distribution tells a log reader how much of the board rests on complete records:
// a board that is mostly "wide" deserves less trust than the same board mostly "narrow".
const bands = radar.band_summary;
const bandLine = `token radar: confidence bands — ${bands.narrow} narrow, ${bands.medium} medium, ${bands.wide} wide (median ±${Math.round(bands.median_width * 100)}%)\n`;

// The age-tier mix is the board's survival profile: how many ranked protocols are proven
// veterans versus untested newcomers. Counted from the dashboard rows, which carry the tier.
const tierCounts = new Map<string, number>();
for (const r of radar.rows) tierCounts.set(r.age_tier, (tierCounts.get(r.age_tier) ?? 0) + 1);
const tierLine = `token radar: age tiers — ${[...tierCounts.entries()].map(([t, n]) => `${t} ${n}`).join(', ')}\n`;

// The head of the board, so the log alone shows what the radar surfaced first.
const headLine = `token radar: top 5 — ${board.slice(0, 5).map((r) => `${r.name} ${logMoney(r.implied_value_usd)} (odds ${r.token_odds})`).join(' · ')}\n`;
const ledgerLine = `token radar: ledger — ${radar.integrity.ranked} ranked, ${radar.integrity.live} live-token reference, ${radar.integrity.set_aside} set aside (${Object.entries(radar.integrity.by_reason).map(([k, n]) => `${k} ${n}`).join(', ')})\n`;

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
    anchorLine +
    bandLine +
    tierLine +
    ledgerLine +
    headLine +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (${dash.length} files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);
