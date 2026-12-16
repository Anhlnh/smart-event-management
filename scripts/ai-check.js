#!/usr/bin/env node
// Kiểm tra nhanh cấu hình AI trên máy thật: npm run ai:check
// 1) Gemini: GEMINI_API_KEY + GEMINI_MODEL_MAIN/LITE gọi được, structured output chạy.
// 2) ai-service: AI_SERVICE_URL trả /health, embed và rerank chạy.
// Mỗi lần gọi đều ghi ai_logs như lúc chạy web.
const env = require('../src/config/env');
const db = require('../src/config/db');
const gemini = require('../src/ai/gemini');
const aiService = require('../src/services/aiService');

async function step(name, fn) {
  const t = Date.now();
  try {
    const out = await fn();
    console.info(`✔ ${name} (${Date.now() - t} ms)${out ? `: ${out}` : ''}`);
    return true;
  } catch (err) {
    console.error(`✘ ${name}: ${err.message}`);
    return false;
  }
}

(async () => {
  const results = [];
  console.info(`Gemini: main=${env.gemini.modelMain || '(trống)'} lite=${env.gemini.modelLite || '(trống)'}`);
  results.push(
    await step('Gemini main trả lời', async () => {
      const r = await gemini.generate({
        feature: 'AI02',
        tier: 'main',
        contents: [{ role: 'user', parts: [{ text: 'Trả lời đúng một từ: "ok".' }] }],
      });
      return JSON.stringify(r.text);
    }),
  );
  results.push(
    await step('Gemini lite trả JSON', async () => {
      const r = await gemini.generateJson({
        feature: 'AI04',
        tier: 'lite',
        contents: [{ role: 'user', parts: [{ text: 'Cho biết thủ đô của Việt Nam.' }] }],
        schema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
      });
      return JSON.stringify(r);
    }),
  );
  console.info(`ai-service: ${env.aiService.url || '(chưa đặt AI_SERVICE_URL)'}`);
  results.push(
    await step('ai-service /health', async () => {
      const h = await aiService.health();
      if (!h.ok) throw new Error('không phản hồi hoặc ok=false');
      return `embed=${h.embed_model} rerank=${h.rerank_model} image=${h.image_backend} sentiment=${h.sentiment_model}`;
    }),
  );
  results.push(
    await step('ai-service embed + rerank', async () => {
      const [v] = await aiService.embed(['workshop học máy cho người mới'], { kind: 'query', feature: 'AI03' });
      const s = await aiService.rerank('học máy', ['Workshop nhập môn học máy', 'Giải bóng đá khoa'], {
        feature: 'AI03',
      });
      return `vector ${v.length} chiều, rerank ${s.map((x) => Number(x).toFixed(2)).join(' / ')}`;
    }),
  );
  await db.pool.end().catch(() => {});
  process.exit(results.every(Boolean) ? 0 : 1);
})();
