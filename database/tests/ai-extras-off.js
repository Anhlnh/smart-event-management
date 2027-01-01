#!/usr/bin/env node
// AI_EXTRAS tắt (mặc định của bản deploy): web không còn sinh poster và nhãn cảm xúc. Chạy trong npm run test:ai.
const assert = require('node:assert/strict');
process.env.AI_EXTRAS = 'false';
const db = require('../../src/config/db');
const { Browser, startApp } = require('./_browser');

async function main() {
  const owned = await db.one(
    `SELECT e.id FROM events e JOIN users u ON u.email = 'organizer@sems.local'
       JOIN organizer_profiles o ON o.user_id = u.id AND o.id = e.organizer_id
      WHERE e.status = 'ended' ORDER BY (SELECT COUNT(*) FROM feedbacks f WHERE f.event_id = e.id) DESC LIMIT 1`,
  );
  const app = startApp();
  try {
    const org = new Browser(app.base);
    await org.login('organizer@sems.local');
    let r = await org.req('/organizer/events/1/edit');
    assert.equal(r.status, 200);
    assert.doesNotMatch(r.html, /posterModal|organizer-poster\.js/);
    for (const path of ['/api/organizer/ai/posters', '/api/organizer/ai/posters/choose']) {
      r = await org.api('POST', path, { event_id: 1 });
      assert.equal(r.status, 404, path);
    }
    r = await org.req(`/organizer/stats?event_id=${owned.id}`);
    assert.equal(r.status, 200);
    assert.doesNotMatch(r.html, /chSentiment|Cảm xúc/);
    assert.match(r.html, /Xem danh sách phản hồi/);
    r = await org.req(`/organizer/events/${owned.id}/feedback?sentiment=positive`);
    assert.equal(r.status, 200);
    assert.doesNotMatch(r.html, /Lọc theo cảm xúc|Chưa phân tích|theo số sao|gán nhãn/);
    r = await org.req('/about');
    assert.doesNotMatch(r.html, /poster bằng mô hình|cảm xúc/);
    console.info('  ✔ AI_EXTRAS tắt: không còn nút, biểu đồ, bộ lọc; API poster trả 404');
  } finally {
    app.close();
  }
}

main()
  .catch((err) => {
    console.error(`✘ ${err.stack}`);
    process.exitCode = 1;
  })
  .finally(() => process.exit(process.exitCode || 0));
