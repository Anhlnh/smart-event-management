#!/usr/bin/env node
// Kiểm thử dịch vụ upload (P6.03): npm run test:upload
// Không gọi Cloudinary thật: dùng khoá giả để kiểm tra chữ ký, giới hạn kích thước/định dạng và phân quyền.
process.env.CLOUDINARY_CLOUD_NAME = process.env.CLOUDINARY_CLOUD_NAME || 'demo-cloud';
process.env.CLOUDINARY_API_KEY = process.env.CLOUDINARY_API_KEY || '123456';
process.env.CLOUDINARY_API_SECRET = process.env.CLOUDINARY_API_SECRET || 'test-secret';

const assert = require('node:assert/strict');
const express = require('express');
const cloudinary = require('cloudinary').v2;
const env = require('../../src/config/env');
const upload = require('../../src/services/upload');
const { Browser, startApp } = require('./_browser');

async function testMulter() {
  // App nhỏ chỉ để thử middleware multer (route thật của P4.08/P5.03/P5.09 dùng y như vậy).
  const mini = express();
  mini.post('/img', upload.imageUpload('file'), (req, res) =>
    res.json({ size: req.file.size, type: req.file.mimetype }),
  );
  mini.post('/doc', upload.documentUpload('file'), (req, res) => res.json({ name: req.file.originalname }));
  mini.use((err, req, res, next) =>
    res.status(err.status || 500).json({ code: err.code, message: err.message, next: !!next }),
  );
  const server = mini.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const send = async (path, bytes, type, name) => {
    const fd = new FormData();
    fd.append('file', new Blob([Buffer.alloc(bytes, 1)], { type }), name);
    const r = await fetch(base + path, { method: 'POST', body: fd });
    return { status: r.status, body: await r.json() };
  };
  try {
    let r = await send('/img', 2 * 1024 * 1024, 'image/png', 'a.png');
    assert.equal(r.status, 200);
    assert.equal(r.body.size, 2 * 1024 * 1024);
    r = await send('/img', 2 * 1024 * 1024 + 1, 'image/png', 'big.png');
    assert.equal(r.status, 400);
    assert.match(r.body.message, /tối đa 2 MB/);
    r = await send('/img', 100, 'image/gif', 'a.gif');
    assert.equal(r.body.code, 'VALIDATION_ERROR');
    r = await send('/doc', 10 * 1024 * 1024, 'application/pdf', 'the-le.pdf');
    assert.equal(r.status, 200);
    r = await send('/doc', 10 * 1024 * 1024 + 1, 'application/pdf', 'to.pdf');
    assert.equal(r.status, 400);
    assert.match(r.body.message, /tối đa 10 MB/);
    r = await send('/doc', 100, 'text/plain', 'a.txt');
    assert.match(r.body.message, /PDF hoặc DOCX/);
    console.info('  ✔ Ảnh ≤ 2 MB (JPG/PNG/WebP), tài liệu ≤ 10 MB (PDF/DOCX); sai thì VALIDATION_ERROR');
  } finally {
    server.close();
  }
  assert.throws(() => upload.uploadDataUrl('khong-phai-anh'), /Ảnh không hợp lệ/);
}

function testVideoThumbnail() {
  const id = `${upload.videoFolder(1)}/clip`;
  const url = new URL(upload.videoThumbnail(id));
  assert.ok(url.pathname.endsWith(`/${id}.jpg`));
  assert.match(url.pathname, /[/,]f_jpg[,/]/, 'Yêu cầu Cloudinary trả ảnh JPEG cho video');
  console.info('  ✔ Ảnh thu nhỏ video yêu cầu định dạng JPEG');
}

async function testSignature() {
  const app = startApp();
  try {
    const org = new Browser(app.base);
    await org.login('organizer@sems.local'); // BTC id 1, sở hữu sự kiện 1
    let r = await org.api('POST', '/api/organizer/uploads/video-signature', { event_id: 1 });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const s = r.data.data;
    assert.equal(s.folder, `${env.cloudinary.folder}/videos/event-1`);
    assert.equal(
      s.signature,
      cloudinary.utils.api_sign_request({ timestamp: s.timestamp, folder: s.folder }, 'test-secret'),
    );
    assert.ok(!('api_secret' in s), 'không trả api_secret ra trình duyệt');

    r = await org.api('POST', '/api/organizer/uploads/video-signature', { event_id: 6 }); // sự kiện của BTC khác
    assert.equal(r.status, 404);
    r = await org.api('POST', '/api/organizer/uploads/video-signature', { event_id: 'abc' });
    assert.equal(r.data.error.code, 'VALIDATION_ERROR');

    const attendee = new Browser(app.base);
    await attendee.login('attendee@sems.local');
    r = await attendee.api('POST', '/api/organizer/uploads/video-signature', { event_id: 1 });
    assert.equal(r.status, 403);
    const guest = new Browser(app.base);
    r = await guest.api('POST', '/api/organizer/uploads/video-signature', { event_id: 1 });
    assert.equal(r.status, 401);
    console.info('  ✔ Chữ ký video đúng thuật toán Cloudinary, chỉ BTC sở hữu sự kiện lấy được (404/403/401)');
  } finally {
    app.close();
  }
}

async function main() {
  console.info('Kiểm thử upload (Cloudinary giả lập)');
  await testMulter();
  testVideoThumbnail();
  await testSignature();
  console.info('Tất cả kiểm thử đều qua.');
}

main()
  .catch((err) => {
    console.error(`✘ ${err.stack}`);
    process.exitCode = 1;
  })
  .finally(() => process.exit(process.exitCode || 0));
