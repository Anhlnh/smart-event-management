#!/usr/bin/env node
// AI03 — Đánh giá trợ lý tài liệu trên datasets/rag.json, so sánh CÓ và KHÔNG rerank.
// Cần: MySQL đã nạp seed, ai-service đang chạy (embed + rerank thật), GEMINI_API_KEY thật.
//   node scripts/evaluation/eval-rag.js [--delay 4000] [--modes rerank,cosine] [--retry-errors]
// --retry-errors: chỉ chạy lại các dòng bị lỗi dịch vụ trong results/rag.csv cũ rồi ghi đè kết quả gộp.
// Bước 1 tự nạp 2 file trong datasets/docs vào sự kiện 6 (nếu chưa có) và lập chỉ mục bằng indexer thật.
// Chỉ số mỗi chế độ:
//   retrieval_hit  : trang/tài liệu đúng nằm trong các đoạn đưa cho Gemini (không phụ thuộc LLM)
//   answer_ok      : found đúng + đủ answer_keys + trích đúng nguồn (câu có đáp án)
//   refuse_ok      : trả found=false cho câu tài liệu không có, lỗi dịch vụ tính 0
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
const { answerQuestion } = require('../../src/ai/rag/answer');
const env = require('../../src/config/env');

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

// Tách từng cụm chữ số để "5" không khớp "15", nhưng "8" vẫn khớp "08:00".
const norm = (s) =>
  String(s || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\d+/g, (n) => ` ${n.replace(/^0+(?=\d)/, '')} `);
const matchSource = (src, docIds, list) =>
  list.some((c) => c.document_id === docIds[src.document] && (src.page === null || c.page === src.page));

async function evaluateItem(item, mode, docIds) {
  let error = '';
  let hit = '';
  let out;
  try {
    out = await withRetry(() => {
      // Chỉ ghi nhận truy hồi của lần thử cuối cùng.
      hit = '';
      return answerQuestion(item.event_id, item.question, {
        ...MODES[mode],
        onRetrieved(chunks) {
          if (!item.found) return;
          const sources = chunks.map((c) => ({ document_id: c.document_id, page: c.page_number }));
          hit = Number(matchSource(item.source, docIds, sources));
        },
      });
    });
  } catch (err) {
    error = `${err.code || ''} ${err.message}`.trim() || 'Lượt đánh giá thất bại';
  }
  const answer = out?.answer ?? '';
  const citations = out?.citations ?? [];
  const text = norm(answer);
  const keysOk = item.found && item.answer_keys.every((k) => text.includes(norm(k)));
  const sourceOk = item.found && matchSource(item.source, docIds, citations);
  return {
    id: item.id,
    mode,
    question: item.question,
    expected_found: Number(item.found),
    got_found: out ? Number(out.found) : '',
    retrieval_hit: hit,
    keys_ok: item.found ? Number(keysOk) : '',
    source_ok: item.found ? Number(sourceOk) : '',
    answer_ok: item.found ? Number(out?.found === true && keysOk && sourceOk) : '',
    refuse_ok: item.found ? '' : Number(out?.found === false),
    answer,
    citations,
    error,
  };
}

const rowKey = (r) => `${r.id}:${r.mode}`;
const one = (v) => Number(v) === 1;

function mergeResults(old, rows) {
  // CSV cũ có thể ghi got_found=0 và refuse_ok=1 khi lỗi, kể cả ở chế độ không được chạy lại.
  return mergeRetry(old, rows, rowKey).map((r) =>
    r.error ? { ...r, got_found: '', refuse_ok: one(r.expected_found) ? '' : 0 } : r,
  );
}

function summarize(all) {
  const summary = { feature: 'AI03', model: env.gemini.modelMain, modes: {} };
  for (const mode of new Set(all.map((x) => x.mode))) {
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
  return summary;
}

async function main() {
  const items = readJson('rag.json');
  const modes = (arg('modes', 'rerank,cosine') || '').split(',').map((m) => m.trim());
  if (modes.some((m) => !Object.hasOwn(MODES, m)) || new Set(modes).size !== modes.length) {
    throw new Error('Chọn --modes rerank, cosine hoặc rerank,cosine. Mỗi chế độ chỉ dùng một lần.');
  }
  const delay = Number(arg('delay', 4000));
  const retryErrors = process.argv.includes('--retry-errors');
  const old = retryErrors ? readCsv('rag.csv') : [];
  const redo = new Set(old.filter((r) => r.error && modes.includes(r.mode)).map(rowKey));
  if (retryErrors && !redo.size) {
    console.info('Không có câu lỗi cần chạy lại trong các chế độ đã chọn.');
    return;
  }
  const docIds = await ensureDocuments();
  const rows = [];
  for (const it of items) {
    for (const mode of modes) {
      if (retryErrors && !redo.has(`${it.id}:${mode}`)) continue;
      const row = await evaluateItem(it, mode, docIds);
      rows.push(row);
      console.info(`${it.id} [${mode}] ${row.error || `found=${Boolean(row.got_found)}`}`);
      await sleep(delay);
    }
  }
  const all = retryErrors ? mergeResults(old, rows) : rows;
  writeCsv('rag.csv', all);
  const summary = summarize(all);
  writeJson('rag_summary.json', summary);
  console.info(JSON.stringify(summary, null, 2));
}

if (require.main === module) {
  main()
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => db.pool.end());
}

module.exports = { evaluateItem, mergeResults, summarize };
