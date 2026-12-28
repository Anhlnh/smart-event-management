#!/usr/bin/env node
// AI02 — Đánh giá agent trên datasets/agent.json: hàm được gọi ĐẦU TIÊN có đúng không, tham số có đúng không.
// Cần: MySQL đã nạp seed, GEMINI_API_KEY thật, ai-service đang chạy và đã build-index (search_events, ask_event_docs).
//   node scripts/evaluation/eval-agent.js [--delay 4000] [--only a01,a02 | --resume | --retry-errors]
// --resume: bổ sung câu còn thiếu sau khi thử một nhóm hoặc khi bị gián đoạn.
// --retry-errors: chỉ chạy lại các câu bị lỗi dịch vụ (503/429) trong results/agent.csv cũ rồi ghi đè kết quả gộp.
// Ghi results/agent.csv và results/agent_summary.json.
const crypto = require('crypto');
const { parseToolArgs } = require('../../src/ai/agent/arguments');
const normalize = (value) => String(value).trim().toLowerCase();

function judge(expect, first, error) {
  // Chỉ một lượt thành công mới có thể được tính đúng khi nhãn cho phép không gọi hàm.
  if (error) return { toolOk: false, argsOk: false, missing: [] };
  const accepted = Array.isArray(expect.tool) ? expect.tool : [expect.tool];
  if (!first) {
    const allowed = accepted.includes(null);
    return { toolOk: allowed, argsOk: allowed, missing: [] };
  }
  const parsed = parseToolArgs(first.name, first.args);
  if (!parsed || !accepted.includes(first.name)) return { toolOk: false, argsOk: false, missing: [] };
  const fixed = expect.args || {};
  // Chấm cả bộ lọc sai do mô hình tự thêm dù nhãn không yêu cầu bộ lọc đó.
  const keys = new Set([...Object.keys(fixed), ...(expect.args_present || []), ...Object.keys(parsed.errors)]);
  const missing = [...keys].filter((key) => {
    if (Object.hasOwn(parsed.errors, key) || !Object.hasOwn(parsed.values, key)) return true;
    return Object.hasOwn(fixed, key) && normalize(parsed.values[key]) !== normalize(fixed[key]);
  });
  return { toolOk: true, argsOk: missing.length === 0, missing };
}

const expectedTool = (it) =>
  Array.isArray(it.expect.tool) ? it.expect.tool.map(String).join(' / ') : String(it.expect.tool);

function planAgent(items, old, { only, resume, retryErrors }) {
  if ([only !== undefined, resume, retryErrors].filter(Boolean).length > 1) {
    throw new Error('Chỉ chọn một trong --only, --resume và --retry-errors.');
  }
  const ids = new Map(items.map((it) => [it.id, it]));
  const selected = only?.split(',').map((id) => id.trim());
  if (selected && (selected.some((id) => !ids.has(id)) || new Set(selected).size !== selected.length)) {
    throw new Error('Kiểm tra lại mã câu trong --only, không dùng mã trống, lạ hoặc trùng.');
  }
  const previous = new Map();
  for (const row of old) {
    const it = ids.get(row.id);
    if (
      !it ||
      previous.has(row.id) ||
      row.message !== it.message ||
      row.user !== it.user ||
      row.expected_tool !== expectedTool(it)
    ) {
      throw new Error('Kết quả cũ không khớp bộ câu hỏi AI02. Lưu riêng và chạy lại cả bộ.');
    }
    previous.set(row.id, row);
  }
  if (selected && old.some((row) => !selected.includes(row.id))) {
    throw new Error('--only sẽ làm mất các câu đã đo. Hãy lưu riêng kết quả hoặc dùng --resume.');
  }
  return items.filter((it) => {
    if (retryErrors) return Boolean(previous.get(it.id)?.error);
    if (resume) return !previous.has(it.id);
    return !selected || selected.includes(it.id);
  });
}

async function main() {
  const { db, readJson, readCsv, sleep, writeCsv, writeJson, sessionUser, withRetry, pct, arg } = require('./_common');
  const env = require('../../src/config/env');
  const { runAgentTurn } = require('../../src/ai/agent');
  const items = readJson('agent.json');
  const retryErrors = process.argv.includes('--retry-errors');
  const resume = process.argv.includes('--resume');
  const only = process.argv.includes('--only') ? arg('only') || '' : undefined;
  const old = retryErrors || resume || only !== undefined ? readCsv('agent.csv') : [];
  const pending = planAgent(items, old, { only, resume, retryErrors });
  if (retryErrors && !old.length) throw new Error('Chưa có agent.csv để thử lại.');
  const delay = Number(arg('delay', 4000));
  if (!Number.isFinite(delay) || delay < 0) throw new Error('--delay cần là số mili giây không âm.');
  const attendee = pending.some((it) => it.user === 'attendee') ? await sessionUser('attendee@sems.local') : null;
  const rows = new Map(old.map((r) => [r.id, r]));
  const ordered = () => items.map((it) => rows.get(it.id)).filter(Boolean);
  for (const it of pending) {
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
        first = { name: tools[0].content, args: p?.args };
      }
    } catch (err) {
      error = `${err.code || ''} ${err.message}`.trim() || 'Lượt đánh giá thất bại';
    }
    const v = judge(it.expect, first, error);
    rows.set(it.id, {
      id: it.id,
      user: it.user,
      message: it.message,
      expected_tool: expectedTool(it),
      got_tool: first ? first.name : 'null',
      got_args: JSON.stringify(first ? first.args : {}),
      tool_ok: v.toolOk ? 1 : 0,
      args_ok: v.toolOk && v.argsOk ? 1 : 0,
      missing_args: v.missing.join('|'),
      tool_calls: calls,
      ms: Date.now() - started,
      reply,
      error,
    });
    writeCsv('agent.csv', ordered());
    console.info(`${it.id} ${v.toolOk ? '✔' : '✘'} ${first ? first.name : 'null'} ${error}`);
    if (it !== pending.at(-1)) await sleep(delay);
  }
  const all = ordered();
  const n = all.length;
  const answered = all.filter((r) => !r.error);
  const summary = {
    feature: 'AI02',
    model: env.gemini.modelMain,
    items: n,
    expected_items: items.length,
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

module.exports = { judge, planAgent };
