'use strict';
// Parsing and math ported from the web predictor (https://getlake.dev/weekly-limit/), kept equivalent on purpose.
// Everything here is local: no network, no telemetry.
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const H = 3600000;
const DAY = 86400000;
const num = (v) => (typeof v === 'number' && isFinite(v) && v > 0 ? v : 0);

// ---------- time ----------
function lastReset(now, wd, hhmm) {
  const p = (hhmm || '00:00').split(':');
  const d = new Date(now);
  d.setHours(+p[0] || 0, +p[1] || 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() - wd + 7) % 7));
  if (d.getTime() > now) d.setDate(d.getDate() - 7);
  return d;
}

// ---------- parsing ----------
const modelLabel = (m) => String(m).replace(/-\d{8}$/, '');
const base = (p) => String(p || '').replace(/\\/g, '/').split('/').filter(Boolean);
const projectFromCwd = (cwd) => { const s = base(cwd); return s.length ? s.slice(-2).join('/') : ''; };
const projectFromPath = (p) => {
  const s = base(p); const i = s.lastIndexOf('projects');
  if (i >= 0 && s[i + 1] && !/\.jsonl?$/.test(s[i + 1])) return s[i + 1];
  return '';
};

function walk(dir, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile() && /\.(jsonl|meta\.json)$/i.test(e.name)) out.push(p);
  }
  return out;
}

function readLines(file, onLine) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
    rl.on('line', onLine);
    rl.on('close', resolve);
    rl.input.on('error', () => { rl.close(); });
  });
}

// Reads all .jsonl files under `dir`, de-duplicates assistant messages by message id (+ request id),
// and returns { recs, st, metas }. Anything older than `cutoff` is dropped.
async function parseDir(dir, cutoff) {
  const files = walk(dir, []);
  const metas = new Map();
  for (const f of files) {
    const m = /agent-([^/\\]+)\.meta\.json$/i.exec(f);
    if (!m) continue;
    try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); const label = j.agentType || j.description; if (label) metas.set(m[1], String(label).slice(0, 40)); } catch (_) {}
  }
  const map = new Map();
  const st = { files: 0, skippedOld: 0, lines: 0, bad: 0, dup: 0, msgs: 0, newest: 0 };
  const handle = (line, p) => {
    if (line.length < 30 || line.indexOf('"usage"') < 0 || line.indexOf('"assistant"') < 0) return;
    st.lines++;
    let o; try { o = JSON.parse(line); } catch (_) { st.bad++; return; }
    if (!o || o.type !== 'assistant' || !o.message || !o.message.usage) return;
    const m = o.message, u = m.usage, t = Date.parse(o.timestamp);
    if (!isFinite(t) || t < cutoff) return;
    if (!m.model || m.model === '<synthetic>') return;
    const id = m.id ? m.id + ':' + (o.requestId || '') : (o.uuid || '');
    const norm = String(p).replace(/\\/g, '/');
    const rec = {
      t, model: modelLabel(m.model),
      project: projectFromCwd(o.cwd) || projectFromPath(p) || '(unknown project)',
      session: String(o.sessionId || (p && base(p).pop()) || 'unknown').replace(/\.jsonl?$/, ''),
      agentId: o.agentId || (/\/subagents\/agent-([^/]+)\.jsonl$/.exec(norm) || [])[1] || '',
      side: o.isSidechain === true || !!o.agentId || /\/subagents\//.test(norm),
      i: num(u.input_tokens), o: num(u.output_tokens), cw: num(u.cache_creation_input_tokens), cr: num(u.cache_read_input_tokens),
    };
    if (id && map.has(id)) {
      const e = map.get(id); st.dup++;
      e.i = Math.max(e.i, rec.i); e.o = Math.max(e.o, rec.o); e.cw = Math.max(e.cw, rec.cw); e.cr = Math.max(e.cr, rec.cr);
      if (rec.side && !e.side) { e.side = true; e.agentId = rec.agentId; }
      return;
    }
    map.set(id || ('n' + map.size), rec); st.msgs++; if (t > st.newest) st.newest = t;
  };
  for (const f of files) {
    if (!/\.jsonl$/i.test(f)) continue;
    let mt = 0; try { mt = fs.statSync(f).mtimeMs; } catch (_) { continue; }
    if (mt && mt < cutoff) { st.skippedOld++; continue; }
    st.files++;
    await readLines(f, (l) => handle(l, f));
  }
  const recs = [...map.values()];
  recs.forEach((r) => { if (r.side) { const meta = metas.get(r.agentId); r.agentLabel = meta || (r.agentId ? 'subagent ' + String(r.agentId).slice(0, 7) : 'subagent'); } });
  return { recs, st, metas };
}

// ---------- model ----------
const METRICS = { nocache: (r) => r.i + r.o + r.cw, all: (r) => r.i + r.o + r.cw + r.cr, out: (r) => r.o };

function groupBy(list, keyFn) {
  const m = new Map();
  list.forEach((r) => { const k = keyFn(r); const e = m.get(k) || { name: k, units: 0, n: 0 }; e.units += r._u; e.n++; m.set(k, e); });
  return [...m.values()].sort((a, b) => b.units - a.units);
}

function project(used, cap, pace, now, end) {
  // returns { kind: 'over'|'idle'|'hit'|'safe', hit, hours, endPct }
  if (cap > 0 && used >= cap) return { kind: 'over' };
  if (!(pace > 0)) return { kind: 'idle' };
  const hours = (cap - used) / pace; const hit = now + hours * H;
  const endPct = end ? (used + pace * ((end - now) / H)) / cap * 100 : null;
  if (end && hit > end) return { kind: 'safe', hit, hours, endPct };
  return { kind: 'hit', hit, hours, endPct };
}

function paceSet(totalUnits, unitsIn, now, start) {
  const elapsed = Math.max((now - start) / H, 0.25);
  return [
    { id: 'since', label: 'Average since reset', hours: elapsed, units: totalUnits },
    { id: '72h', label: 'Last 72 hours', hours: Math.min(72, elapsed), units: unitsIn(Math.min(72, elapsed)) },
    { id: '24h', label: 'Last 24 hours', hours: Math.min(24, elapsed), units: unitsIn(Math.min(24, elapsed)) },
  ].map((p) => Object.assign(p, { pace: p.units / p.hours }));
}

// Parse "Mon 09:00", "monday 9am", "Fri" into { wd, time }. Returns null if invalid.
function parseReset(s) {
  if (s == null) return null;
  const days = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const m = /^\s*([a-z]+)\s*(?:(\d{1,2})(?::(\d{2}))?\s*([ap]m)?)?\s*$/i.exec(String(s));
  if (!m) return null;
  const wd = days.indexOf(m[1].slice(0, 3).toLowerCase());
  if (wd < 0 || m[1].length < 3) return null;
  let h = m[2] != null ? parseInt(m[2], 10) : 0; const min = m[3] != null ? parseInt(m[3], 10) : 0;
  if (m[4]) { if (h < 1 || h > 12) return null; h = (h % 12) + (m[4].toLowerCase() === 'pm' ? 12 : 0); }
  if (h > 23 || min > 59) return null;
  return { wd, time: String(h).padStart(2, '0') + ':' + String(min).padStart(2, '0') };
}

// Core analysis. cfg: { pct, wd (0-6|null), time, pace ('since'|'72h'|'24h'), metric ('nocache'|'all'|'out'), now }
function analyze(parsed, cfg) {
  const now = cfg.now; const metric = METRICS[cfg.metric] || METRICS.nocache;
  let win;
  if (cfg.wd == null) win = { start: now - 7 * DAY, end: null, known: false };
  else { const s = lastReset(now, cfg.wd, cfg.time); const e = new Date(s); e.setDate(e.getDate() + 7); win = { start: s.getTime(), end: e.getTime(), known: true }; }
  const inWin = parsed.recs.filter((r) => r.t >= win.start && r.t <= now + H);
  const out = { win, st: parsed.st, empty: false, zero: false };
  if (!inWin.length) { out.empty = true; return out; }
  inWin.forEach((r) => { r._u = metric(r); });
  const total = inWin.reduce((s, r) => s + r._u, 0);
  if (!(total > 0)) { out.zero = true; return out; }
  const cap = cfg.pct ? total / (cfg.pct / 100) : 0;
  const unitsIn = (h) => inWin.reduce((s, r) => s + (r.t >= now - h * H ? r._u : 0), 0);
  const ps = paceSet(total, unitsIn, now, win.start);
  const chosen = ps.find((p) => p.id === cfg.pace) || ps[0];
  const pr = cap ? project(total, cap, chosen.pace, now, win.end) : null;
  const byModel = groupBy(inWin, (r) => r.model);
  const byProject = groupBy(inWin, (r) => r.project);
  const main = inWin.filter((r) => !r.side), side = inWin.filter((r) => r.side);
  const mainU = main.reduce((s, r) => s + r._u, 0);
  const bySub = [{ name: 'Main thread (no subagent)', units: mainU }].concat(groupBy(side, (r) => r.agentLabel)).filter((e) => e.units > 0);
  const sess = new Map();
  inWin.forEach((r) => {
    const e = sess.get(r.session) || { id: r.session, project: r.project, units: 0, sub: 0, first: r.t, last: r.t };
    e.units += r._u; if (r.side) e.sub += r._u; e.first = Math.min(e.first, r.t); e.last = Math.max(e.last, r.t); sess.set(r.session, e);
  });
  const sessions = [...sess.values()].sort((a, b) => b.units - a.units);
  const pacesOut = ps.map((p) => Object.assign({}, p, { proj: cap ? project(total, cap, p.pace, now, win.end) : null }));
  return Object.assign(out, { now, total, cap, chosen, pr, paces: pacesOut, byModel, byProject, bySub, sessions, msgs: inWin.length, sideU: total - mainU });
}

module.exports = { H, DAY, lastReset, parseDir, parseReset, analyze, project, paceSet, groupBy, METRICS, modelLabel, projectFromCwd, projectFromPath };
