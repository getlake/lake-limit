'use strict';
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const readline = require('node:readline');
const { parseDir, parseReset, analyze, DAY } = require('./core');
const { report, FOOTER, CAVEAT } = require('./format');

const VERSION = require('../package.json').version;

const USAGE = `lake-limit ${VERSION}: estimate when you will hit your Claude weekly limit, from local Claude Code logs.

Usage:
  npx lake-limit --pct 42 [--reset "Mon 09:00"] [--pace 72h] [--dir ~/.claude/projects]

Options:
  --pct <n>       Percent of your weekly limit used so far, from Settings > Usage (0.1 to 100). Asked for if missing.
  --reset <s>     Your weekly reset, e.g. "Mon 09:00" or "Fri 6pm" (local time). Default: last 7 days, reset unknown.
  --pace <p>      Pace to project: since (average since reset, default), 72h, or 24h.
  --count <m>     Token counting: nocache (default: input + output + cache writes), all (adds cache reads), out (output only).
  --dir <path>    Folder with Claude Code logs. Default: ~/.claude/projects (or $CLAUDE_CONFIG_DIR/projects).
  -h, --help      Show this help.
  -v, --version   Show the version.

Reads local files only. No network calls, no telemetry.
${CAVEAT}
${FOOTER}
`;

function parseArgs(argv) {
  const o = { _: [] };
  const valued = { '--pct': 'pct', '--reset': 'reset', '--pace': 'pace', '--dir': 'dir', '--count': 'count', '--now': 'now' };
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i]; let v;
    if (a === '-h' || a === '--help') { o.help = true; continue; }
    if (a === '-v' || a === '--version') { o.version = true; continue; }
    const eq = a.indexOf('=');
    if (a.startsWith('--') && eq > 0) { v = a.slice(eq + 1); a = a.slice(0, eq); }
    if (valued[a]) {
      if (v === undefined) { v = argv[++i]; if (v === undefined) throw new Error('Missing value for ' + a); }
      o[valued[a]] = v;
    } else throw new Error('Unknown option: ' + a);
  }
  return o;
}

const expand = (p) => (p === '~' ? os.homedir() : p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p);

function defaultDir() {
  return process.env.CLAUDE_CONFIG_DIR ? path.join(expand(process.env.CLAUDE_CONFIG_DIR), 'projects') : path.join(os.homedir(), '.claude', 'projects');
}

function ask(q, input, output) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input, output });
    rl.question(q, (ans) => { rl.close(); resolve(ans); });
  });
}

async function main(argv, io) {
  io = io || {};
  const out = io.stdout || process.stdout, err = io.stderr || process.stderr;
  const stdin = io.stdin || process.stdin;
  const isTTY = io.isTTY !== undefined ? io.isTTY : !!(stdin.isTTY && out.isTTY);
  let o;
  try { o = parseArgs(argv); } catch (e) { err.write(e.message + '\n\n' + USAGE); return 2; }
  if (o.help) { out.write(USAGE); return 0; }
  if (o.version) { out.write(VERSION + '\n'); return 0; }

  let pctRaw = o.pct;
  if (pctRaw === undefined) {
    if (!isTTY) { err.write('Missing --pct (percent of your weekly limit used, from Settings > Usage).\n\n' + USAGE); return 2; }
    pctRaw = await ask('What % of your weekly limit does Settings > Usage show? ', stdin, out);
  }
  const pct = parseFloat(String(pctRaw).replace('%', ''));
  if (!isFinite(pct) || pct <= 0 || pct > 100) { err.write('--pct must be a number between 0.1 and 100.\n'); return 2; }

  let wd = null, time = '00:00';
  if (o.reset !== undefined) {
    const r = parseReset(o.reset);
    if (!r) { err.write('Could not read --reset "' + o.reset + '". Use a weekday and optional time, e.g. "Mon 09:00".\n'); return 2; }
    wd = r.wd; time = r.time;
  }
  const pace = o.pace || 'since';
  if (!['since', '72h', '24h'].includes(pace)) { err.write('--pace must be one of: since, 72h, 24h.\n'); return 2; }
  const count = o.count || 'nocache';
  if (!['nocache', 'all', 'out'].includes(count)) { err.write('--count must be one of: nocache, all, out.\n'); return 2; }
  let now = Date.now();
  if (o.now) { now = Date.parse(o.now); if (!isFinite(now)) { err.write('--now must be an ISO date (used for reproducible output).\n'); return 2; } }

  const dir = path.resolve(expand(o.dir || defaultDir()));
  let isDir = false; try { isDir = fs.statSync(dir).isDirectory(); } catch (_) {}
  if (!isDir) {
    err.write('No Claude Code logs folder found at ' + dir + '\nPass --dir <path> if your logs live somewhere else.\n');
    return 1;
  }
  const parsed = await parseDir(dir, now - 8 * DAY);
  const cfg = { pct, wd, time, pace, metric: count, now };
  const a = analyze(parsed, cfg);
  if (a.empty) {
    out.write('No usage found in the week window under ' + dir + ' (' + a.st.files + ' file(s) read, ' + a.st.msgs + ' messages in the last 8 days).\n' +
      'Check that the logs are from this week and that --reset matches your real reset time. Claude Code keeps logs for 30 days by default.\n\n' + CAVEAT + '\n' + FOOTER + '\n');
    return 0;
  }
  if (a.zero) { out.write('Those messages have no countable tokens under --count ' + count + '. Try --count all.\n'); return 0; }
  out.write(report(a, cfg));
  return 0;
}

module.exports = { main, parseArgs, USAGE };
