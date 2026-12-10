'use strict';
// Regenerates examples/sample-output.txt from the synthetic fixture (fixed clock, UTC).
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const cp = require('node:child_process');
const { writeFixture } = require('../test/make-fixture');
const NOW = '2026-12-10T12:00:00Z';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lake-limit-ex-'));
writeFixture(dir, Date.parse(NOW));
const args = ['--pct', '60', '--reset', 'Mon 09:00', '--pace', '24h', '--dir', dir, '--now', NOW];
const r = cp.spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'lake-limit.js'), ...args], { env: Object.assign({}, process.env, { TZ: 'UTC' }), encoding: 'utf8' });
fs.mkdirSync(path.join(__dirname, '..', 'examples'), { recursive: true });
fs.writeFileSync(path.join(__dirname, '..', 'examples', 'sample-output.txt'), r.stdout);
process.stdout.write(r.stdout + r.stderr);
fs.rmSync(dir, { recursive: true, force: true });
