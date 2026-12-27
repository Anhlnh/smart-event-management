#!/usr/bin/env node
// AI05: gắn nhãn cảm xúc hàng loạt cho phản hồi trong CSDL (.env). Dùng sau khi nạp seed hoặc khi đổi SENTIMENT_MODEL.
//   npm run ai:sentiment                 # chỉ phản hồi chưa có nhãn hoặc đang gán theo sao
//   npm run ai:sentiment -- --all        # gắn lại tất cả
//   npm run ai:sentiment -- --event 17   # chỉ một sự kiện
// Khi ai-service lỗi, giữ nhãn mô hình đã có và gán theo sao cho phản hồi còn thiếu.
const { parseArgs } = require('node:util');
const db = require('../src/config/db');
const { relabelAll } = require('../src/ai/sentiment');

function options(args) {
  let values;
  try {
    ({ values } = parseArgs({
      args,
      options: { all: { type: 'boolean' }, event: { type: 'string', multiple: true } },
    }));
  } catch {
    throw new Error('Cách dùng: npm run ai:sentiment -- [--all] [--event <mã sự kiện>]');
  }
  const { all, event } = values;
  if (event && (event.length !== 1 || !/^[1-9]\d*$/.test(event[0]))) {
    throw new Error('Chỉ nhập một mã sự kiện là số nguyên dương.');
  }
  return { onlyMissing: !all, eventId: event && Number(event[0]) };
}

async function run(args) {
  const { onlyMissing, eventId } = options(args);
  const { total, model, rating } = await relabelAll({ onlyMissing, eventId });
  const scoped = eventId !== undefined;
  const where = scoped ? 'WHERE event_id = ?' : '';
  const sql = `SELECT sentiment, COUNT(*) AS n FROM feedbacks ${where} GROUP BY sentiment ORDER BY sentiment`;
  const counts = await db.query(sql, scoped ? [eventId] : []);
  const scope = scoped ? `Sự kiện ${eventId}` : 'Tất cả sự kiện';
  console.info(
    `${scope} có ${total} phản hồi được chọn, ${model} gán bằng mô hình, ${rating} theo sao, ${total - model - rating} bỏ qua.`,
  );
  const summary = counts.map((c) => `${c.sentiment ?? 'chưa gán'} ${c.n}`).join(', ');
  console.info(summary ? `Phân bố hiện tại: ${summary}` : 'Chưa có phản hồi.');
}

if (require.main === module) {
  run(process.argv.slice(2))
    .catch((err) => {
      console.error(err.message);
      process.exitCode = 1;
    })
    .finally(() => db.pool.end());
}

module.exports = { run };
