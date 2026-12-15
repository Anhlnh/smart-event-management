#!/usr/bin/env node
// AI05: gắn nhãn cảm xúc hàng loạt cho phản hồi trong CSDL (.env). Dùng sau khi nạp seed hoặc khi đổi SENTIMENT_MODEL.
//   npm run ai:sentiment                 # chỉ phản hồi chưa có nhãn hoặc đang gán theo sao
//   npm run ai:sentiment -- --all        # gắn lại tất cả
//   npm run ai:sentiment -- --event 17   # chỉ một sự kiện
// ai-service tắt thì phản hồi được gán theo số sao (sentiment_model = 'rating').
const db = require('../src/config/db');
const { relabelAll } = require('../src/ai/sentiment');

async function main() {
  const args = process.argv.slice(2);
  const eventIdx = args.indexOf('--event');
  const eventId = eventIdx >= 0 ? Number(args[eventIdx + 1]) : undefined;
  const { total, model, rating } = await relabelAll({ onlyMissing: !args.includes('--all'), eventId });
  const counts = await db.query('SELECT sentiment, COUNT(*) AS n FROM feedbacks GROUP BY sentiment ORDER BY sentiment');
  console.info(`Đã xử lý ${total} phản hồi: ${model} bằng mô hình, ${rating} theo số sao.`);
  console.info(`Phân bố hiện tại: ${counts.map((c) => `${c.sentiment ?? 'chưa gán'} ${c.n}`).join(', ')}`);
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => db.pool.end());
