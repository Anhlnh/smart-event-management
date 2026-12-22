#!/usr/bin/env node
// AI03 — Đánh giá trợ lý tài liệu trên datasets/rag.json, so sánh CÓ và KHÔNG rerank.
// Cần: MySQL đã nạp seed, ai-service đang chạy (embed + rerank thật), GEMINI_API_KEY thật.
//   node scripts/evaluation/eval-rag.js [--delay 4000] [--modes rerank,cosine] [--retry-errors]
// --retry-errors: chỉ chạy lại các dòng bị lỗi dịch vụ trong results/rag.csv cũ rồi ghi đè kết quả gộp.
// Bước 1 tự nạp 2 file trong datasets/docs vào sự kiện 6 (nếu chưa có) và lập chỉ mục bằng indexer thật.
// Chỉ số mỗi chế độ:
//   retrieval_hit  : trang/tài liệu đúng nằm trong các đoạn đưa cho Gemini (không phụ thuộc LLM)
//   answer_ok      : found đúng + đủ answer_keys + trích đúng nguồn (câu có đáp án)
//   refuse_ok      : trả found=false cho câu tài liệu không có
// Ghi results/rag.csv và results/rag_summary.json.
const fs = require('fs');
const path = require('path');
const {
  HERE,
  db,
  readJson,
  readCsv,
  mergeRetry,
  sleep,
  writeCsv,
  writeJson,
  withRetry,
  pct,
  arg,
} = require('./_common');
const { MIME_PDF, MIME_DOCX, indexDocument } = require('../../src/ai/rag/indexer');
const { answerQuestion, retrieve } = require('../../src/ai/rag/answer');

const EVENT_ID = 6;
const DOCS = [
  { file: 'the-le-hackathon.pdf', mime: MIME_PDF },
  { file: 'lich-trinh-hackathon.docx', mime: MIME_DOCX },
];
// Không rerank: điểm là cosine, ngưỡng RAG_MIN_SCORE (của reranker) không áp được → lấy thẳng top đoạn theo cosine.
const MODES = { rerank: { rerank: true }, cosine: { rerank: false, minScore: -1 } };

async function ensureDocuments() {
  const owner = await db.one(
    'SELECT op.user_id FROM events e JOIN organizer_profiles op ON op.id = e.organizer_id WHERE e.id = ?',
    [EVENT_ID],
  );
  const ids = {};
  for (const d of DOCS) {
    let doc = await db.one('SELECT id, status FROM event_documents WHERE event_id = ? AND title = ?', [
      EVENT_ID,
      d.file,
    ]);
    if (!doc || doc.status !== 'ready') {
      if (doc) await db.query('DELETE FROM event_documents WHERE id = ?', [doc.id]);
      const r = await db.query(
        `INSERT INTO event_documents (event_id, title, file_url, mime_type, uploaded_by)
         VALUES (?, ?, 'https://example.com/evaluation', ?, ?)`,
        [EVENT_ID, d.file, d.mime, owner.user_id],
      );
      await indexDocument(r.insertId, fs.readFileSync(path.join(HERE, 'datasets', 'docs', d.file)));
      doc = await db.one('SELECT id, status FROM event_documents WHERE id = ?', [r.insertId]);
      if (doc.status !== 'ready') throw new Error(`Lập chỉ mục ${d.file} thất bại — ai-service có chạy không?`);
    }
    ids[d.file] = doc.id;
  }
  return ids;
}

const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFC');
const matchSource = (src, docIds, list) =>
  list.some((c) => c.document_id === docIds[src.document] && (src.page === null || c.page === src.page));

(async () => {
  const items = readJson('rag.json');
  const modes = (arg('modes', 'rerank,cosine') || '').split(',').filter((m) => MODES[m]);
  const delay = Number(arg('delay', 4000));
  const retryErrors = process.argv.includes('--retry-errors');
  const old = retryErrors ? readCsv('rag.csv') : [];
  const redo = new Set(old.filter((r) => r.error).map((r) => `${r.id}:${r.mode}`));
  const docIds = await ensureDocuments();
  const rows = [];
  for (const it of items) {
    for (const mode of modes) {
      if (retryErrors && !redo.has(`${it.id}:${mode}`)) continue;
      const opt = MODES[mode];
      let error = '';
      let out = { answer: '', citations: [], found: false };
      let hit = '';
      try {
        const r = await retrieve(EVENT_ID, it.question, opt);
        if (it.found) {
          hit = matchSource(
            it.source,
            docIds,
            r.chunks.map((c) => ({ document_id: c.document_id, page: c.page_number })),
          )
            ? 1
            : 0;
        }
        out = await withRetry(() => answerQuestion(EVENT_ID, it.question, opt));
      } catch (err) {
        error = `${err.code || ''} ${err.message}`.trim();
      }
      const keysOk = it.answer_keys.every((k) => norm(out.answer).includes(norm(k)));
      const srcOk = it.found ? matchSource(it.source, docIds, out.citations) : true;
      rows.push({
        id: it.id,
        mode,
        question: it.question,
        expected_found: it.found ? 1 : 0,
        got_found: out.found ? 1 : 0,
        retrieval_hit: hit,
        keys_ok: it.found ? (keysOk ? 1 : 0) : '',
        source_ok: it.found ? (srcOk ? 1 : 0) : '',
        answer_ok: it.found ? (out.found && keysOk && srcOk ? 1 : 0) : '',
        refuse_ok: it.found ? '' : out.found ? 0 : 1,
        answer: out.answer,
        citations: out.citations,
        error,
      });
      console.info(`${it.id} [${mode}] found=${out.found} ${error}`);
      await sleep(delay);
    }
  }
  const all = retryErrors ? mergeRetry(old, rows, (r) => `${r.id}:${r.mode}`) : rows;
  writeCsv('rag.csv', all);
  const summary = { feature: 'AI03', model: process.env.GEMINI_MODEL_MAIN, modes: {} };
  const one = (v) => Number(v) === 1;
  for (const mode of [...new Set(all.map((x) => x.mode))]) {
    const r = all.filter((x) => x.mode === mode);
    const pos = r.filter((x) => one(x.expected_found));
    const neg = r.filter((x) => !one(x.expected_found));
    summary.modes[mode] = {
      answerable: pos.length,
      unanswerable: neg.length,
      retrieval_hit: pct(pos.filter((x) => one(x.retrieval_hit)).length, pos.length),
      answer_accuracy: pct(pos.filter((x) => one(x.answer_ok)).length, pos.length),
      citation_accuracy: pct(pos.filter((x) => one(x.source_ok)).length, pos.length),
      refuse_accuracy: pct(neg.filter((x) => one(x.refuse_ok)).length, neg.length),
      errors: r.filter((x) => x.error).length,
    };
  }
  writeJson('rag_summary.json', summary);
  console.info(JSON.stringify(summary, null, 2));
  await db.pool.end();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
