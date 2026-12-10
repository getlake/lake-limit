'use strict';
// Builds a SYNTHETIC Claude Code logs folder (fake projects, fake ids, made-up token counts). Not real data.
const fs = require('node:fs');
const path = require('node:path');

function rng(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }

function line(o) { return JSON.stringify(o); }

function writeFixture(root, now) {
  const H = 3600000; const rand = rng(42);
  const projects = [
    { dir: '-work-acme-shop-api', cwd: '/work/acme/shop-api', weight: 5 },
    { dir: '-work-acme-web-app', cwd: '/work/acme/web-app', weight: 3 },
    { dir: '-work-demo-notes-cli', cwd: '/work/demo/notes-cli', weight: 1 },
  ];
  const models = ['claude-sonnet-4-5-20250929', 'claude-opus-4-5-20251101', 'claude-haiku-4-5-20251001'];
  let n = 0; const expected = { msgs: 0, tokens: 0 };
  projects.forEach((p, pi) => {
    fs.mkdirSync(path.join(root, p.dir), { recursive: true });
    for (let s = 0; s < 2; s++) {
      const sid = 'sess' + pi + s + '-0000-4000-8000-00000000000' + s;
      const rows = [];
      const count = 8 + p.weight * 4;
      for (let k = 0; k < count; k++) {
        const t = now - (rand() * 60 + k * 1.5 * (pi + 1)) * H; // within ~ the last 3 days
        const id = 'msg_' + (++n);
        const rec = {
          type: 'assistant', timestamp: new Date(t).toISOString(), cwd: p.cwd, sessionId: sid, requestId: 'req_' + n, uuid: 'u' + n,
          message: { id, model: models[(k + s) % (pi === 2 ? 3 : 2)], usage: { input_tokens: 200 + Math.floor(rand() * 800), output_tokens: 500 + Math.floor(rand() * 4000) * p.weight, cache_creation_input_tokens: Math.floor(rand() * 30000) * p.weight, cache_read_input_tokens: Math.floor(rand() * 200000) } },
        };
        rows.push(line(rec)); expected.msgs++; expected.tokens += rec.message.usage.input_tokens + rec.message.usage.output_tokens + rec.message.usage.cache_creation_input_tokens;
        if (k % 4 === 0) rows.push(line(rec)); // streamed duplicate of the same message: must be merged
      }
      rows.push('{not valid json "usage" "assistant" ................');
      fs.writeFileSync(path.join(root, p.dir, sid + '.jsonl'), rows.join('\n') + '\n');
      if (pi < 2 && s === 0) {
        const sub = path.join(root, p.dir, sid, 'subagents'); fs.mkdirSync(sub, { recursive: true });
        const aid = 'a' + pi + 'bc1234ef';
        fs.writeFileSync(path.join(sub, 'agent-' + aid + '.meta.json'), JSON.stringify({ agentType: pi === 0 ? 'code-reviewer' : 'Explore' }));
        const srows = [];
        for (let k = 0; k < 6; k++) {
          const t = now - (3 + k * 5) * H; const id = 'msg_' + (++n);
          const rec = { type: 'assistant', isSidechain: true, agentId: aid, timestamp: new Date(t).toISOString(), cwd: p.cwd, sessionId: sid, requestId: 'req_' + n, uuid: 'u' + n,
            message: { id, model: models[1], usage: { input_tokens: 300, output_tokens: 3000 + k * 500, cache_creation_input_tokens: 40000, cache_read_input_tokens: 90000 } } };
          srows.push(line(rec)); expected.msgs++; expected.tokens += 300 + 3000 + k * 500 + 40000;
        }
        fs.writeFileSync(path.join(sub, 'agent-' + aid + '.jsonl'), srows.join('\n') + '\n');
      }
    }
  });
  // not counted: synthetic model, and a message older than 8 days
  fs.writeFileSync(path.join(root, projects[0].dir, 'extra.jsonl'), [
    line({ type: 'assistant', timestamp: new Date(now - H).toISOString(), cwd: projects[0].cwd, sessionId: 'x', requestId: 'r', message: { id: 'msg_syn', model: '<synthetic>', usage: { input_tokens: 999999, output_tokens: 999999 } } }),
    line({ type: 'assistant', timestamp: new Date(now - 20 * 24 * H).toISOString(), cwd: projects[0].cwd, sessionId: 'x', requestId: 'r2', message: { id: 'msg_old', model: models[0], usage: { input_tokens: 999999, output_tokens: 999999 } } }),
  ].join('\n') + '\n');
  return expected;
}

module.exports = { writeFixture };
