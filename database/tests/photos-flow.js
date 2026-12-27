#!/usr/bin/env node
// Kiểm thử album ảnh kỷ niệm (O15) và bộ lọc "Đã diễn ra" (C02): npm run test:photos
// Không gọi Cloudinary hay Facebook thật: thay uploader của Cloudinary và fetch tới *.fbcdn.net bằng bản giả trong tiến trình.
// Cần database seed mới (npm run db:schema && npm run db:procedures && npm run db:seed).
process.env.CLOUDINARY_CLOUD_NAME = process.env.CLOUDINARY_CLOUD_NAME || 'demo-cloud';
process.env.CLOUDINARY_API_KEY = process.env.CLOUDINARY_API_KEY || '123456';
process.env.CLOUDINARY_API_SECRET = process.env.CLOUDINARY_API_SECRET || 'test-secret';

const assert = require('node:assert/strict');
const { Writable } = require('node:stream');
const cloudinary = require('cloudinary').v2;
const db = require('../../src/config/db');
const photos = require('../../src/modules/organizer/organizer.photos');
const { Browser, startApp } = require('./_browser');

// Cloudinary giả: trả URL theo số thứ tự.
let uploads = 0;
cloudinary.uploader.upload_stream = (options, cb) =>
  new Writable({
    write(chunk, enc, next) {
      next();
    },
    final(done) {
      uploads += 1;
      cb(null, {
        secure_url: `https://res.cloudinary.com/demo-cloud/image/upload/sems/photos/p${uploads}.jpg`,
        public_id: `p${uploads}`,
        bytes: 10,
      });
      done();
    },
  });

// Máy chủ ảnh giả: https://x.fbcdn.net/<tên> trả ảnh PNG có nội dung theo tên (a và a-copy cùng nội dung).
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  if (!url.hostname.endsWith('fbcdn.net')) return realFetch(input, init);
  const name = url.pathname.slice(1);
  if (name === 'redirect')
    return new Response(null, { status: 302, headers: { location: 'https://example.com/a.png' } });
  if (name === 'html') return new Response('<html></html>', { headers: { 'content-type': 'text/html' } });
  if (name === 'missing') return new Response('no', { status: 404 });
  const content = Buffer.from(`PNG-${name.replace('-copy', '')}`);
  return new Response(content, { headers: { 'content-type': 'image/png', 'content-length': String(content.length) } });
};

const img = (name) => `https://scontent.xx.fbcdn.net/${name}`;

async function main() {
  assert.equal(photos.isAllowedUrl('https://scontent.fsgn5-1.fna.fbcdn.net/v/t39/a.jpg'), true);
  assert.equal(photos.isAllowedUrl('http://scontent.xx.fbcdn.net/a.jpg'), false);
  assert.equal(photos.isAllowedUrl('https://fbcdn.net.evil.com/a.jpg'), false);
  assert.equal(photos.isAllowedUrl('https://127.0.0.1/a.jpg'), false);
  assert.equal(photos.isAllowedUrl('https://user@scontent.xx.fbcdn.net/a.jpg'), false);
  console.info('  ✔ Chỉ nhận liên kết https từ host trong danh sách (chống SSRF)');

  await db.query('DELETE FROM event_photos');
  await db.query('UPDATE events SET cover_url = NULL WHERE id = 98');
  const ev = await db.one('SELECT slug FROM events WHERE id = 98');

  const app = startApp();
  try {
    const doanHoi = new Browser(app.base);
    await doanHoi.login('doanhoi@sems.local'); // BTC 6, sở hữu sự kiện 98 trong seed
    const other = new Browser(app.base);
    await other.login('organizer@sems.local'); // BTC 1

    let r = await doanHoi.api('POST', '/api/organizer/events/98/photos/import', {
      urls: [
        img('a'),
        img('b'),
        img('a-copy'),
        img('redirect'),
        img('html'),
        img('missing'),
        'https://example.com/x.png',
      ],
      set_cover: true,
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const res1 = r.data.data;
    assert.equal(res1.added.length, 2, JSON.stringify(res1));
    assert.equal(res1.duplicates, 1);
    assert.equal(res1.failed.length, 4);
    assert.equal(res1.cover_url, res1.added[0].url);
    const cover = await db.one('SELECT cover_url FROM events WHERE id = 98');
    assert.equal(cover.cover_url, res1.added[0].url);
    console.info(
      '  ✔ Nhập từ liên kết: bỏ ảnh trùng nội dung, chặn chuyển hướng/không phải ảnh/host lạ, ảnh đầu làm bìa',
    );

    r = await doanHoi.api('POST', '/api/organizer/events/98/photos/import', { urls: [img('a')] });
    assert.equal(r.data.data.added.length, 0);
    assert.equal(r.data.data.duplicates, 1);

    r = await doanHoi.api('POST', '/api/organizer/events/98/photos/import', {
      urls: ['http://scontent.xx.fbcdn.net/a'],
    });
    assert.equal(r.status, 400);
    assert.equal(r.data.error.code, 'VALIDATION_ERROR');
    r = await doanHoi.api('POST', '/api/organizer/events/98/photos/import', { urls: [] });
    assert.equal(r.status, 400);

    r = await other.api('POST', '/api/organizer/events/98/photos/import', { urls: [img('c')] });
    assert.equal(r.status, 404, 'BTC khác không nhập được vào sự kiện không phải của mình');
    console.info('  ✔ Sai dữ liệu → VALIDATION_ERROR; BTC khác → 404');

    const fd = new FormData();
    fd.append('file', new Blob([Buffer.from('PNG-upload')], { type: 'image/png' }), 'anh.png');
    fd.append('caption', 'Chụp ảnh tập thể');
    r = await doanHoi.req('/api/organizer/events/98/photos', {
      method: 'POST',
      body: fd,
      headers: { 'X-CSRF-Token': doanHoi.token },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const uploaded = r.data.data.photo;
    assert.equal(uploaded.caption, 'Chụp ảnh tập thể');

    const list = await db.query('SELECT id, url FROM event_photos WHERE event_id = 98 ORDER BY sort_order');
    assert.equal(list.length, 3);
    r = await other.api('POST', `/api/organizer/photos/${list[1].id}/cover`, {});
    assert.equal(r.status, 404);
    r = await doanHoi.api('POST', `/api/organizer/photos/${list[1].id}/cover`, {});
    assert.equal(r.status, 200);
    assert.equal((await db.one('SELECT cover_url FROM events WHERE id = 98')).cover_url, list[1].url);
    r = await other.api('DELETE', `/api/organizer/photos/${list[0].id}`);
    assert.equal(r.status, 404);
    r = await doanHoi.api('DELETE', `/api/organizer/photos/${list[0].id}`);
    assert.equal(r.status, 200);
    console.info('  ✔ Tải ảnh từ máy kèm chú thích; đặt làm bìa, xoá — chỉ BTC chủ sự kiện');

    r = await doanHoi.req('/organizer/events/98/photos');
    assert.equal(r.status, 200);
    assert.match(r.html, /Ảnh kỷ niệm/);
    r = await other.req('/organizer/events/98/photos');
    assert.equal(r.status, 404);
    r = await doanHoi.req('/organizer/photos/import');
    assert.equal(r.status, 200);

    const guest = new Browser(app.base);
    r = await guest.req(`/events/${ev.slug}`);
    assert.equal(r.status, 200);
    assert.match(r.html, /Ảnh kỷ niệm/);
    assert.ok(r.html.includes(list[1].url));
    assert.ok(!r.html.includes(list[0].url), 'ảnh đã xoá không còn hiện');
    console.info('  ✔ Trang sự kiện hiện album "Ảnh kỷ niệm"');

    r = await guest.req('/api/events?time=past&limit=50');
    assert.equal(r.status, 200);
    const past = r.data.data;
    assert.ok(past.length > 10);
    const now = Date.now();
    assert.ok(past.every((e) => new Date(e.end_at).getTime() < now));
    for (let i = 1; i < past.length; i += 1) assert.ok(new Date(past[i - 1].start_at) >= new Date(past[i].start_at));
    r = await guest.req('/events?time=past');
    assert.equal(r.status, 200);
    assert.match(r.html, /Đã diễn ra/);
    r = await guest.req('/api/events?time=lol');
    assert.equal(r.status, 400);
    console.info('  ✔ Bộ lọc "Đã diễn ra": chỉ sự kiện đã kết thúc, gần nhất trước; giá trị lạ → 400');
  } finally {
    app.close();
    await db.query('DELETE FROM event_photos');
    await db.query('UPDATE events SET cover_url = NULL WHERE id = 98');
    await db.pool.end();
  }
  console.info('photos-flow: OK');
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
