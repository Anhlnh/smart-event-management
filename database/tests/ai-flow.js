#!/usr/bin/env node
// Kiểm thử AI02 (agent) và AI03 (hỏi tài liệu) qua HTTP với Gemini giả + ai-service giả: npm run test:ai
// Không cần GEMINI_API_KEY hay GPU. Kiểm vòng lặp function calling, giới hạn 5 lần gọi tool, quyền theo session,
// lưu chat_messages/ai_logs, trích dẫn đúng trang, từ chối khi tài liệu không đề cập, và báo AI_UNAVAILABLE.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startFakeAiService, startFakeGemini } = require('./_fake_ai');

const fakeAi = startFakeAiService();
const fakeGemini = startFakeGemini();
Object.assign(process.env, {
  AI_SERVICE_URL: fakeAi.url,
  AI_SERVICE_TOKEN: 'test',
  GEMINI_API_KEY: 'test-key',
  GEMINI_BASE_URL: fakeGemini.url,
  GEMINI_MODEL_MAIN: 'fake-main',
  GEMINI_MODEL_LITE: 'fake-lite',
  AI_RATE_LIMIT_PER_MINUTE: '200',
  RAG_MIN_SCORE: '0.6',
  AI_EXTRAS: 'true',
});

const db = require('../../src/config/db');
const { indexDocument } = require('../../src/ai/rag/indexer');
const { Browser, startApp } = require('./_browser');

const HACKATHON = 6; // sự kiện Hackathon trong seed (organizer 2)
const created = { docId: null, sessions: [], cover: undefined };

async function main() {
  const startedAt = new Date(Date.now() - 1000);
  const doc = await db.query(
    `INSERT INTO event_documents (event_id, title, file_url, mime_type, status, uploaded_by)
     VALUES (?, 'Thể lệ Hackathon (test)', 'https://example.com/the-le.pdf', 'application/pdf', 'processing', 5)`,
    [HACKATHON],
  );
  created.docId = doc.insertId;
  const pdf = fs.readFileSync(path.join(__dirname, '../../scripts/evaluation/datasets/docs/the-le-hackathon.pdf'));
  await indexDocument(created.docId, pdf, { userId: 5 });
  const st = await db.one('SELECT status FROM event_documents WHERE id = ?', [created.docId]);
  assert.equal(st.status, 'ready', 'tài liệu đã lập chỉ mục bằng ai-service giả');

  const app = startApp();
  try {
    // ----------------------------------------------------------------- AI03
    const guest = new Browser(app.base);
    await guest.csrf('/');
    let r = await guest.api('POST', `/api/events/${HACKATHON}/ask`, { question: 'Tiêu chí chấm điểm và giải thưởng' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    let a = r.data.data;
    assert.equal(a.found, true);
    assert.match(a.answer, /^Theo tài liệu:/);
    assert.equal(a.citations.length, 1, 'bỏ trích dẫn trùng và số thứ tự không tồn tại');
    assert.deepEqual(Object.keys(a.citations[0]).sort(), ['document_id', 'page', 'title']);
    assert.equal(a.citations[0].page, 3, 'trích đúng trang có điều khoản chấm điểm');
    const ragReq = fakeGemini.state.requests.at(-1);
    assert.match(JSON.stringify(ragReq.contents), /<data source=/, 'đoạn tài liệu đi qua asData');
    console.info('  ✔ AI03: embed → cosine → rerank → Gemini, trích dẫn đúng trang 3, đoạn tài liệu bọc <data>');

    const before = fakeGemini.state.requests.length;
    r = await guest.api('POST', `/api/events/${HACKATHON}/ask`, { question: 'Giá vàng hôm nay bao nhiêu?' });
    a = r.data.data;
    assert.equal(a.found, false);
    assert.deepEqual(a.citations, []);
    assert.match(a.answer, /chưa đề cập/);
    assert.equal(fakeGemini.state.requests.length, before, 'không đoạn nào đạt ngưỡng thì không gọi Gemini');
    r = await guest.api('POST', '/api/events/1/ask', { question: 'Có cần mang laptop không?' });
    assert.equal(r.status, 404, 'sự kiện chưa có tài liệu');
    r = await guest.api('POST', '/api/events/999999/ask', { question: 'Có cần mang laptop không?' });
    assert.equal(r.status, 404);
    r = await guest.api('POST', `/api/events/${HACKATHON}/ask`, { question: 'a' });
    assert.equal(r.data.error.code, 'VALIDATION_ERROR');
    const draft = await db.one("SELECT id FROM events WHERE status = 'draft' LIMIT 1");
    r = await guest.api('POST', `/api/events/${draft.id}/ask`, { question: 'Sự kiện này ở đâu?' });
    assert.equal(r.status, 404, 'sự kiện chưa công bố không hỏi được');
    console.info('  ✔ AI03: ngoài tài liệu → "chưa đề cập" (không gọi LLM); chưa có tài liệu/không công bố → 404');

    fakeGemini.state.down = true;
    r = await guest.api('POST', `/api/events/${HACKATHON}/ask`, { question: 'Tiêu chí chấm điểm và giải thưởng' });
    assert.equal(r.status, 503);
    assert.equal(r.data.error.code, 'AI_UNAVAILABLE');
    fakeGemini.state.down = false;
    fakeAi.state.down = true;
    r = await guest.api('POST', `/api/events/${HACKATHON}/ask`, { question: 'Tiêu chí chấm điểm và giải thưởng' });
    assert.equal(r.data.error.code, 'AI_UNAVAILABLE');
    fakeAi.state.down = false;
    console.info('  ✔ Gemini hoặc ai-service lỗi → 503 AI_UNAVAILABLE, server không sập');

    // Gemini tắt hẳn: khung chat trả lời bằng tra từ khoá, không báo bận.
    fakeGemini.state.down = true;
    r = await guest.api('POST', '/api/agent/chat', { message: 'workshop học máy' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    created.sessions.push(r.data.data.session_id);
    assert.match(r.data.data.reply, /quá tải.*từ khoá/);
    assert.ok(r.data.data.cards.length >= 1, 'vẫn có thẻ sự kiện');
    r = await guest.api('POST', '/api/agent/chat', { message: 'Cách huỷ vé và hoàn tiền thế nào?' });
    assert.match(r.data.data.reply, /vé/i);
    assert.deepEqual(r.data.data.cards, [], 'hỏi cách dùng thì trả bài hướng dẫn');
    created.sessions.push(r.data.data.session_id);
    fakeGemini.state.down = false;
    console.info('  ✔ AI02: Gemini lỗi → tìm theo từ khoá hoặc trả bài hướng dẫn, không trả 503');

    // ----------------------------------------------------------------- AI02
    r = await guest.api('POST', '/api/agent/chat', { message: 'tìm workshop' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const g1 = r.data.data;
    assert.ok(g1.session_id > 0);
    created.sessions.push(g1.session_id);
    assert.ok(g1.cards.length >= 1, 'có thẻ sự kiện từ search_events');
    for (const c of g1.cards) {
      assert.deepEqual(Object.keys(c).sort(), ['cover_url', 'id', 'price_from', 'slug', 'start_at', 'title', 'type']);
      const ev = await db.one('SELECT status FROM events WHERE id = ?', [c.id]);
      assert.equal(ev.status, 'published', 'chỉ gợi ý sự kiện đã công bố');
    }
    assert.match(g1.reply, /^Kết quả search_events/);
    const agentReq = fakeGemini.state.requests.find((q) => q.tools);
    const decl = agentReq.tools[0].functionDeclarations.map((f) => f.name);
    assert.deepEqual(decl.sort(), [
      'ask_event_docs',
      'get_event_detail',
      'get_my_tickets',
      'handoff_to_staff',
      'search_events',
      'search_faq',
    ]);
    assert.match(JSON.stringify(agentReq.systemInstruction), /CHƯA đăng nhập/);

    r = await guest.api('POST', '/api/agent/chat', { session_id: g1.session_id, message: 'vé của tôi' });
    const g2 = r.data.data;
    assert.equal(g2.session_id, g1.session_id, 'khách giữ được phiên giữa các lượt');
    assert.match(g2.reply, /login_required/);
    assert.deepEqual(g2.cards, []);
    const histReq = fakeGemini.state.requests.filter((q) => q.tools).at(-2);
    assert.ok(histReq.contents.length >= 3, 'lượt sau có lịch sử của lượt trước');
    console.info('  ✔ AI02 khách: search_events → thẻ sự kiện published; giữ phiên; get_my_tickets nhắc đăng nhập');

    const b = new Browser(app.base);
    await b.login('attendee@sems.local');
    r = await b.api('POST', '/api/agent/chat', { message: 'vé của tôi' });
    const u1 = r.data.data;
    created.sessions.push(u1.session_id);
    assert.match(u1.reply, /"scope":"all","count":\d+/);
    assert.notEqual(u1.session_id, g1.session_id);
    r = await b.api('POST', '/api/agent/chat', { session_id: g1.session_id, message: 'tìm hackathon' });
    assert.notEqual(r.data.data.session_id, g1.session_id, 'không chiếm được phiên của người khác');
    created.sessions.push(r.data.data.session_id);

    r = await b.api('POST', '/api/agent/chat', { session_id: u1.session_id, message: `thể lệ #${HACKATHON}` });
    assert.match(r.data.data.reply, /^Theo tài liệu:/);
    assert.match(r.data.data.reply, /Thể lệ Hackathon \(test\), trang 3/);
    r = await b.api('POST', '/api/agent/chat', { session_id: u1.session_id, message: 'chính sách hoàn vé' });
    assert.match(r.data.data.reply, /^Kết quả search_faq: \{"articles":\[\{"title"/);
    r = await b.api('POST', '/api/agent/chat', { session_id: u1.session_id, message: `chi tiết #${HACKATHON}` });
    assert.match(r.data.data.reply, /"ticket_types":/);
    assert.equal(r.data.data.cards[0].id, HACKATHON);
    r = await b.api('POST', '/api/agent/chat', { session_id: u1.session_id, message: 'chi tiết #999999' });
    assert.match(r.data.data.reply, /Không tìm thấy sự kiện/);
    console.info(
      '  ✔ AI02: get_my_tickets theo session, ask_event_docs (AI03), search_faq, get_event_detail; không chiếm phiên',
    );

    const beforeTools = await db.one(
      "SELECT COUNT(*) AS n FROM chat_messages WHERE session_id = ? AND sender = 'tool'",
      [u1.session_id],
    );
    r = await b.api('POST', '/api/agent/chat', { session_id: u1.session_id, message: 'lặp mãi đi' });
    assert.equal(r.status, 200);
    const afterTools = await db.one(
      "SELECT COUNT(*) AS n FROM chat_messages WHERE session_id = ? AND sender = 'tool'",
      [u1.session_id],
    );
    assert.equal(afterTools.n - beforeTools.n, 5, 'tối đa 5 lần gọi tool mỗi lượt');
    assert.equal(r.data.data.reply, 'Mình dừng tra cứu ở đây nhé.', 'hết lượt thì gọi lần cuối không có tool');
    console.info('  ✔ AI02: dừng đúng sau 5 lần gọi tool, lần cuối không gửi tool');

    r = await b.api('POST', '/api/agent/chat', { session_id: u1.session_id, message: 'cho mình gặp nhân viên' });
    const h = r.data.data.handoff;
    assert.ok(h && h.support_session_id, 'AgentReply có handoff');
    const staff = await db.one('SELECT mode, status, parent_id FROM chat_sessions WHERE id = ?', [
      h.support_session_id,
    ]);
    assert.deepEqual(staff, { mode: 'staff', status: 'waiting', parent_id: u1.session_id });
    created.sessions.push(h.support_session_id);
    r = await b.api('POST', '/api/agent/handoff', { session_id: u1.session_id });
    assert.equal(r.data.data.support_session_id, h.support_session_id, 'đã có phiên hỗ trợ thì trả lại phiên đó');
    r = await guest.api('POST', '/api/agent/handoff', { session_id: g1.session_id });
    assert.equal(r.status, 401);
    console.info(
      '  ✔ AI02: handoff_to_staff tạo phiên hỗ trợ gắn lịch sử agent; POST /api/agent/handoff cần đăng nhập',
    );

    r = await b.api('POST', '/api/agent/chat', { message: '' });
    assert.equal(r.data.error.code, 'VALIDATION_ERROR');
    r = await b.api('POST', '/api/agent/chat', { message: 'x'.repeat(1001) });
    assert.equal(r.data.error.code, 'VALIDATION_ERROR');
    r = await b.api('POST', '/api/agent/chat', { message: 'viết hộ mình bài luận' });
    assert.match(r.data.data.reply, /chỉ hỗ trợ/);
    const msgs = await db.query('SELECT sender, payload FROM chat_messages WHERE session_id = ? ORDER BY id', [
      u1.session_id,
    ]);
    assert.ok(msgs.some((m) => m.sender === 'user') && msgs.some((m) => m.sender === 'agent'));
    const lastAgent = msgs.filter((m) => m.sender === 'agent').at(-1);
    assert.ok(lastAgent.payload && Array.isArray(lastAgent.payload.cards));
    const logs = await db.query(
      'SELECT feature, kind, status, COUNT(*) AS n FROM ai_logs WHERE created_at >= ? GROUP BY feature, kind, status',
      [startedAt],
    );
    const has = (f, k, s = 'ok') => logs.some((l) => l.feature === f && l.kind === k && l.status === s);
    assert.ok(
      has('AI03', 'embed') && has('AI03', 'rerank') && has('AI03', 'json'),
      'ai_logs có embed/rerank/json của AI03',
    );
    assert.ok(has('AI02', 'tool_call') && has('AI02', 'generate'), 'ai_logs có tool_call/generate của AI02');
    assert.ok(has('AI03', 'json', 'error'), 'lỗi Gemini cũng được ghi log');
    console.info('  ✔ Validate tin nhắn; câu ngoài phạm vi bị từ chối; chat_messages và ai_logs đầy đủ');

    // ----------------------------------------------------------------- AI04
    const upload = require('../../src/services/upload');
    const uploaded = [];
    upload.uploadDataUrl = async (dataUrl) => {
      uploaded.push(dataUrl.length);
      return { url: `https://res.cloudinary.com/test/covers/poster-${uploaded.length}.png` };
    };
    const coverBefore = await db.one('SELECT cover_url FROM events WHERE id = 1');
    created.cover = coverBefore.cover_url;
    const org = new Browser(app.base);
    await org.login('organizer@sems.local'); // organizer_id 1, sở hữu sự kiện 1, không sở hữu sự kiện 6
    const posterBody = {
      event_id: 1,
      title: 'Workshop học máy',
      description: 'Sinh viên học AI cùng nhau',
      style: 'vibrant',
      color: 'xanh navy',
    };
    r = await b.api('POST', '/api/organizer/ai/posters', posterBody);
    assert.equal(r.status, 403, 'người tham gia không dùng được');
    r = await org.api('POST', '/api/organizer/ai/posters', { ...posterBody, event_id: HACKATHON });
    assert.equal(r.status, 404, 'không sinh poster cho sự kiện của BTC khác');
    r = await org.api('POST', '/api/organizer/ai/posters', { ...posterBody, description: 'ngắn' });
    assert.equal(r.data.error.code, 'VALIDATION_ERROR');
    r = await org.api('POST', '/api/organizer/ai/posters', { ...posterBody, style: 'anime' });
    assert.equal(r.data.error.code, 'VALIDATION_ERROR');

    r = await org.api('POST', '/api/organizer/ai/posters', posterBody);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const gen = r.data.data;
    assert.equal(gen.images.length, 4);
    assert.deepEqual(
      gen.images.map((i) => i.index),
      [0, 1, 2, 3],
    );
    assert.equal(gen.prompt_source, 'gemini');
    assert.match(gen.prompt, /^Event banner background, students coding together/);
    assert.doesNotMatch(gen.prompt, /TEXT|logo|"/, 'bỏ chữ/logo/ngoặc kép model tự chèn');
    assert.match(gen.prompt, /bold saturated colors.*navy blue.*no text/);
    assert.equal(gen.hashes, undefined, 'không lộ mã băm ra trình duyệt');
    const sent = fakeAi.state.posterPrompts.at(-1);
    assert.equal(sent.n, 4);
    assert.match(sent.negative, /text, letters/);
    const sceneReq = fakeGemini.state.requests.at(-1);
    assert.match(JSON.stringify(sceneReq.contents), /<data source=\\"mô tả\\">/, 'mô tả của BTC bọc <data>');

    r = await org.api('POST', '/api/organizer/ai/posters/choose', {
      event_id: 1,
      data_url: 'data:image/png;base64,AAAA',
    });
    assert.equal(r.status, 400, 'ảnh không do hệ thống sinh thì từ chối');
    r = await org.api('POST', '/api/organizer/ai/posters/choose', {
      event_id: 1,
      data_url: `data:image/png;base64,${'A'.repeat(3 * 1024 * 1024)}`,
    });
    assert.equal(r.status, 400, 'body ~3 MB vẫn qua parser (không 413), bị chặn vì không phải ảnh vừa sinh');
    r = await org.api('POST', '/api/organizer/events/1/submit', { pad: 'A'.repeat(2 * 1024 * 1024) });
    assert.equal(r.status, 413, 'route khác vẫn giới hạn 1 MB');
    r = await org.api('POST', '/api/organizer/ai/posters/choose', {
      event_id: HACKATHON,
      data_url: gen.images[2].data_url,
    });
    assert.equal(r.status, 404);
    r = await org.api('POST', '/api/organizer/ai/posters/choose', { event_id: 1, data_url: gen.images[2].data_url });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.data.cover_url, 'https://res.cloudinary.com/test/covers/poster-1.png');
    const cov = await db.one('SELECT cover_url FROM events WHERE id = 1');
    assert.equal(cov.cover_url, r.data.data.cover_url);
    r = await org.api('POST', '/api/organizer/ai/posters/choose', { event_id: 1, data_url: gen.images[1].data_url });
    assert.equal(r.status, 400, 'chọn xong thì phải sinh lại mới chọn tiếp');
    console.info(
      '  ✔ AI04: chỉ BTC sở hữu sự kiện; prompt tiếng Anh từ Gemini lite, không chữ; 4 ảnh; chỉ chọn được ảnh vừa sinh',
    );

    fakeGemini.state.down = true;
    r = await org.api('POST', '/api/organizer/ai/posters', posterBody);
    assert.equal(r.data.data.prompt_source, 'template', 'Gemini lỗi thì dựng prompt từ mẫu');
    assert.match(r.data.data.prompt, /artificial intelligence/);
    fakeGemini.state.down = false;
    fakeAi.state.down = true;
    r = await org.api('POST', '/api/organizer/ai/posters', posterBody);
    assert.equal(r.status, 503);
    fakeAi.state.down = false;
    r = await org.req('/organizer/events/1/edit');
    assert.match(r.html, /id="posterModal"/);
    assert.match(r.html, /organizer-poster\.js/);
    console.info('  ✔ AI04: Gemini lỗi → prompt mẫu; máy sinh ảnh tắt → 503; form bước 1 có modal sinh poster');
    console.info('Tất cả kiểm thử đều qua.');
  } finally {
    app.close();
  }
}

main()
  .catch((err) => {
    console.error(`✘ ${err.stack}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      if (created.docId) await db.query('DELETE FROM event_documents WHERE id = ?', [created.docId]);
      if (created.cover !== undefined) await db.query('UPDATE events SET cover_url = ? WHERE id = 1', [created.cover]);
      if (created.sessions.length)
        await db.query('DELETE FROM chat_sessions WHERE id IN (?) OR parent_id IN (?)', [
          created.sessions,
          created.sessions,
        ]);
      await db.query(
        "DELETE FROM chat_sessions WHERE mode = 'agent' AND user_id IS NULL AND created_at >= NOW() - INTERVAL 10 MINUTE",
      );
    } finally {
      fakeAi.close();
      fakeGemini.close();
      process.exit(process.exitCode || 0);
    }
  });
