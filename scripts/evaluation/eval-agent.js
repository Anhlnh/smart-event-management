#!/usr/bin/env node
// AI02 — Đánh giá agent trên datasets/agent.json: hàm được gọi ĐẦU TIÊN có đúng không, tham số có đúng không.
// Cần: MySQL đã nạp seed, GEMINI_API_KEY thật, ai-service đang chạy và đã build-index (search_events, ask_event_docs).
//   node scripts/evaluation/eval-agent.js [--delay 4000] [--only a01,a02] [--retry-errors]
// --retry-errors: chỉ chạy lại các câu bị lỗi dịch vụ (503/429) trong results/agent.csv cũ rồi ghi đè kết quả gộp.
// Ghi results/agent.csv và results/agent_summary.json.
const crypto = require('crypto');
const { TOOLS } = require('../../src/ai/agent/tools');

const schemas = new Map(TOOLS.map((tool) => [tool.name, tool.parametersJsonSchema]));
const normalize = (value) => String(value).trim().toLowerCase();

function hasValue(value, type) {
  if (type !== 'integer') return typeof value === 'string' && value.trim() !== '';
  const number = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
  return Number.isSafeInteger(number) && number > 0;
}

function judge(expect, first, error) {
  // Chỉ một lượt thành công mới có thể được tính đúng khi nhãn cho phép không gọi hàm.
  if (error) return { toolOk: false, argsOk: false, missing: [] };
  const accepted = Array.isArray(expect.tool) ? expect.tool : [expect.tool];
  if (!first) {
    const allowed = accepted.includes(null);
    return { toolOk: allowed, argsOk: allowed, missing: [] };
  }
  const schema = schemas.get(first.name);
  if (!schema || !accepted.includes(first.name)) return { toolOk: false, argsOk: false, missing: [] };
  const args = first.args || {};
  const fixed = expect.args || {};
  // Với nhãn nhiều lựa chọn (a40), chỉ xét tham số bắt buộc của hàm thực sự được gọi.
  const keys = new Set([...Object.keys(fixed), ...(expect.args_present || []), ...(schema.required || [])]);
  const missing = [...keys].filter((key) => {
    const value = args[key];
    if (!hasValue(value, schema.properties[key]?.type)) return true;
    return Object.hasOwn(fixed, key) && normalize(value) !== normalize(fixed[key]);
  });
  return { toolOk: true, argsOk: missing.length === 0, missing };
}

async function main() {
  const {
    db,
    readJson,
    readCsv,
    mergeRetry,
    sleep,
    writeCsv,
    writeJson,
    sessionUser,
    withRetry,
    pct,
    arg,
  } = require('./_common');
  const env = require('../../src/config/env');
  const { runAgentTurn } = require('../../src/ai/agent');
  const items = readJson('agent.json');
  const retryErrors = process.argv.includes('--retry-errors');
  const old = retryErrors ? readCsv('agent.csv') : [];
  const only = retryErrors
    ? old.filter((r) => r.error).map((r) => r.id)
    : (arg('only', '') || '').split(',').filter(Boolean);
  if (retryErrors && !only.length) {
    console.info('Không có câu nào bị lỗi trong results/agent.csv.');
    await db.pool.end();
    return;
  }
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
      error = `${err.code || ''} ${err.message}`.trim() || 'Lượt đánh giá thất bại';
    }
    const v = judge(it.expect, first, error);
    rows.push({
      id: it.id,
      user: it.user,
      message: it.message,
      expected_tool: Array.isArray(it.expect.tool) ? it.expect.tool.map(String).join(' / ') : String(it.expect.tool),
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
  const all = retryErrors ? mergeRetry(old, rows, (r) => r.id) : rows;
  writeCsv('agent.csv', all);
  const n = all.length;
  const answered = all.filter((r) => !r.error);
  const summary = {
    feature: 'AI02',
    model: env.gemini.modelMain,
    items: n,
    errors: n - answered.length,
    tool_accuracy: pct(all.filter((r) => Number(r.tool_ok)).length, n),
    tool_and_args_accuracy: pct(all.filter((r) => Number(r.args_ok)).length, n),
    // Bỏ các câu lỗi dịch vụ (Gemini quá tải): đo đúng khả năng chọn hàm của mô hình.
    tool_accuracy_answered: pct(answered.filter((r) => Number(r.tool_ok)).length, answered.length),
    tool_and_args_accuracy_answered: pct(answered.filter((r) => Number(r.args_ok)).length, answered.length),
    avg_ms: Math.round(all.reduce((s, r) => s + Number(r.ms), 0) / Math.max(n, 1)),
    per_tool: {},
  };
  for (const r of all) {
    const k = r.expected_tool;
    summary.per_tool[k] = summary.per_tool[k] || { n: 0, ok: 0 };
    summary.per_tool[k].n += 1;
    summary.per_tool[k].ok += Number(r.tool_ok);
  }
  writeJson('agent_summary.json', summary);
  console.info(summary);
  await db.pool.end();
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { judge };
