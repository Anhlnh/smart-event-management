#!/usr/bin/env node
// AI03 — Đánh giá trợ lý tài liệu trên datasets/rag.json, so sánh CÓ và KHÔNG rerank.
// Cần: MySQL đã nạp seed, ai-service đang chạy (embed + rerank thật), GEMINI_API_KEY thật.
//   node scripts/evaluation/eval-rag.js [--delay 4000] [--modes rerank,cosine] [--resume | --retry-errors]
// --prepare-only: lập chỉ mục tài liệu thử cho AI02 và AI03, chưa gọi Gemini.
// --retry-errors: chỉ chạy lại các dòng bị lỗi dịch vụ trong results/rag.csv cũ rồi ghi đè kết quả gộp.
// Bước 1 nạp 2 file trong datasets/docs vào sự kiện 6 trên DB thử và lập lại chỉ mục bằng indexer thật.
// Chỉ số mỗi chế độ:
//   retrieval_hit  : trang/tài liệu đúng nằm trong các đoạn đưa cho Gemini (không phụ thuộc LLM)
//   answer_ok      : found đúng + đủ answer_keys + trích đúng nguồn (câu có đáp án)
//   refuse_ok      : trả found=false cho câu tài liệu không có, lỗi dịch vụ tính 0
// Ghi results/rag.csv và results/rag_summary.json.
const fs = require('fs');
const path = require('path');
const { createHash } = require('node:crypto');
const { HERE, db, readJson, readCsv, sleep, writeCsv, writeJson, withRetry, pct, arg } = require('./_common');
const { MIME_PDF, MIME_DOCX, indexDocument } = require('../../src/ai/rag/indexer');
const { answerQuestion } = require('../../src/ai/rag/answer');
const aiService = require('../../src/services/aiService');
const env = require('../../src/config/env');

const EVENT_ID = 6;
const FIXTURE_URL = 'https://example.com/evaluation';
const DOCS = [
  { file: 'the-le-hackathon.pdf', mime: MIME_PDF },
  { file: 'lich-trinh-hackathon.docx', mime: MIME_DOCX },
];
// Không rerank: điểm là cosine, ngưỡng RAG_MIN_SCORE (của reranker) không áp được → lấy thẳng top đoạn theo cosine.
const MODES = { rerank: { rerank: true }, cosine: { rerank: false, minScore: -1 } };

async function ensureDocuments() {
  if (env.nodeEnv === 'production') throw new Error('Chỉ lập chỉ mục mẫu trên DB thử.');
  const owner = await db.one(
    'SELECT op.user_id FROM events e JOIN organizer_profiles op ON op.id = e.organizer_id WHERE e.id = ?',
    [EVENT_ID],
  );
  if (!owner) throw new Error('Thiếu sự kiện mẫu. Hãy kiểm tra DB thử và seed_eval.sql.');
  const existing = await db.query('SELECT id, title, file_url, mime_type FROM event_documents WHERE event_id = ?', [
    EVENT_ID,
  ]);
  // Không đụng tới tài liệu BTC kể cả khi tên tệp giống bộ thử.
  if (
    new Set(existing.map((row) => row.title)).size !== existing.length ||
    existing.some(
      (row) => row.file_url !== FIXTURE_URL || !DOCS.some((d) => d.file === row.title && d.mime === row.mime_type),
    )
  ) {
    throw new Error('Sự kiện có tài liệu khác bộ thử hoặc trùng tên. Dùng DB thử riêng để đo AI03.');
  }
  const ids = {};
  for (const d of DOCS) {
    const input = fs.readFileSync(path.join(HERE, 'datasets', 'docs', d.file));
    let id = existing.find((row) => row.title === d.file)?.id;
    if (!id) {
      const r = await db.query(
        'INSERT INTO event_documents (event_id, title, file_url, mime_type, uploaded_by) VALUES (?, ?, ?, ?, ?)',
        [EVENT_ID, d.file, FIXTURE_URL, d.mime, owner.user_id],
      );
      id = r.insertId;
    }
    // Tệp hoặc mô hình có thể đã đổi dù trạng thái cũ là ready.
    const result = await indexDocument(id, input);
    if (result.status !== 'ready') throw new Error(`Lập chỉ mục ${d.file} thất bại — ai-service có chạy không?`);
    ids[d.file] = id;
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
  list.some((c) => c.document_id === docIds[src.document] && c.page === src.page);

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
  const merged = new Map([...old, ...rows].map((row) => [rowKey(row), row]));
  return [...merged.values()].map((r) =>
    r.error
      ? { ...r, got_found: '', answer_ok: one(r.expected_found) ? 0 : '', refuse_ok: one(r.expected_found) ? '' : 0 }
      : r,
  );
}

function runSignature(items, health) {
  const hash = createHash('sha256');
  hash.update(
    JSON.stringify({
      items,
      model: env.gemini.modelMain,
      fallback: env.gemini.modelFallback,
      lite: env.gemini.modelLite,
      embed: health.embed_model,
      rerank: health.rerank_model,
      minScore: env.ai.ragMinScore,
    }),
  );
  for (const doc of DOCS) hash.update(fs.readFileSync(path.join(HERE, 'datasets', 'docs', doc.file)));
  return hash.digest('hex');
}

function planRag(items, modes, old, { retryErrors, resume, signature }) {
  if (retryErrors && resume) throw new Error('Chỉ chọn --resume hoặc --retry-errors.');
  const previous = new Map();
  const byId = new Map(items.map((item) => [item.id, item]));
  for (const row of old) {
    const key = rowKey(row);
    const item = byId.get(row.id);
    if (
      !item ||
      !Object.hasOwn(MODES, row.mode) ||
      previous.has(key) ||
      item.question !== row.question ||
      String(row.expected_found) !== String(Number(item.found)) ||
      row.run_signature !== signature
    ) {
      throw new Error('Kết quả AI03 không cùng bộ thử hoặc cấu hình. Lưu riêng rồi chạy lại cả bộ.');
    }
    previous.set(key, row);
  }
  const pending = [];
  for (const item of items) {
    for (const mode of modes) {
      const row = previous.get(rowKey({ id: item.id, mode }));
      if (retryErrors ? !row?.error : resume && row) continue;
      pending.push({ item, mode });
    }
  }
  return pending;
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
  if (!Number.isFinite(delay) || delay < 0) throw new Error('--delay cần là số mili giây không âm.');
  const prepare = process.argv.includes('--prepare-only');
  const retryErrors = process.argv.includes('--retry-errors');
  const resume = process.argv.includes('--resume');
  if (prepare && (retryErrors || resume)) throw new Error('Chạy --prepare-only riêng trước khi đo.');
  if (!Number.isFinite(env.ai.ragMinScore) || env.ai.ragMinScore < 0 || env.ai.ragMinScore > 1) {
    throw new Error('RAG_MIN_SCORE phải từ 0 đến 1.');
  }
  const old = retryErrors || resume ? readCsv('rag.csv') : [];
  if (retryErrors && !old.length) throw new Error('Chưa có rag.csv để thử lại.');
  const health = await aiService.health();
  if (
    !health.ok ||
    !health.embed_model ||
    health.embed_model.startsWith('hash (') ||
    (!prepare && modes.includes('rerank') && !health.rerank_model)
  ) {
    throw new Error('Kiểm tra ai-service, mô hình embedding và mô hình xếp hạng trước khi đo AI03.');
  }
  if (prepare) {
    await ensureDocuments();
    console.info('Đã lập chỉ mục hai tài liệu thử. Chưa gọi Gemini.');
    return;
  }
  const signature = runSignature(items, health);
  const pending = planRag(items, modes, old, { retryErrors, resume, signature });
  const docIds = pending.length ? await ensureDocuments() : {};
  let all = mergeResults(old, []);
  for (const task of pending) {
    const { item, mode } = task;
    const row = await evaluateItem(item, mode, docIds);
    all = mergeResults(all, [{ ...row, run_signature: signature }]);
    writeCsv('rag.csv', all);
    console.info(`${item.id} [${mode}] ${row.error || `found=${Boolean(row.got_found)}`}`);
    if (task !== pending.at(-1)) await sleep(delay);
  }
  if (pending.length) {
    const latest = await aiService.health();
    if (!latest.ok) throw new Error('Chưa xác minh được mô hình cuối lần đo. Kiểm tra ai-service rồi chạy --resume.');
    if (signature !== runSignature(items, latest)) {
      throw new Error('Tài liệu hoặc mô hình đã đổi giữa lần đo. Lưu riêng CSV và chạy lại từ đầu.');
    }
  }
  const summary = summarize(all);
  summary.run_signature = signature;
  summary.min_score = env.ai.ragMinScore;
  summary.embed_model = health.embed_model;
  summary.rerank_model = health.rerank_model;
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

module.exports = { ensureDocuments, evaluateItem, mergeResults, planRag, runSignature, summarize };
