#!/usr/bin/env node
// Nạp kho tìm kiếm AI01 (sự kiện published/ended, video, diễn giả) từ MySQL sang ai-service, giống lúc server khởi động.
// Chạy trước eval_search.py:  node scripts/evaluation/build-index.js
const { db } = require('./_common');
const { rebuildIndex } = require('../../src/modules/events/events.search');

(async () => {
  const indexed = await rebuildIndex();
  console.info(`[AI01] Đã gửi ${indexed} tài liệu vào kho tìm kiếm của ai-service.`);
  await db.pool.end();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
