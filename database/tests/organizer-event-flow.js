#!/usr/bin/env node
// P5.02, P5.03, P5.11, P5.12 — npm run test:organizer trên MySQL thử đã nạp seed.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const dayjs = require('dayjs');
const db = require('../../src/config/db');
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

async function main() {
  const app = startApp();
  const b = new Browser(app.base);
  const path = '/api/organizer/events';
  const titles = [`Nháp A ${randomUUID()}`, `Nháp B ${randomUUID()}`];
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
    const a = await draft(titles[0]);
    const other = await draft(titles[1]);
    const id = a.event.id;
    const otherId = other.event.id;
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
