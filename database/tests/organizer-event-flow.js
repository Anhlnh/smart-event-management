#!/usr/bin/env node
// P5.03 — npm run test:organizer trên MySQL thử đã nạp seed.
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
  } finally {
    app.close();
    // Chỉ hai nháp thử. Khoá ngoại CASCADE dọn phiên, liên kết và loại vé, giữ nguyên diễn giả trong seed.
    await db.query("DELETE FROM events WHERE organizer_id = ? AND status = 'draft' AND title IN (?)", [1, titles]);
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
