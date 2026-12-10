'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const { writeFixture } = require('./make-fixture');
const core = require('../lib/core');
const { fmtTok } = require('../lib/format');

const NOW = Date.parse('2026-12-10T12:00:00Z'); // a Thursday
const BIN = path.join(__dirname, '..', 'bin', 'lake-limit.js');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lake-limit-test-'));
const run = (args, opts) => cp.spawnSync(process.execPath, [BIN, ...args], Object.assign({ encoding: 'utf8', env: Object.assign({}, process.env, { TZ: 'UTC' }) }, opts));

const dir = tmp(); const expected = writeFixture(dir, NOW);
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('de-dups by message id, skips synthetic and bad lines, labels subagents', async () => {
  const p = await core.parseDir(dir, NOW - 8 * core.DAY);
  assert.strictEqual(p.recs.length, expected.msgs);
  assert.ok(p.st.dup >= 20, 'streamed duplicates merged');
  assert.strictEqual(p.st.bad, 6);
  assert.ok(!p.recs.some((r) => r.model === '<synthetic>'));
  const labels = new Set(p.recs.filter((r) => r.side).map((r) => r.agentLabel));
  assert.deepStrictEqual([...labels].sort(), ['Explore', 'code-reviewer']);
});

test('default count is input + output + cache writes; cap = used / pct', async () => {
  const p = await core.parseDir(dir, NOW - 8 * core.DAY);
  const a = core.analyze(p, { pct: 50, wd: null, time: '00:00', pace: 'since', metric: 'nocache', now: NOW });
  assert.strictEqual(a.total, expected.tokens);
  assert.strictEqual(a.cap, expected.tokens * 2);
  const all = core.analyze(p, { pct: 50, wd: null, time: '00:00', pace: 'since', metric: 'all', now: NOW });
  assert.ok(all.total > a.total);
  const out = core.analyze(p, { pct: 50, wd: null, time: '00:00', pace: 'since', metric: 'out', now: NOW });
  assert.ok(out.total < a.total);
});

test('project(): hit / safe / over / idle', () => {
  const H = core.H;
  assert.strictEqual(core.project(100, 100, 5, NOW, null).kind, 'over');
  assert.strictEqual(core.project(10, 100, 0, NOW, null).kind, 'idle');
  const hit = core.project(50, 100, 10, NOW, NOW + 100 * H);
  assert.strictEqual(hit.kind, 'hit'); assert.strictEqual(hit.hit, NOW + 5 * H);
  assert.strictEqual(core.project(50, 100, 10, NOW, NOW + 3 * H).kind, 'safe');
});

test('paces: since / 72h / 24h are distinct and 24h <= window', async () => {
  const p = await core.parseDir(dir, NOW - 8 * core.DAY);
  const a = core.analyze(p, { pct: 40, wd: 1, time: '09:00', pace: '24h', metric: 'nocache', now: NOW });
  assert.deepStrictEqual(a.paces.map((x) => x.id), ['since', '72h', '24h']);
  assert.strictEqual(a.chosen.id, '24h');
  assert.strictEqual(a.win.end - a.win.start, 7 * core.DAY);
  assert.ok(a.sessions.length >= 5 && a.byModel.length === 3);
});

test('parseReset', () => {
  assert.deepStrictEqual(core.parseReset('Mon 09:00'), { wd: 1, time: '09:00' });
  assert.deepStrictEqual(core.parseReset('friday 6pm'), { wd: 5, time: '18:00' });
  assert.deepStrictEqual(core.parseReset('Sun'), { wd: 0, time: '00:00' });
  assert.strictEqual(core.parseReset('Funday 10:00'), null);
  assert.strictEqual(core.parseReset('Mon 25:00'), null);
});

test('lastReset picks the most recent past reset', () => {
  const d = core.lastReset(NOW, 1, '09:00'); // Monday 09:00 before Thursday noon
  assert.strictEqual(d.getDay(), 1);
  assert.ok(d.getTime() <= NOW && NOW - d.getTime() < 7 * core.DAY);
});

test('CLI end to end: prints all sections, caveat and footer', () => {
  const r = run(['--pct', '60', '--reset', 'Mon 09:00', '--pace', '24h', '--dir', dir, '--now', '2026-12-10T12:00:00Z']);
  assert.strictEqual(r.status, 0, r.stderr);
  for (const s of ['Inferred cap', 'Projected 100%', 'BEFORE your reset', 'Top 5 by model', 'Top 5 by project', 'Top 5 by subagent', 'Biggest sessions', 'Estimate only', 'acme/shop-api', 'code-reviewer']) assert.ok(r.stdout.includes(s), 'missing: ' + s);
  assert.ok(r.stdout.trimEnd().endsWith('Web version + alerts waitlist: https://getlake.dev/weekly-limit/?utm_source=npm&utm_medium=cli&utm_campaign=wl1'));
});

test('CLI output matches committed example', () => {
  const r = run(['--pct', '60', '--reset', 'Mon 09:00', '--pace', '24h', '--dir', dir, '--now', '2026-12-10T12:00:00Z']);
  assert.strictEqual(r.stdout, fs.readFileSync(path.join(__dirname, '..', 'examples', 'sample-output.txt'), 'utf8'));
});

test('missing --pct without a TTY prints usage and exits 2', () => {
  const r = run(['--dir', dir], { input: '' });
  assert.strictEqual(r.status, 2);
  assert.ok(r.stderr.includes('Missing --pct') && r.stderr.includes('Usage:'));
});

test('bad input is rejected with a message, not a stack trace', () => {
  for (const args of [['--pct', 'abc'], ['--pct', '0'], ['--pct', '150'], ['--pct', '10', '--reset', 'nope'], ['--pct', '10', '--pace', '5h'], ['--bogus']]) {
    const r = run(args.concat(['--dir', dir]));
    assert.strictEqual(r.status, 2, args.join(' '));
    assert.ok(!/at .*\.js:\d+/.test(r.stderr), 'no stack trace');
  }
});

test('missing dir: friendly message, exit 1', () => {
  const r = run(['--pct', '10', '--dir', path.join(dir, 'does-not-exist')]);
  assert.strictEqual(r.status, 1);
  assert.ok(r.stderr.includes('No Claude Code logs folder found'));
});

test('empty dir: friendly message, exit 0', () => {
  const e = tmp();
  try {
    const r = run(['--pct', '10', '--dir', e]);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes('No usage found'));
  } finally { fs.rmSync(e, { recursive: true, force: true }); }
});

test('--help and --version', () => {
  const h = run(['--help']); assert.strictEqual(h.status, 0); assert.ok(h.stdout.includes('No network calls'));
  const v = run(['--version']); assert.strictEqual(v.stdout.trim(), require('../package.json').version);
});

test('interactive prompt asks for pct when TTY', async () => {
  const { main } = require('../lib/cli');
  const { PassThrough } = require('node:stream');
  const stdin = new PassThrough(); const chunks = [];
  const stdout = new PassThrough(); stdout.on('data', (c) => chunks.push(c));
  const stderr = new PassThrough();
  const pr = main(['--dir', dir, '--now', '2026-12-10T12:00:00Z'], { stdin, stdout, stderr, isTTY: true });
  setTimeout(() => stdin.write('42\n'), 50);
  assert.strictEqual(await pr, 0);
  assert.ok(Buffer.concat(chunks).toString().includes('Inferred cap'));
});

test('no network and no telemetry in the source', () => {
  const files = ['bin/lake-limit.js', 'lib/cli.js', 'lib/core.js', 'lib/format.js'];
  for (const f of files) {
    const s = fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/https:\/\/getlake\.dev[^\s'`]*/g, '');
    assert.ok(!/require\(['"](node:)?(https?|net|dns|tls|http2|dgram)['"]\)|\bfetch\(|XMLHttpRequest|WebSocket/.test(s), f);
  }
  assert.deepStrictEqual(require('../package.json').dependencies || {}, {});
});

test('fmtTok', () => { assert.strictEqual(fmtTok(950), '950'); assert.strictEqual(fmtTok(12500), '13k'); assert.strictEqual(fmtTok(7.5e6), '7.5M'); });
