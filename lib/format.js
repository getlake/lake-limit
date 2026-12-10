'use strict';
const { DAY, H } = require('./core');

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const p2 = (n) => String(n).padStart(2, '0');

const fmtTok = (n) => (n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(Math.round(n)));
const fmtPct = (p) => (p >= 10 ? Math.round(p) : p.toFixed(1)) + '%';
const fmtDur = (h) => { if (h < 1) return Math.max(1, Math.round(h * 60)) + ' min'; if (h < 48) return (h < 10 ? h.toFixed(1) : Math.round(h)) + ' h'; return (h / 24).toFixed(1) + ' days'; };
function fmtWhen(t, now) {
  if (t - now > 14 * DAY) return 'more than two weeks from now';
  const d = new Date(t);
  return WD[d.getDay()] + ' ' + d.getDate() + ' ' + MON[d.getMonth()] + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
}
const trunc = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const padR = (s, n) => s + ' '.repeat(Math.max(0, n - s.length));
const padL = (s, n) => ' '.repeat(Math.max(0, n - s.length)) + s;

function tz() { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (_) { return ''; } }

function table(rows, total, cap) {
  const nameW = Math.min(36, Math.max(8, ...rows.map((r) => r.name.length)));
  return rows.map((e) => '  ' + padR(trunc(e.name, nameW), nameW) + '  ' + padL(fmtTok(e.units), 7) + '  ' + padL(fmtPct(e.units / total * 100), 5) + (cap ? '  ≈' + fmtPct(e.units / cap * 100) + ' of cap' : '')).join('\n');
}

const FOOTER = 'Web version + alerts waitlist: https://getlake.dev/weekly-limit/?utm_source=npm&utm_medium=cli&utm_campaign=wl1';
const CAVEAT = 'Estimate only. One machine only. Anthropic does not publish the weekly limit; Settings > Usage is the real meter.';

function report(a, cfg) {
  const now = a.now; const L = [];
  const metricName = { nocache: 'input + output + cache-write tokens (cache reads excluded)', all: 'all tokens, including cache reads', out: 'output tokens only' }[cfg.metric] || '';
  L.push('lake-limit: Claude weekly limit estimate');
  L.push('='.repeat(40));
  L.push('Window   ' + fmtWhen(a.win.start, now) + (a.win.known ? ' (last reset)' : ' (last 7 days, reset unknown)') + ' to now' + (tz() ? ' [' + tz() + ']' : ''));
  L.push('Counting ' + metricName);
  L.push('Reading  ' + a.st.files + ' file(s), ' + a.msgs + ' messages in window (' + a.st.dup + ' repeated lines merged' + (a.st.bad ? ', ' + a.st.bad + ' unreadable skipped' : '') + ')');
  L.push('');
  L.push('Used          ' + fmtTok(a.total) + ' tokens (' + cfg.pct + '% of your weekly limit, as you entered it)');
  L.push('Inferred cap  ≈' + fmtTok(a.cap) + ' tokens per week  (= used / ' + cfg.pct + '%)');
  L.push('');
  const pr = a.pr; const c = a.chosen; let head;
  if (pr.kind === 'over') head = 'You are already at your cap.';
  else if (pr.kind === 'idle') head = 'No projection: no usage at the ' + c.label.toLowerCase() + ' pace. Try --pace since.';
  else if (pr.kind === 'safe') head = 'Not before your reset. At the ' + c.label.toLowerCase() + ' pace you finish the week at about ' + fmtPct(Math.min(pr.endPct, 99.9)) + ' (reset ' + fmtWhen(a.win.end, now) + ').';
  else {
    head = fmtWhen(pr.hit, now) + ', about ' + fmtDur(pr.hours) + ' from now';
    if (a.win.end) head += ', ' + fmtDur((a.win.end - pr.hit) / H) + ' BEFORE your reset on ' + fmtWhen(a.win.end, now);
    else head += ' (reset time unknown, pass --reset "Mon 09:00" to compare)';
    head += '.';
  }
  L.push('Projected 100%  ' + head);
  L.push('Pace used       ' + c.label + ' (constant rate)');
  L.push('');
  L.push('Pace scenarios');
  L.push('  ' + padR('Pace', 22) + padR('Tokens/hour', 13) + padR('Projected 100%', 30) + 'Week ends at');
  a.paces.forEach((p) => {
    const r = p.proj;
    const hit = r.kind === 'hit' ? fmtWhen(r.hit, now) : r.kind === 'safe' ? 'not before reset' : r.kind === 'over' ? 'already there' : 'no usage';
    L.push('  ' + padR(p.label, 22) + padR(fmtTok(p.pace), 13) + padR(hit, 30) + (r.endPct != null ? '≈' + fmtPct(r.endPct) : '-'));
  });
  const sec = (title, rows) => { L.push(''); L.push(title); L.push(table(rows.slice(0, 5), a.total, a.cap)); };
  sec('Top 5 by model', a.byModel);
  sec('Top 5 by project', a.byProject);
  sec('Top 5 by subagent', a.bySub);
  L.push('');
  L.push('Biggest sessions');
  a.sessions.slice(0, 5).forEach((s) => {
    L.push('  ' + padR(s.id.slice(0, 8), 9) + padR(trunc(s.project, 28), 29) + padL(fmtTok(s.units), 7) + '  ' + padL(fmtPct(s.units / a.total * 100), 5) + '  ≈' + fmtPct(s.units / a.cap * 100) + ' of cap' + (s.sub ? '  (' + fmtPct(s.sub / s.units * 100) + ' subagents)' : ''));
  });
  L.push('');
  L.push(CAVEAT);
  L.push(FOOTER);
  return L.join('\n') + '\n';
}

module.exports = { report, fmtTok, fmtPct, fmtDur, fmtWhen, FOOTER, CAVEAT };
