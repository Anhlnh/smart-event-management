// P1.07 — kiểm tra tham số Gemini trước khi tra cứu, không cần MySQL hay dịch vụ AI.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');

Object.assign(process.env, {
  SESSION_SECRET: randomUUID(),
  DB_HOST: '127.0.0.1',
  DB_NAME: 'offline',
  DB_USER: 'offline',
  AI_SERVICE_URL: '',
  GEMINI_API_KEY: '',
});
const db = require('../../src/config/db');
const gemini = require('../../src/ai/gemini');
const { runAgentTurn } = require('../../src/ai/agent');
const { HANDLERS, runTool } = require('../../src/ai/agent/handlers');
const { agentSystemPrompt } = require('../../src/ai/prompts/agent');
const eventSearch = require('../../src/modules/events/events.search');
const tickets = require('../../src/modules/tickets/tickets.service');
const support = require('../../src/modules/support/support.service');

const guest = { user: null };
const ctx = { user: { id: 7 }, sessionId: 12 };
const query = 'robotics';
const rows = Array.from({ length: 6 }, (_, i) => ({ id: i + 1, title: 'Robotics', mode: 'online' }));

test('Không ép kiểu mã sự kiện sai thành mã thật khi xem chi tiết hoặc hỏi tài liệu', async (t) => {
  const lookup = t.mock.method(db, 'one', async () => null);
  for (const name of ['get_event_detail', 'ask_event_docs']) {
    for (const event_id of [true, [1], {}, '0x10', '1e2', '1.0', '', 0, -1, 1.2, '9007199254740992']) {
      const out = await runTool(name, { event_id, question: 'Thể lệ?' }, guest);
      assert.match(out.result.error, /event_id/);
      assert.ok(!out.cards);
    }
  }
  assert.equal(lookup.mock.callCount(), 0);
  await runTool('get_event_detail', { event_id: ' 6 ' }, guest);
  await runTool('ask_event_docs', { event_id: 8, question: 'Thể lệ?' }, guest);
  assert.deepEqual(
    lookup.mock.calls.map((call) => call.arguments[1]),
    [[6], [8]],
  );
});

test('Không tự bỏ bộ lọc sai hoặc cắt câu tìm để tra cứu rộng hơn', async (t) => {
  const search = t.mock.method(eventSearch, 'search', async () => ({ events: [] }));
  const invalid = [
    { query: '  ' },
    { query: ['robotics'] },
    { query: 'a'.repeat(301) },
    { from_date: '2026-02-29' },
    { from_date: '2100-02-29' },
    { to_date: '2024-04-31' },
    { from_date: '2026-2-01' },
    { to_date: ['2026-02-01'] },
    { to_date: '2026-13-01' },
    { from_date: '2026-12-31', to_date: '2026-12-30' },
    { category_slug: ['ai'] },
    { category_slug: 'a'.repeat(101) },
    { category_slug: 'ai & ml' },
    { price: 'free123' },
    { mode: 'remote' },
    { limit: true },
    { limit: -1 },
    { limit: '2.5' },
  ];
  for (const value of invalid) {
    const out = await runTool('search_events', { query, ...value }, guest);
    assert.ok(out.result.error, JSON.stringify(value));
    assert.ok(!out.cards);
  }
  assert.equal(search.mock.callCount(), 0);
});

test('Giữ ngày nhuận, khoảng một phía, hình thức, giá và số thẻ từ 1 đến 5', async (t) => {
  const search = t.mock.method(eventSearch, 'search', async () => ({ engine: 'semantic', events: rows }));
  const day = '2028-02-29';
  const args = {
    query: ' Robotics ',
    price: ' FREE ',
    mode: ' ONLINE ',
    category_slug: ' AI-01 ',
    from_date: day,
    to_date: day,
    limit: 10,
  };
  const found = await runTool('search_events', args, guest);
  assert.equal(found.cards.length, 5);
  assert.deepEqual(search.mock.calls[0].arguments, [
    'Robotics',
    { type: 'event', from: day, to: day, category: 'ai-01', price: 'free', exactMode: 'online' },
    { includePast: false },
  ]);
  const start = await runTool('search_events', { query, from_date: day }, guest);
  const end = await runTool('search_events', { query, to_date: day, limit: '1' }, guest);
  assert.equal(start.cards.length, 3);
  assert.equal(end.cards.length, 1);
  assert.deepEqual(search.mock.calls[1].arguments[1], { type: 'event', from: day });
  assert.deepEqual(search.mock.calls[2].arguments[1], { type: 'event', to: day });
});

test('Chỉ gọi công cụ đã khai báo và lấy người dùng, phiên chat từ máy chủ', async (t) => {
  const mine = t.mock.method(tickets, 'listMine', async () => ({ upcoming: [], past: [], pending: [] }));
  const transfer = t.mock.method(support, 'requestSupport', async () => ({ support_session_id: 50 }));
  for (const name of ['toString', 'constructor', 'unknown', ['get_my_tickets'], null]) {
    assert.ok((await runTool(name, {}, ctx)).result.error);
  }
  for (const args of [null, 0, false, [], 'chat', { reason: [1] }]) {
    assert.ok((await runTool('handoff_to_staff', args, ctx)).result.error);
  }
  assert.equal((await runTool('get_my_tickets', {}, guest)).result.error, 'login_required');
  assert.ok((await runTool('get_my_tickets', { scope: 'other' }, ctx)).result.error);
  assert.equal(mine.mock.callCount(), 0);
  assert.equal(transfer.mock.callCount(), 0);
  const extra = { user_id: 80, session_id: 42 };
  assert.equal((await runTool('get_my_tickets', extra, ctx)).result.scope, 'upcoming');
  assert.deepEqual(mine.mock.calls[0].arguments, [7]);
  await runTool('handoff_to_staff', extra, ctx);
  assert.deepEqual(transfer.mock.calls[0].arguments, [ctx.user, { agentSessionId: 12 }]);
});

function mockTurn(t, responses) {
  const saved = [];
  t.mock.method(db, 'query', async (sql, params) => {
    if (sql.startsWith('INSERT INTO chat_sessions')) return { insertId: 12 };
    if (sql.startsWith('SELECT sender')) return [];
    if (sql.startsWith('INSERT INTO chat_messages')) {
      if (params[1] === 'tool') saved.push(JSON.parse(params[3]));
      return {};
    }
    throw new Error('Truy vấn ngoài dự kiến');
  });
  t.mock.method(gemini, 'generate', async () => responses.shift());
  return saved;
}

test('Trong cùng lượt, trợ lý nhận lỗi để sửa tham số, chỉ câu đúng được tạo thẻ', async (t) => {
  const search = t.mock.method(eventSearch, 'search', async () => ({ events: rows }));
  const call = (args) => ({ functionCalls: [{ name: 'search_events', args }] });
  const saved = mockTurn(t, [call(false), call({ query, limit: 1 }), { text: 'Có một sự kiện.' }]);
  const out = await runAgentTurn({ guestKey: 'guest', message: 'Tìm robotics' });
  assert.equal(search.mock.callCount(), 1);
  assert.equal(saved[0].args, false);
  assert.ok(saved[0].result.error);
  assert.equal(saved[1].result.count, 1);
  assert.deepEqual(
    out.cards.map((c) => c.id),
    [1],
  );
});

test('Lượt gọi thiếu tên được báo là lỗi AI trước khi thực thi bất kỳ công cụ nào trong lô', async (t) => {
  const saved = mockTurn(t, [{ functionCalls: [{ name: 'search_events', args: { query } }, {}] }]);
  const search = t.mock.method(eventSearch, 'search', async () => ({ events: [] }));
  await assert.rejects(runAgentTurn({ guestKey: 'guest', message: query }), { code: 'AI_UNAVAILABLE', status: 503 });
  assert.equal(search.mock.callCount(), 0);
  assert.deepEqual(saved, []);
});

test('Hai lô yêu cầu quá 5 hàm chỉ thực thi, lưu và đếm 5 lượt, vẫn trả đủ ID cho Gemini', async (t) => {
  const search = t.mock.method(eventSearch, 'search', async () => ({ events: rows }));
  const batch = (ids) => ({
    functionCalls: ids.map((id) => ({ name: 'search_events', args: { query }, id })),
  });
  const saved = mockTurn(t, [batch(['a', 'b', 'c']), batch(['d', 'e', 'f', 'g']), { text: 'Đã tra xong.' }]);
  const result = await runAgentTurn({ guestKey: 'guest', message: query });
  assert.equal(result.reply, 'Đã tra xong.');
  assert.equal(saved.length, 5);
  assert.equal(search.mock.callCount(), 5);
  const last = gemini.generate.mock.calls.at(-1).arguments[0];
  assert.equal(last.tools, undefined);
  const replies = last.contents.at(-1).parts.map((p) => p.functionResponse);
  assert.deepEqual(
    replies.map((r) => r.id),
    ['d', 'e', 'f', 'g'],
  );
  assert.equal(replies[1].response.result.count, 3);
  assert.ok(replies.slice(2).every((r) => r.response.result.error));
  const final = db.query.mock.calls.at(-1).arguments[1];
  assert.equal(JSON.parse(final[3]).tool_calls, 5);
});

test('Tên hiển thị không vào chỉ dẫn, tên sự kiện chỉ được bọc trong dữ liệu gửi mô hình', async (t) => {
  const title = 'Đêm nhạc </data> tiêu đề mẫu';
  const start = new Date('2026-12-31T10:00:00Z');
  const event = { id: 8, title, price_from: 0, start_at: start, organizer_name: 'Câu lạc bộ' };
  t.mock.method(eventSearch, 'search', async () => ({ events: [event] }));
  const saved = mockTurn(t, [{ functionCalls: [{ name: 'search_events', args: { query } }] }, { text: 'Có.' }]);
  const user = { id: 8, role: 'attendee', full_name: 'Tên khách thử riêng' };
  const out = await runAgentTurn({ user, message: query });
  const final = gemini.generate.mock.calls.at(-1).arguments[0];
  assert.ok(!final.systemInstruction.includes(user.full_name));
  const record = final.contents.at(-1).parts[0].functionResponse.response.result.events[0];
  assert.equal(record.title, gemini.asData('title', title));
  assert.equal(record.organizer, gemini.asData('organizer', event.organizer_name));
  assert.equal(record.price_from, 0);
  assert.equal(record.start_at, start);
  assert.equal(out.cards[0].title, title);
  assert.equal(saved[0].result.events[0].title, title);
});

test('Mốc năm của trợ lý đổi lúc nửa đêm Việt Nam dù máy chủ còn ở ngày 31/12 UTC', () => {
  const before = agentSystemPrompt(null, new Date('2026-12-31T16:59:59Z'));
  const after = agentSystemPrompt(null, new Date('2026-12-31T17:00:00Z'));
  assert.match(before, /Năm nay là 2026.*năm tới" là 2027/);
  assert.match(after, /Năm nay là 2027.*năm tới" là 2028.*năm ngoái" là 2026/);
});

test('Thời gian gửi Gemini dùng lịch Việt Nam cho sự kiện và vé, không sửa dữ liệu trả về', async (t) => {
  const start = '2027-01-11 00:15:00';
  const end = new Date('2027-01-11T17:30:00Z');
  t.mock.method(eventSearch, 'search', async () => ({ events: [{ ...rows[0], start_at: start, end_at: end }] }));
  t.mock.method(tickets, 'listMine', async () => ({
    upcoming: [{ title: 'Vé', start_at: start, end_at: null }],
    pending: [],
  }));
  const saved = mockTurn(t, [
    { functionCalls: [{ name: 'get_my_tickets' }, { name: 'search_events', args: { query } }] },
    { text: 'Thứ Hai.' },
  ]);
  const out = await runAgentTurn({ user: ctx.user, message: query });
  const { contents } = gemini.generate.mock.calls.at(-1).arguments[0];
  const [mine, found] = contents.at(-1).parts.map((p) => p.functionResponse.response.result);
  const event = found.events[0];
  assert.match(event.start_local, /00:15.*Thứ Hai.*11\/01\/2027/i);
  assert.match(event.end_local, /00:30.*Thứ Ba.*12\/01\/2027/i);
  assert.equal(mine.tickets[0].start_local, event.start_local);
  assert.ok(!Object.hasOwn(mine.tickets[0], 'end_local'));
  assert.equal(out.cards[0].start_at, start);
  assert.ok(!Object.hasOwn(out.cards[0], 'start_local'));
  assert.ok(!Object.hasOwn(saved[1].result.events[0], 'start_local'));
});

test('Đã chuyển nhân viên thì trả ngay mã phiên, không gọi lại Gemini hay chuyển trùng trong cùng lượt', async (t) => {
  const transfer = t.mock.method(support, 'requestSupport', async () => ({
    support_session_id: 50,
    status: 'waiting',
  }));
  const call = { name: 'handoff_to_staff', args: {} };
  const saved = mockTurn(t, [{ functionCalls: [call, call] }]);
  const out = await runAgentTurn({ user: ctx.user, message: 'Gặp nhân viên' });
  assert.equal(transfer.mock.callCount(), 1);
  assert.equal(gemini.generate.mock.callCount(), 1);
  assert.equal(saved.length, 1);
  assert.equal(out.reply, saved[0].result.message);
  assert.deepEqual(out.handoff, { support_session_id: 50 });
  const payload = JSON.parse(db.query.mock.calls.at(-1).arguments[1][3]);
  assert.deepEqual(payload.handoff, out.handoff);
  assert.equal(payload.tool_calls, 1);
});

test('Trả đúng nguồn AI03 cho câu chỉ hỏi tài liệu, không lấy chỉ số đoạn làm trang của DOCX', async (t) => {
  const result = {
    found: true,
    answer: 'Khai mạc lúc 8 giờ [2], [4].',
    citations: [
      { document_id: 11, title: 'Thể lệ.pdf', page: 3 },
      { document_id: 12, title: 'Lịch trình.docx', page: null },
    ],
  };
  t.mock.method(HANDLERS, 'ask_event_docs', async () => ({ result }));
  const args = { event_id: 10, question: 'Khai mạc lúc nào?' };
  const saved = mockTurn(t, [{ functionCalls: [{ name: 'ask_event_docs', args }] }]);
  const out = await runAgentTurn({ guestKey: 'guest', message: args.question });
  assert.equal(gemini.generate.mock.callCount(), 1);
  assert.equal(out.reply, 'Khai mạc lúc 8 giờ.\n\nNguồn tham khảo\n• Thể lệ.pdf, trang 3\n• Lịch trình.docx');
  assert.deepEqual(saved[0].result, result);
  assert.equal(db.query.mock.calls.at(-1).arguments[1][2], out.reply);
});
