#!/usr/bin/env node
// AI04 — Sinh poster cho 20 mô tả trong datasets/poster_prompts.json bằng ĐÚNG luồng của app (src/ai/poster.js:
// dựng prompt tiếng Anh qua Gemini lite, có prompt mẫu dự phòng → ai-service /generate/poster, 4 ảnh/lần).
// Cần: ai-service có GPU (IMAGE_BACKEND=diffusers) hoặc hf_inference; GEMINI_API_KEY (không có thì dùng prompt mẫu).
//   node scripts/evaluation/eval-poster.js [--label base] [--delay 2000]
// Ghi ảnh vào results/posters/<label>/<id>_<k>.png và results/poster_<label>.csv (prompt, giây/ảnh).
// Sau đó chạy clip_score.py để tính CLIPScore; dùng --label lora khi đã bật IMAGE_LORA để so sánh.
const fs = require('fs');
const path = require('path');
const { RESULTS, db, readJson, sleep, writeCsv, sessionUser, withRetry, arg } = require('./_common');
const { generatePosters } = require('../../src/ai/poster');

(async () => {
  const label = arg('label', 'base');
  const delay = Number(arg('delay', 2000));
  const dir = path.join(RESULTS, 'posters', label);
  fs.mkdirSync(dir, { recursive: true });
  const organizer = await sessionUser('organizer2@sems.local');
  const rows = [];
  for (const it of readJson('poster_prompts.json')) {
    const started = Date.now();
    try {
      const out = await withRetry(() =>
        generatePosters(organizer.organizer_id, organizer.id, {
          title: it.title,
          description: it.description,
          style: it.style,
          color: it.color,
        }),
      );
      const seconds = (Date.now() - started) / 1000;
      const files = out.images.map((img, k) => {
        const file = `${it.id}_${k + 1}.png`;
        fs.writeFileSync(path.join(dir, file), Buffer.from(img.data_url.split(',')[1], 'base64'));
        return file;
      });
      rows.push({
        id: it.id,
        label,
        model: out.model,
        prompt_source: out.prompt_source,
        prompt: out.prompt,
        clip_text: it.clip_text,
        images: files.join('|'),
        seconds_total: seconds.toFixed(2),
        seconds_per_image: (seconds / Math.max(files.length, 1)).toFixed(2),
        error: '',
      });
      console.info(`${it.id} ✔ ${files.length} ảnh, ${seconds.toFixed(1)} giây`);
    } catch (err) {
      rows.push({ id: it.id, label, clip_text: it.clip_text, error: `${err.code || ''} ${err.message}`.trim() });
      console.info(`${it.id} ✘ ${err.message}`);
    }
    await sleep(delay);
  }
  writeCsv(`poster_${label}.csv`, rows);
  await db.pool.end();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
