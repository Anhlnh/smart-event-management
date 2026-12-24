#!/usr/bin/env node
// P7.01 — kiểm tra tệp AI03 ngoại tuyến bằng chính bộ tách chữ và chia đoạn của SEMS.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

// indexer nạp cấu hình khi require. Lệnh này không cần .env, MySQL hay khóa AI.
Object.assign(process.env, {
  SESSION_SECRET: randomUUID(),
  DB_HOST: '127.0.0.1',
  DB_USER: 'offline',
  DB_PASSWORD: '',
  DB_NAME: 'offline',
});
const { MIME_PDF, MIME_DOCX, extractPages, chunkPages } = require('../../src/ai/rag/indexer');

// Mỗi cụm từ phải nằm trong một đoạn của đúng trang. DOCX chỉ có một khối văn bản, page = null.
const samples = [
  [6, 'the-le-hackathon.pdf', ['Đối tượng tham gia', 'Thời gian', '30 triệu đồng']],
  [6, 'lich-trinh-hackathon.docx', ['mã QR']],
  [7, 'event-7/lich-trinh-luyen-thi.pdf', ['Luyện thuật toán tại Phòng 2']],
  [7, 'event-7/phieu-duong-di.docx', ['mất 6 phút']],
  [8, 'event-8/lich-trinh-giao-dien.pdf', ['Bùi Thanh Tùng']],
  [8, 'event-8/phieu-ra-soat.docx', ['360 px']],
];

async function main() {
  const sources = new Set();
  for (const [eventId, file, markers] of samples) {
    const buffer = fs.readFileSync(path.join(__dirname, 'datasets', 'docs', file));
    assert.ok(buffer.length > 0 && buffer.length <= 10 * 1024 * 1024, `${file} có kích thước không hợp lệ`);
    const pdf = file.endsWith('.pdf');
    const pages = await extractPages(buffer, pdf ? MIME_PDF : MIME_DOCX);
    const chunks = chunkPages(pages);
    assert.equal(pages.length, markers.length, `${file} sai số trang hoặc khối văn bản`);
    assert.ok(chunks.length > 0 && chunks.length <= 400, `${file} sai số đoạn`);
    assert.ok(
      chunks.every((c) => c.content.length <= 800),
      `${file} có đoạn quá dài`,
    );
    for (const [i, marker] of markers.entries()) {
      const page = pdf ? i + 1 : null;
      assert.ok(
        chunks.some((c) => c.page === page && c.content.replace(/\s+/g, ' ').includes(marker)),
        `${file} thiếu “${marker}” ở trang ${page ?? 'DOCX'}`,
      );
      sources.add(`${eventId}/${path.basename(file)}/${page}`);
    }
    console.info(`✔ Sự kiện ${eventId} — ${file} (${chunks.length} đoạn)`);
  }

  const questions = require('./datasets/rag.json');
  for (const { id, event_id, found, source } of questions) {
    if (found) {
      assert.ok(sources.has(`${event_id}/${source.document}/${source.page}`), `${id} thiếu nguồn trích dẫn`);
    } else {
      assert.equal(source, null, `${id} là câu ngoài tài liệu nhưng có nguồn`);
    }
  }
  console.info(`✔ Đã đối chiếu nguồn của ${questions.length} câu trong rag.json.`);
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
