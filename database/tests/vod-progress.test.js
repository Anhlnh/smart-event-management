// P3.07 — kiểm tra quyền và mốc xem tiếp, không cần kết nối MySQL hay Cloudinary.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');

Object.assign(process.env, {
  SESSION_SECRET: randomUUID(),
  DB_HOST: '127.0.0.1',
  DB_USER: 'offline',
  DB_NAME: 'offline',
  CLOUDINARY_CLOUD_NAME: '',
});
const db = require('../../src/config/db');
const upload = require('../../src/services/upload');
const vod = require('../../src/modules/vod/vod.service');

const viewer = { id: 7, role: 'attendee' };
const video = { id: 1, event_id: 16, organizer_id: 2, cloudinary_public_id: 'test', visibility: 'attendees' };

test('Video có vé chỉ tạo link sau khi kiểm tra quyền, không ghi tiến độ cho người thiếu vé', async (t) => {
  let ticket = null;
  t.mock.method(db, 'one', async (sql, args) => {
    if (sql.includes('FROM videos')) return video;
    if (sql.includes('FROM tickets')) {
      assert.deepEqual(args, [video.event_id, viewer.id]);
      return ticket;
    }
    return null;
  });
  const query = t.mock.method(db, 'query', async () => []);
  t.mock.method(upload, 'configured', () => true);
  const link = t.mock.method(upload, 'hlsUrl', () => 'test.m3u8');

  await assert.rejects(vod.getStream(1, null), { status: 401 });
  await assert.rejects(vod.getStream(1, viewer), { status: 403 });
  await assert.rejects(vod.saveProgress(1, viewer, 6), { status: 403 });
  assert.equal(link.mock.callCount(), 0);
  assert.equal(query.mock.callCount(), 0);

  ticket = { ok: 1 };
  assert.equal((await vod.getStream(1, viewer)).hls_url, 'test.m3u8');
  assert.equal(link.mock.callCount(), 1);
});

test('Trình phát và lịch sử dùng cùng mốc kết thúc cho cả video ngắn và dài', async (t) => {
  let row;
  t.mock.method(upload, 'configured', () => true);
  t.mock.method(upload, 'hlsUrl', () => 'test.m3u8');
  t.mock.method(db, 'one', async (sql) => (sql.includes('COUNT(*)') ? { total: 1 } : row));
  t.mock.method(db, 'query', async (sql) => (sql.includes('FROM video_chapters') ? [] : [row]));

  for (const [duration, position, finished] of [
    [5, 1, false],
    [5, 5, true],
    [12, 6, false],
    [12, 10, false],
    [12, 11, true],
    [600, 589, false],
    [600, 590, true],
    [0, 6, false],
  ]) {
    row = { ...video, visibility: 'public', duration_seconds: duration, position_seconds: position };
    const stream = await vod.getStream(1, viewer);
    const history = await vod.listHistory(viewer, { page: 1, limit: 12, offset: 0 });
    assert.equal(stream.resume_seconds, finished ? 0 : position, `stream ${position}/${duration}`);
    assert.equal(history.items[0].finished, finished, `lịch sử ${position}/${duration}`);
  }
});
