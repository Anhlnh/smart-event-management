#!/usr/bin/env node
// Kiểm thử lập chỉ mục tài liệu AI03 (P1.08): npm run test:rag
// Cần: CSDL đã nạp schema + seed. ai-service chạy ở AI_SERVICE_URL thì kiểm thử cả phần embedding
// (máy yếu: EMBED_BACKEND=hash, xem ai-service/README.md); ai-service tắt thì kiểm thử nhánh lỗi 'failed'.
// Tài liệu mẫu: scripts/evaluation/datasets/docs/ (thể lệ PDF 3 trang, lịch trình DOCX của sự kiện Hackathon).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const db = require('../../src/config/db');
const aiService = require('../../src/services/aiService');
const { MIME_PDF, MIME_DOCX, extractPages, chunkPages, indexDocument } = require('../../src/ai/rag/indexer');

const DOCS = path.join(__dirname, '..', '..', 'scripts', 'evaluation', 'datasets', 'docs');
const pdf = fs.readFileSync(path.join(DOCS, 'the-le-hackathon.pdf'));
const docx = fs.readFileSync(path.join(DOCS, 'lich-trinh-hackathon.docx'));
const created = [];

async function addDocument(eventId, title, mime) {
  const owner = await db.one(
    'SELECT op.user_id FROM events e JOIN organizer_profiles op ON op.id = e.organizer_id WHERE e.id = ?',
    [eventId],
  );
  const r = await db.query(
    `INSERT INTO event_documents (event_id, title, file_url, mime_type, uploaded_by)
     VALUES (?, ?, 'https://example.com/test-doc', ?, ?)`,
    [eventId, title, mime, owner.user_id],
  );
  created.push(r.insertId);
  return r.insertId;
}

function testChunking() {
  const text = 'Câu thử nghiệm số một có vài từ. '.repeat(80); // ~2.600 ký tự
  const chunks = chunkPages([{ page: 2, text }]);
  assert.ok(chunks.length >= 3 && chunks.length <= 5, `số đoạn ${chunks.length}`);
  for (const c of chunks) {
    assert.equal(c.page, 2);
    assert.ok(c.content.length <= 800, `đoạn dài ${c.content.length}`);
  }
  // Đoạn sau phải bắt đầu bằng phần cuối của đoạn trước (chồng lấn).
  const tail = chunks[0].content.slice(-60).trim().split(' ').slice(1).join(' ');
  assert.ok(chunks[1].content.includes(tail.slice(0, 30)), 'thiếu phần chồng lấn giữa hai đoạn');
  const short = chunkPages([
    { page: 1, text: 'Ngắn.' },
    { page: 2, text: 'Trang hai.' },
  ]);
  assert.deepEqual(
    short.map((c) => c.page),
    [1, 2],
    'đoạn không được vượt qua ranh giới trang',
  );
  console.info(`  ✔ Cắt đoạn ≤ 800 ký tự, chồng lấn, giữ số trang (${chunks.length} đoạn từ ${text.length} ký tự)`);
}

async function testExtract() {
  const pages = await extractPages(pdf, MIME_PDF);
  assert.deepEqual(
    pages.map((p) => p.page),
    [1, 2, 3],
  );
  assert.match(pages[2].text, /30 triệu đồng/);
  const docxPages = await extractPages(docx, MIME_DOCX);
  assert.equal(docxPages.length, 1);
  assert.equal(docxPages[0].page, null);
  assert.match(docxPages[0].text, /HACK-AI/);
  await assert.rejects(extractPages(Buffer.from('x'), 'text/plain'), /PDF hoặc DOCX/);
  console.info('  ✔ Tách chữ PDF theo trang (tiếng Việt có dấu) và DOCX');
}

async function testIndex(aiUp) {
  const eventId = 6; // Hackathon trong seed
  const pdfId = await addDocument(eventId, 'Thể lệ cuộc thi (kiểm thử)', MIME_PDF);
  const docxId = await addDocument(eventId, 'Lịch trình (kiểm thử)', MIME_DOCX);
  const r1 = await indexDocument(pdfId, pdf);
  const r2 = await indexDocument(docxId, docx);
  const row = await db.one('SELECT status, page_count, error_message FROM event_documents WHERE id = ?', [pdfId]);

  if (aiUp) {
    assert.equal(r1.status, 'ready', r1.error);
    assert.equal(r2.status, 'ready', r2.error);
    assert.equal(row.status, 'ready');
    assert.equal(row.page_count, 3);
    const chunks = await db.query(
      'SELECT chunk_index, page_number, CHAR_LENGTH(content) AS len, JSON_LENGTH(embedding) AS dim FROM document_chunks WHERE document_id = ? ORDER BY chunk_index',
      [pdfId],
    );
    assert.equal(chunks.length, r1.chunks);
    assert.deepEqual([...new Set(chunks.map((c) => c.page_number))], [1, 2, 3]);
    assert.ok(chunks.every((c) => c.dim > 0 && c.len <= 800));
    // Lập chỉ mục lại không nhân đôi đoạn.
    await indexDocument(pdfId, pdf);
    const again = await db.one('SELECT COUNT(*) AS n FROM document_chunks WHERE document_id = ?', [pdfId]);
    assert.equal(again.n, r1.chunks);
    // Xoá tài liệu xoá luôn đoạn.
    await db.query('DELETE FROM event_documents WHERE id = ?', [docxId]);
    const left = await db.one('SELECT COUNT(*) AS n FROM document_chunks WHERE document_id = ?', [docxId]);
    assert.equal(left.n, 0);
    console.info(
      `  ✔ Lập chỉ mục: PDF ${r1.chunks} đoạn (vector ${chunks[0].dim} chiều), DOCX ${r2.chunks} đoạn; lập lại không trùng; xoá tài liệu xoá đoạn`,
    );
  } else {
    assert.equal(r1.status, 'failed');
    assert.equal(row.status, 'failed');
    assert.match(row.error_message, /Dịch vụ AI đang tắt/);
    console.info(
      '  ✔ ai-service tắt: tài liệu chuyển failed kèm thông báo thân thiện (bật ai-service để thử phần embedding)',
    );
  }

  const badId = await addDocument(eventId, 'Tệp hỏng (kiểm thử)', MIME_PDF);
  const bad = await indexDocument(badId, Buffer.from('không phải PDF'));
  assert.equal(bad.status, 'failed');
  console.info('  ✔ Tệp hỏng: failed, không làm sập server');
}

async function main() {
  const aiUp = (await aiService.health()).ok === true;
  console.info(`Kiểm thử lập chỉ mục AI03 (ai-service ${aiUp ? 'đang chạy' : 'tắt'})`);
  testChunking();
  await testExtract();
  await testIndex(aiUp);
  console.info('Tất cả kiểm thử đều qua.');
}

main()
  .catch((err) => {
    console.error(`✘ ${err.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (created.length) await db.query('DELETE FROM event_documents WHERE id IN (?)', [created]).catch(() => {});
    await db.pool.end();
  });
