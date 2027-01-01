#!/usr/bin/env node
// P5.02–03, P5.05, P5.08–09, P5.11–12 — npm run test:organizer trên MySQL thử đã nạp seed.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const dayjs = require('dayjs');
process.env.AI_EXTRAS = 'true'; // kiểm cả bộ lọc cảm xúc, trên web đang tắt
const db = require('../../src/config/db');
const upload = require('../../src/services/upload');
const aiService = require('../../src/services/aiService');
const { MIME_PDF, MIME_DOCX } = require('../../src/ai/rag/indexer');
const { hashVector } = require('./_fake_ai');
const { Browser, startApp } = require('./_browser');

// Đối chiếu cả hai bản nháp và các liên kết diễn giả sau từng yêu cầu bị từ chối.
function snapshot(ids) {
  return Promise.all([
    db.query(
      `SELECT s.*, ss.speaker_id FROM event_sessions s LEFT JOIN session_speakers ss ON ss.session_id = s.id
       WHERE s.event_id IN (?) ORDER BY s.id, ss.speaker_id`,
      [ids],
    ),
    db.query('SELECT * FROM ticket_types WHERE event_id IN (?) ORDER BY id', [ids]),
  ]);
}

async function testFeedback(b, id) {
  const path = `/organizer/events/${id}/feedback`;
  const stats = async (total, expected) => {
    const res = await b.req(`/organizer/stats?event_id=${id}`);
    assert.equal(res.status, 200);
    const raw = res.html.match(/data-stats="([^"]+)"/)?.[1];
    assert.ok(raw);
    const data = JSON.parse(raw.replaceAll('&#34;', '"'));
    assert.equal(data.ratings.total, total);
    assert.equal(data.ratings.avg, total === 0 ? 0 : 4);
    assert.deepEqual(data.sentiment, expected);
    assert.equal(
      Object.values(data.sentiment).reduce((sum, n) => sum + n, 0),
      total,
    );
    if (expected.unlabeled) assert.ok(res.html.includes(`${expected.unlabeled} phản hồi chưa phân tích`));
  };
  const tabs = async (query, expected) => {
    const r = await b.req(path + query);
    assert.equal(r.status, 200);
    const nav = r.html.match(/<nav[^>]+aria-label="Lọc theo cảm xúc"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
    assert.ok(nav);
    const counts = Array.from(nav.matchAll(/\((\d+)\)/g), (m) => Number(m[1]));
    assert.deepEqual(counts, expected, `Số đếm phản hồi ${query}`);
    return r.html;
  };
  assert.match(await tabs('', [0, 0, 0, 0]), /Sự kiện chưa có phản hồi/);
  await stats(0, { positive: 0, neutral: 0, negative: 0, unlabeled: 0 });
  const users = await db.query("SELECT id FROM users WHERE role = 'attendee' ORDER BY id LIMIT 23");
  assert.equal(users.length, 23, 'Cần dữ liệu người tham dự trong seed');
  // Trigger trg_feedbacks_bi: phải có vé đã check-in mới ghi được phản hồi.
  const { insertId: typeId } = await db.query(
    "INSERT INTO ticket_types (event_id, name, quantity) VALUES (?, 'Vé phản hồi thử', 50)",
    [id],
  );
  for (const u of users) {
    const order = await db.query(
      "INSERT INTO orders (order_code, user_id, event_id, status, paid_at) VALUES (?, ?, ?, 'paid', NOW())",
      [`THU-${id}-${u.id}`, u.id, id],
    );
    const ticket = await db.query(
      'INSERT INTO tickets (order_id, ticket_type_id, event_id, user_id, qr_token) VALUES (?, ?, ?, ?, SHA2(UUID(), 256))',
      [order.insertId, typeId, id, u.id],
    );
    await db.query('INSERT INTO checkins (ticket_id, event_id, checked_in_by) VALUES (?, ?, 1)', [ticket.insertId, id]);
  }
  const insert = (offset, labels) =>
    db.query('INSERT INTO feedbacks (event_id, user_id, rating, sentiment) VALUES ?', [
      labels.map((label, i) => [id, users[offset + i].id, 4, label]),
    ]);
  await insert(0, Array(17).fill(null));
  await stats(17, { positive: 0, neutral: 0, negative: 0, unlabeled: 17 });
  assert.match(await tabs('', [17, 0, 0, 0]), /Chưa phân tích/);
  assert.match(await tabs('?sentiment=positive', [17, 0, 0, 0]), /Không có phản hồi nào với nhãn này/);
  await insert(17, ['positive', 'positive', 'positive', 'neutral', 'negative', 'negative']);
  await stats(23, { positive: 3, neutral: 1, negative: 2, unlabeled: 17 });
  const counts = [23, 3, 1, 2];
  const second = await tabs('?page=2', counts);
  assert.equal((second.match(/trên 5 sao/g) || []).length, 3);
  const filtered = await tabs('?sentiment=positive&limit=2', counts);
  assert.equal((filtered.match(/trên 5 sao/g) || []).length, 2);
  assert.match(filtered, /sentiment=positive&amp;limit=2&amp;page=2/);
  const last = await tabs('?sentiment=positive&limit=2&page=2', counts);
  assert.equal((last.match(/trên 5 sao/g) || []).length, 1);
  assert.doesNotMatch(last, /Chưa phân tích/);
  const beyond = await tabs('?sentiment=positive&limit=2&page=3', counts);
  assert.match(beyond, /Về trang đầu/);
  assert.match(beyond, /href="\?sentiment=positive&amp;limit=2"/);
  assert.doesNotMatch(beyond, /Không có phản hồi nào với nhãn này/);
  for (const [sentiment, total] of [
    ['', 23],
    ['positive', 3],
    ['neutral', 1],
    ['negative', 2],
  ]) {
    const res = await b.api('GET', `/api${path}?sentiment=${sentiment}&limit=2`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.meta.counts, { positive: 3, neutral: 1, negative: 2 });
    assert.equal(res.data.meta.total, total);
    assert.equal(res.data.meta.total_pages, Math.ceil(total / 2));
    assert.equal(res.data.data.length, Math.min(2, total));
    assert.ok(res.data.data.every((f) => f.event_id === id && (!sentiment || f.sentiment === sentiment)));
  }
  for (const invalid of ['sentiment=wrong', 'sentiment=positive&sentiment=negative', 'limit=51', 'page=0']) {
    assert.equal((await b.req(`${path}?${invalid}`)).status, 400);
    const api = await b.api('GET', `/api${path}?${invalid}`);
    assert.equal(api.status, 400);
    assert.equal(api.data.error.code, 'VALIDATION_ERROR');
  }
  console.info('  ✔ Tổng phản hồi gồm cả dòng chưa phân tích, đúng khi lọc và phân trang trên web và API');
}

async function testSpeakers(b, eventId, sessionId, originalId) {
  const path = '/api/organizer/speakers';
  const name = 'Diễn giả ' + randomUUID();
  const created = await b.api('POST', path, { full_name: name });
  assert.equal(created.status, 201);
  const { id } = created.data.data;
  try {
    const updated = await b.api('PUT', `${path}/${id}`, { full_name: name, title: 'Giảng viên', bio: 'Hồ sơ thử' });
    assert.equal(updated.data.data.title, 'Giảng viên');
    const link = await b.api('PUT', `/api/organizer/events/${eventId}`, {
      step: 'speakers',
      assignments: [{ session_id: sessionId, speaker_ids: [originalId, id] }],
    });
    assert.equal(link.status, 200);
    const page = await b.req(`/organizer/events/${eventId}/speakers`);
    assert.equal(page.status, 200);
    assert.ok(page.html.includes(name));
    const all = await b.api('GET', path);
    assert.equal(all.data.data.find((s) => s.id === id).session_count, 1);
    assert.equal((await b.api('DELETE', `${path}/${id}`)).data.data.deleted, true);
    assert.equal((await b.api('DELETE', `${path}/${id}`)).status, 404);
    const links = await db.query('SELECT speaker_id FROM session_speakers WHERE session_id = ?', [sessionId]);
    assert.deepEqual(links, [{ speaker_id: originalId }]);
    console.info('  ✔ Thêm, sửa, liên kết và xoá diễn giả, không làm mất liên kết của người khác');
  } finally {
    await db.query('DELETE FROM speakers WHERE id = ? AND organizer_id = ? AND full_name = ?', [id, 1, name]);
  }
}

async function testVideos(b, eventId, sessionId, other) {
  const path = `/api/organizer/events/${eventId}/videos`;
  const input = {
    title: 'Video thử',
    session_id: sessionId,
    visibility: 'attendees',
    duration_seconds: 12,
    cloudinary_public_id: upload.videoFolder(eventId) + '/clip',
  };
  const create = (fields) => b.api('POST', path, { ...input, ...fields });
  for (const invalid of [
    { session_id: other.sessions[0].id },
    { cloudinary_public_id: upload.videoFolder(other.event.id) + '/clip' },
    { cloudinary_public_id: upload.videoFolder(eventId) + '/' },
    { visibility: 'paid', price: 0 },
    { visibility: ['public'] },
    { duration_seconds: [12] },
  ]) {
    assert.equal((await create(invalid)).status, 400, JSON.stringify(invalid));
  }
  const created = await create({});
  assert.equal(created.status, 201);
  const { id } = created.data.data;
  const edit = (fields) => b.api('PUT', '/api/organizer/videos/' + id, fields);
  const chapters = [
    { start_seconds: 0, title: 'Mở đầu' },
    { start_seconds: 8, title: 'Kết' },
  ];
  const updated = await edit({ visibility: 'public', chapters: [...chapters].reverse() });
  assert.equal(updated.data.data.visibility, 'public');
  assert.deepEqual(updated.data.data.chapters, chapters);
  for (const invalid of [
    { chapters: [chapters[0], { ...chapters[1], start_seconds: 0 }] },
    { chapters: [{ ...chapters[0], start_seconds: 12 }] },
    { chapters: [{ ...chapters[0], start_seconds: [2] }] },
    { chapters: [{ ...chapters[0], title: ['Chương'] }] },
    { visibility: 'paid', price: 1 },
    { is_hidden: ['true'] },
    { session_id: other.sessions[0].id },
  ]) {
    assert.equal((await edit(invalid)).status, 400, JSON.stringify(invalid));
  }
  const hidden = (await edit({ is_hidden: true })).data.data;
  assert.equal(hidden.is_hidden, true);
  assert.equal(hidden.session_id, sessionId);
  assert.equal(hidden.visibility, 'public');
  assert.deepEqual(hidden.chapters, chapters);
  assert.equal((await edit({ is_hidden: false, visibility: 'paid', price: 1000 })).data.data.price, 1000);
  assert.equal((await edit({ visibility: 'attendees' })).data.data.price, 0);
  assert.equal((await b.req(`/organizer/events/${eventId}/videos`)).status, 200);
  console.info('  ✔ Video chỉ nhận đúng sự kiện và phiên, thay quyền xem, kiểm tra mốc chương trước khi lưu');
}

async function testDocuments(b, eventId) {
  const base = `/organizer/events/${eventId}/documents`;
  const docs = path.join(__dirname, '..', '..', 'scripts', 'evaluation', 'datasets', 'docs');
  const originalUpload = upload.uploadDocument;
  const originalEmbed = aiService.embed;
  // Đọc PDF và DOCX thật từ bộ mẫu. Hai dịch vụ bên ngoài được thay trong tiến trình kiểm thử.
  upload.uploadDocument = async () => ({ url: 'https://example.invalid/test' });
  aiService.embed = async (batch) => batch.map(hashVector);
  try {
    for (const [name, type] of [
      ['the-le-hackathon.pdf', MIME_PDF],
      ['lich-trinh-hackathon.docx', MIME_DOCX],
    ]) {
      const body = new FormData();
      body.append('file', new Blob([readFileSync(path.join(docs, name))], { type }), name);
      const r = await b.req('/api' + base, { method: 'POST', headers: { 'X-CSRF-Token': b.token }, body });
      assert.equal(r.status, 201);
      const { id, status } = r.data.data;
      assert.equal(status, 'processing');
      let doc;
      for (let i = 0; i < 100; i++) {
        const list = await b.api('GET', '/api' + base);
        doc = list.data.data.find((d) => d.id === id);
        assert.ok(doc);
        if (doc.status !== 'processing') break;
        await wait(100);
      }
      assert.equal(doc.status, 'ready', doc.error_message);
      assert.equal(doc.mime_type, type);
      assert.ok(doc.chunk_count > 0);
      if (type === MIME_PDF) assert.equal(doc.page_count, 3);
      const page = await b.req(base);
      assert.equal(page.status, 200);
      assert.ok(page.html.includes(`data-doc-id="${id}" data-status="ready"`));
      assert.ok(page.html.includes(`${doc.chunk_count} đoạn đã lập chỉ mục`));
      const deletePath = '/api/organizer/documents/' + id;
      assert.equal((await b.api('DELETE', deletePath)).data.data.deleted, true);
      assert.equal((await b.api('DELETE', deletePath)).status, 404);
      assert.equal(await db.one('SELECT id FROM document_chunks WHERE document_id = ? LIMIT 1', [id]), null);
    }
    console.info('  ✔ PDF và DOCX mẫu qua HTTP, lập chỉ mục nền và xoá cả đoạn (giả lập Cloudinary và vector)');
  } finally {
    upload.uploadDocument = originalUpload;
    aiService.embed = originalEmbed;
  }
}

async function main() {
  const app = startApp();
  const b = new Browser(app.base);
  const path = '/api/organizer/events';
  const stamp = randomUUID();
  const titles = [`Nháp A ${stamp}_50%`, `Nháp B ${stamp}X50x`];
  const day = dayjs().add(30, 'day').format('YYYY-MM-DD');
  const info = { category_id: 1, venue_id: 1, mode: 'offline', start_at: `${day}T08:00`, end_at: `${day}T16:00` };
  async function draft(title) {
    const r = await b.api('POST', path, { ...info, title });
    assert.equal(r.status, 201, JSON.stringify(r.data.error));
    assert.equal(r.data.data.event.status, 'draft');
    return r.data.data;
  }
  async function save(id, step, data) {
    const r = await b.api('PUT', `${path}/${id}`, { step, ...data });
    assert.equal(r.status, 200, JSON.stringify(r.data.error));
    return r.data.data;
  }
  try {
    await b.login('organizer@sems.local');
    const dashboard = await b.req('/organizer');
    assert.equal(dashboard.status, 200);
    const dates = Array.from(dashboard.html.matchAll(/class="ss-bars-label">([^<]+)</g), (m) => m[1]);
    assert.equal(dates.length, 7);
    assert.equal(dates.at(-1), (await db.one("SELECT DATE_FORMAT(CURDATE(), '%d/%m') AS today")).today);
    assert.equal((await b.req('/organizer/profile')).status, 200);
    console.info('  ✔ Tổng quan hiển thị đúng bảy ngày theo giờ Việt Nam và mở được hồ sơ BTC');
    const a = await draft(titles[0]);
    const other = await draft(titles[1]);
    const id = a.event.id;
    const otherId = other.event.id;
    const find = (q) => b.req('/organizer/events?' + new URLSearchParams({ q, status: 'draft', limit: 1 }));
    const actual = await find(stamp + '_50%');
    assert.equal(actual.status, 200);
    assert.ok(actual.html.includes(`data-event-id="${id}"`));
    assert.ok(!actual.html.includes('limit=1&amp;page=2'));
    assert.ok((await find(stamp)).html.includes('limit=1&amp;page=2'));
    for (const url of [
      'events?q=a&q=b',
      'events?limit=51',
      'events?status=unknown',
      'events?page=0',
      'stats?event_id=1abc',
      'stats?event_id=1&event_id=2',
      'orders?event_id=1abc',
      'orders?status=paid&status=expired',
      'orders?page=0',
      'orders?limit=51',
    ]) {
      const invalid = await b.req('/organizer/' + url);
      assert.equal(invalid.status, 400, url);
      assert.match(invalid.html, /Đặt lại bộ lọc/);
      assert.doesNotMatch(invalid.html, /data-event-id=|data-stats=|<td><code>/);
    }
    console.info('  ✔ Tìm đúng tên chứa % và _, giữ số dòng mỗi trang, báo lỗi bộ lọc thay vì hiện nhầm dữ liệu');
    const edited = await save(id, 'info', { ...info, title: titles[0], summary: 'Đã sửa' });
    assert.equal(edited.event.summary, 'Đã sửa');
    assert.equal(edited.event.status, 'draft');

    const session = { title: 'Mở đầu', start_at: info.start_at, end_at: `${day}T09:00` };
    const second = { title: 'Trao đổi', start_at: `${day}T10:00`, end_at: `${day}T11:00` };
    const ticket = { name: 'Thường', price: 0, quantity: 20, max_per_user: 2 };
    const foreign = await save(otherId, 'sessions', { sessions: [session] });
    const foreignTypes = await save(otherId, 'tickets', { tickets: [ticket] });
    const [first, next, removed] = (
      await save(id, 'sessions', {
        sessions: [{ ...session, id: '' }, second, { ...second, title: 'Phiên tạm' }],
      })
    ).sessions;
    const schedule = await save(id, 'sessions', {
      sessions: [
        { ...session, id: String(first.id), title: 'Khai mạc' },
        { ...second, id: next.id },
      ],
    });
    assert.deepEqual(
      schedule.sessions.map((s) => [s.id, s.title]),
      [
        [first.id, 'Khai mạc'],
        [next.id, second.title],
      ],
    );

    const assign = (assignments) => save(id, 'speakers', { assignments });
    const speakers = [a.speakers[0].id];
    const one = { session_id: first.id, speaker_ids: speakers };
    const two = { session_id: next.id, speaker_ids: speakers };
    const links = (editor) => editor.sessions.map((s) => s.speaker_ids);
    assert.deepEqual(links(await assign([one, two])), [speakers, speakers]);
    assert.deepEqual(links(await assign([])), [speakers, speakers]);
    assert.deepEqual(links(await assign([{ ...one, speaker_ids: [] }])), [[], speakers]);
    assert.deepEqual(links(await assign([one])), [speakers, speakers]);

    const [type, removedType] = (
      await save(id, 'tickets', {
        tickets: [ticket, { ...ticket, id: '', name: 'Vé tạm', price: 50000 }],
      })
    ).tickets;
    const types = await save(id, 'tickets', { tickets: [{ ...ticket, id: String(type.id), quantity: 30 }] });
    assert.deepEqual(
      types.tickets.map((t) => [t.id, t.quantity]),
      [[type.id, 30]],
    );
    for (const step of ['info', 'sessions', 'speakers', 'tickets']) {
      const page = await b.req(`/organizer/events/${id}/edit?step=${step}`);
      assert.equal(page.status, 200);
      assert.ok(page.html.includes(`id="${step}Form"`));
      assert.match(page.html, /id="eventFormConflict" hidden/);
    }
    console.info('  ✔ Tạo và sửa nháp, lưu lịch trình, gắn và gỡ diễn giả từng phiên, sửa và xoá loại vé');

    const before = await snapshot([id, otherId]);
    async function reject(body) {
      const r = await b.api('PUT', `${path}/${id}`, body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.equal(r.data.error.code, 'VALIDATION_ERROR');
      assert.deepEqual(await snapshot([id, otherId]), before, 'Lưu lỗi không được thay đổi dữ liệu');
    }
    for (const badId of [foreign.sessions[0].id, removed.id, first.id, [next.id], 0]) {
      await reject({
        step: 'sessions',
        sessions: [
          { ...session, id: first.id },
          { ...second, id: badId },
        ],
      });
    }
    for (const badId of [foreignTypes.tickets[0].id, removedType.id, type.id, [type.id], 0]) {
      await reject({
        step: 'tickets',
        tickets: [
          { ...ticket, id: type.id },
          { ...ticket, id: badId },
        ],
      });
    }
    await reject({ step: 'speakers', assignments: [one, { ...one, speaker_ids: [] }] });
    await reject({ step: 'speakers', assignments: [{ ...one, session_id: foreign.sessions[0].id }] });
    await reject({ step: 'speakers', assignments: [{ ...one, speaker_ids: [speakers] }] });
    await reject({ step: 'speakers', assignments: [{ ...one, speaker_ids: [Number.MAX_SAFE_INTEGER] }] });
    console.info('  ✔ Từ chối mã chéo sự kiện, đã xoá, trùng, dạng mảng hoặc bằng 0, giữ nguyên cả hai nháp');
    await testSpeakers(b, id, first.id, speakers[0]);
    await testVideos(b, id, first.id, foreign);
    await testDocuments(b, id);
    const submit = () => b.api('POST', `${path}/${id}/submit`, {});
    const missing = await submit();
    assert.equal(missing.status, 400);
    assert.ok(missing.data.error.details.some((d) => d.field === 'description'));
    await save(id, 'info', { ...info, title: titles[0], description: 'Sự kiện thử có đủ thông tin.' });
    assert.equal((await submit()).data.data.status, 'pending');
    assert.equal((await submit()).status, 409);
    const filtered = await b.req('/organizer/events?' + new URLSearchParams({ q: titles[0], status: 'pending' }));
    assert.equal(filtered.status, 200);
    assert.ok(filtered.html.includes(`/organizer/events/${id}/`));
    assert.ok(!filtered.html.includes(titles[1]));
    console.info('  ✔ Gửi duyệt cần đủ thông tin, không gửi trùng và lọc đúng sự kiện đang chờ');
    await testFeedback(b, id);
  } finally {
    app.close();
    // Chỉ hai sự kiện thử có tên ngẫu nhiên, kể cả khi đã gửi duyệt.
    for (const table of ['checkins', 'tickets', 'orders']) {
      await db.query(
        'DELETE x FROM ?? x JOIN events e ON e.id = x.event_id WHERE e.organizer_id = 1 AND e.title IN (?)',
        [table, titles],
      );
    }
    await db.query("DELETE FROM events WHERE organizer_id = ? AND status IN ('draft','pending') AND title IN (?)", [
      1,
      titles,
    ]);
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
