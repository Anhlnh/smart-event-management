#!/usr/bin/env node
// AI04 — Sinh poster cho 20 mô tả trong datasets/poster_prompts.json bằng ĐÚNG luồng của app (src/ai/poster.js:
// dựng prompt tiếng Anh qua Gemini lite, có prompt mẫu dự phòng → ai-service /generate/poster, 4 ảnh/lần).
// Cần: ai-service có GPU (IMAGE_BACKEND=diffusers) hoặc hf_inference; GEMINI_API_KEY (không có thì dùng prompt mẫu).
//   node scripts/evaluation/eval-poster.js [--label base] [--delay 2000]
// Ghi ảnh vào results/posters/<label>/<id>_<k>.png và results/poster_<label>.csv (prompt, giây/ảnh).
// Sau đó chạy clip_score.py để tính CLIPScore; dùng --label lora khi đã bật IMAGE_LORA để so sánh.
const fs = require('fs');
const path = require('path');
const COUNT = 4;

function validateLabel(label) {
  if (typeof label !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(label)) {
    throw new Error('--label cần 1–64 ký tự a-z, 0-9, _ hoặc -, bắt đầu bằng chữ hoặc số');
  }
}

function emptyRow(it, label, error = '') {
  return {
    id: it.id,
    label,
    model: '',
    prompt_source: '',
    prompt: '',
    clip_text: it.clip_text,
    images: '',
    seconds_total: '',
    seconds_per_image: '',
    error,
  };
}

async function evaluateItem(it, label, dir, generate) {
  const row = emptyRow(it, label);
  try {
    if (!/^p\d+$/.test(it.id)) throw new Error('Mã mô tả poster không hợp lệ');
    const started = Date.now();
    const out = await generate();
    const seconds = (Date.now() - started) / 1000;
    if (!Array.isArray(out.images) || out.images.length !== COUNT) {
      throw new Error(`Cần đúng ${COUNT} ảnh, nhận được ${out.images?.length ?? 0}`);
    }
    const files = out.images.map((img, k) => {
      const file = `${it.id}_${k + 1}.png`;
      fs.writeFileSync(path.join(dir, file), Buffer.from(img.data_url.split(',')[1], 'base64'));
      return file;
    });
    return {
      ...row,
      model: out.model,
      prompt_source: out.prompt_source,
      prompt: out.prompt,
      images: files.join('|'),
      seconds_total: seconds.toFixed(3),
      seconds_per_image: (seconds / COUNT).toFixed(2),
    };
  } catch (err) {
    row.error = `${err.code || ''} ${err.message || ''}`.trim() || 'Lượt sinh poster thất bại';
    return row;
  }
}

async function runBatch(items, label, evaluate, writeCsv) {
  // Đánh dấu lại toàn bộ lượt trước khi ghi đè ảnh cùng nhãn từ lần chạy cũ.
  const name = `poster_${label}.csv`;
  const rows = items.map((it) => emptyRow(it, label, 'Chưa chạy'));
  writeCsv(name, rows);
  for (const [index, it] of items.entries()) {
    rows[index] = await evaluate(it, index);
    writeCsv(name, rows);
    const row = rows[index];
    console.info(`${it.id} ${row.error ? `✘ ${row.error}` : `✔ ${COUNT} ảnh, ${row.seconds_total} giây`}`);
  }
}

async function main() {
  const { RESULTS, readJson, sleep, writeCsv, sessionUser, withRetry, arg } = require('./_common');
  const { generatePosters } = require('../../src/ai/poster');
  const label = arg('label', 'base');
  validateLabel(label);
  const delay = Number(arg('delay', 2000));
  const dir = path.join(RESULTS, 'posters', label);
  fs.mkdirSync(dir, { recursive: true });
  const organizer = await sessionUser('organizer2@sems.local');
  const evaluate = async (it, index) => {
    if (index > 0) await sleep(delay);
    return evaluateItem(it, label, dir, () =>
      withRetry(() =>
        generatePosters(organizer.organizer_id, organizer.id, {
          title: it.title,
          description: it.description,
          style: it.style,
          color: it.color,
        }),
      ),
    );
  };
  await runBatch(readJson('poster_prompts.json'), label, evaluate, writeCsv);
}

if (require.main === module) {
  const { db } = require('./_common');
  main()
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => db.pool.end());
}

module.exports = { evaluateItem, runBatch, validateLabel };
