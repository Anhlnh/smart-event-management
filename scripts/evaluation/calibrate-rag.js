#!/usr/bin/env node
// P1.09 — chọn ngưỡng cho điểm đoạn gốc. Không gọi Gemini hoặc dùng câu Hackathon để chọn.
const fs = require('node:fs');
const path = require('node:path');
const { db, readJson, writeJson } = require('./_common');
const { MIME_PDF, MIME_DOCX, extractPages, chunkPages } = require('../../src/ai/rag/indexer');
const aiService = require('../../src/services/aiService');

const sources = {
  7: ['lich-trinh-luyen-thi.pdf', 'phieu-duong-di.docx'],
  8: ['lich-trinh-giao-dien.pdf', 'phieu-ra-soat.docx'],
};

function chooseThreshold(samples) {
  const positives = samples.filter((s) => s.src !== null);
  const negatives = samples.filter((s) => s.src === null);
  if (!positives.length || !negatives.length) throw new Error('Cần cả câu có và ngoài tài liệu.');
  const scores = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6].map((threshold) => ({
    threshold,
    hits: positives.filter((s) => s.src >= threshold).length,
    reject: negatives.filter((s) => s.max < threshold).length,
  }));
  // Giữ ít nhất 80% câu ngoài tài liệu dưới ngưỡng. Nếu số câu giữ đúng nguồn bằng nhau, chọn ngưỡng cao hơn.
  const viable = scores.filter((s) => s.reject / negatives.length >= 0.8);
  const picked = viable.sort((a, b) => b.hits - a.hits || b.threshold - a.threshold)[0] ?? null;
  return { scores, picked };
}

async function calibrate(questions) {
  const passages = new Map();
  for (const [event, files] of Object.entries(sources)) {
    const chunks = [];
    for (const file of files) {
      const ext = path.extname(file).slice(1);
      const input = fs.readFileSync(path.join(__dirname, 'datasets', 'docs', 'event-' + event, file));
      const pages = await extractPages(input, ext === 'pdf' ? MIME_PDF : MIME_DOCX);
      const parts = chunkPages(pages);
      if (!parts.length) throw new Error('Tài liệu thử rỗng.');
      chunks.push(...parts.map((part) => ({ ext, text: part.content })));
    }
    if (chunks.length > 10) throw new Error('Bộ thử vượt quá 10 đoạn đầu vào của bước xếp hạng.');
    passages.set(Number(event), chunks);
  }
  const samples = [];
  for (const [event, ext, question] of questions) {
    const chunks = passages.get(event);
    if (!chunks || (ext !== null && !chunks.some((c) => c.ext === ext))) {
      throw new Error('Câu hiệu chỉnh không thuộc tài liệu sự kiện 7 hoặc 8.');
    }
    const values = await aiService.rerank(
      question,
      chunks.map((c) => c.text),
      { feature: 'AI03' },
    );
    const src = ext === null ? null : Math.max(...values.filter((_, i) => chunks[i].ext === ext));
    samples.push({ event, ext, question, max: Math.max(...values), src });
  }
  return { samples, ...chooseThreshold(samples) };
}

async function main() {
  const health = await aiService.health();
  if (!health.ok || !health.rerank_model) throw new Error('Kiểm tra mô hình xếp hạng trên ai-service.');
  const result = await calibrate(readJson('rag_dev.json'));
  writeJson('rag_dev_scores.json', { model: health.rerank_model, ...result });
  console.info(result.scores);
  console.info('Ngưỡng đề xuất', result.picked?.threshold ?? 'không có ngưỡng đạt yêu cầu');
}

if (require.main === module) {
  main()
    .catch((err) => {
      console.error(err.message);
      process.exitCode = 1;
    })
    .finally(() => db.pool.end());
}

module.exports = { calibrate, chooseThreshold };
