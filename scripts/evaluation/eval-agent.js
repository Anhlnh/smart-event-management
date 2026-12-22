#!/usr/bin/env node
// AI02 — Đánh giá agent trên datasets/agent.json: hàm được gọi ĐẦU TIÊN có đúng không, tham số có đúng không.
// Cần: MySQL đã nạp seed, GEMINI_API_KEY thật, ai-service đang chạy và đã build-index (search_events, ask_event_docs).
//   node scripts/evaluation/eval-agent.js [--delay 4000] [--only a01,a02]
// Ghi results/agent.csv và results/agent_summary.json.
const crypto = require('crypto');
const { db, readJson, sleep, writeCsv, writeJson, sessionUser, withRetry, pct, arg } = require('./_common');
const { runAgentTurn } = require('../../src/ai/agent');

const sameValue = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

function judge(expect, first) {
  const accepted = Array.isArray(expect.tool) ? expect.tool : [expect.tool];
  const got = first ? first.name : null;
  const toolOk = accepted.includes(got);
  if (!toolOk || !first) return { toolOk, argsOk: toolOk, missing: [] };
  const args = first.args || {};
  const missing = [
    ...Object.entries(expect.args || {})
      .filter(([k, v]) => !(k in args) || !sameValue(args[k], v))
      .map(([k]) => k),
    ...(expect.args_present || []).filter((k) => args[k] === undefined || args[k] === ''),
  ];
  return { toolOk, argsOk: missing.length === 0, missing };
}

(async () => {
  const items = readJson('agent.json');
  const only = (arg('only', '') || '').split(',').filter(Boolean);
  const delay = Number(arg('delay', 4000));
  const attendee = await sessionUser('attendee@sems.local');
  const rows = [];
  for (const it of items.filter((x) => !only.length || only.includes(x.id))) {
    const user = it.user === 'attendee' ? attendee : null;
    const started = Date.now();
    let reply = '';
    let first = null;
    let calls = 0;
    let error = '';
    try {
      const out = await withRetry(() => runAgentTurn({ user, guestKey: crypto.randomUUID(), message: it.message }));
      reply = out.reply;
      const tools = await db.query(
        "SELECT content, payload FROM chat_messages WHERE session_id = ? AND sender = 'tool' ORDER BY id",
        [out.session_id],
      );
      calls = tools.length;
      if (tools.length) {
        const p = typeof tools[0].payload === 'string' ? JSON.parse(tools[0].payload) : tools[0].payload;
        first = { name: tools[0].content, args: (p && p.args) || {} };
      }
    } catch (err) {
      error = `${err.code || ''} ${err.message}`.trim();
    }
    const v = judge(it.expect, first);
    rows.push({
      id: it.id,
      user: it.user,
      message: it.message,
      expected_tool: Array.isArray(it.expect.tool) ? it.expect.tool.join('|') : String(it.expect.tool),
      got_tool: first ? first.name : 'null',
      got_args: first ? first.args : {},
      tool_ok: v.toolOk ? 1 : 0,
      args_ok: v.toolOk && v.argsOk ? 1 : 0,
      missing_args: v.missing.join('|'),
      tool_calls: calls,
      ms: Date.now() - started,
      reply,
      error,
    });
    console.info(`${it.id} ${v.toolOk ? '✔' : '✘'} ${first ? first.name : 'null'} ${error}`);
    await sleep(delay);
  }
  writeCsv('agent.csv', rows);
  const n = rows.length;
  const done = rows.filter((r) => !r.error).length;
  const summary = {
    feature: 'AI02',
    model: process.env.GEMINI_MODEL_MAIN,
    items: n,
    errors: n - done,
    tool_accuracy: pct(rows.filter((r) => r.tool_ok).length, n),
    tool_and_args_accuracy: pct(rows.filter((r) => r.args_ok).length, n),
    avg_ms: Math.round(rows.reduce((s, r) => s + r.ms, 0) / Math.max(n, 1)),
    per_tool: {},
  };
  for (const r of rows) {
    const k = r.expected_tool;
    summary.per_tool[k] = summary.per_tool[k] || { n: 0, ok: 0 };
    summary.per_tool[k].n += 1;
    summary.per_tool[k].ok += r.tool_ok;
  }
  writeJson('agent_summary.json', summary);
  console.info(summary);
  await db.pool.end();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
