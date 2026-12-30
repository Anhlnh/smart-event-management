#!/usr/bin/env node
// Kiểm tra nhanh cấu hình AI trên máy thật: npm run ai:check
// 1) Gemini: GEMINI_API_KEY + GEMINI_MODEL_MAIN/LITE gọi được, structured output chạy.
// 2) ai-service: AI_SERVICE_URL trả /health, embed và rerank chạy.
// P1.03: --service-only chỉ chạy bước 2 với AI_SERVICE_TOKEN. Thêm --real-models để loại backend giả.
// Các lần gọi mô hình vẫn ghi ai_logs như lúc chạy web.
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

async function checkGemini() {
  console.info(`Gemini: main=${env.gemini.modelMain || '(trống)'} lite=${env.gemini.modelLite || '(trống)'}`);
  const main = await step('Gemini main trả lời', async () => {
    const r = await gemini.generate({
      feature: 'AI02',
      tier: 'main',
      contents: [{ role: 'user', parts: [{ text: 'Trả lời đúng một từ: "ok".' }] }],
    });
    return JSON.stringify(r.text);
  });
  const lite = await step('Gemini lite trả JSON', async () => {
    const r = await gemini.generateJson({
      feature: 'AI04',
      tier: 'lite',
      contents: [{ role: 'user', parts: [{ text: 'Cho biết thủ đô của Việt Nam.' }] }],
      schema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
    });
    return JSON.stringify(r);
  });
  return main && lite;
}

async function checkService({ requireToken, realModels }) {
  // /health công khai, chỉ các yêu cầu POST mới gửi X-AI-Token.
  const healthy = await step('ai-service /health', async () => {
    if (!aiService.isConfigured()) throw new Error('Chưa đặt AI_SERVICE_URL trong .env');
    const h = await aiService.health();
    if (h?.ok !== true) throw new Error('Kiểm tra AI_SERVICE_URL và tiến trình FastAPI');
    // FastAPI vẫn có thể trả vector chuẩn hoá và điểm hợp lệ khi dùng hash hoặc tắt reranker.
    if (realModels) {
      const named = (name) => typeof name === 'string' && name.trim().length > 0;
      if (!named(h.embed_model) || /^hash\b/i.test(h.embed_model.trim()) || !named(h.rerank_model)) {
        throw new Error('Cần EMBED_BACKEND=sentence_transformers, RERANK_ENABLED=true và đủ tên hai mô hình.');
      }
    }
    return `embed=${h.embed_model} rerank=${h.rerank_model} image=${h.image_backend} sentiment=${h.sentiment_model}`;
  });
  if (!healthy) return false;
  if (requireToken && !env.aiService.token.trim()) {
    console.error('✘ Cần đặt AI_SERVICE_TOKEN giống nhau cho Node và ai-service.');
    return false;
  }

  if (requireToken && !(await step('ai-service từ chối yêu cầu thiếu token (401)', aiService.checkTokenRequired)))
    return false;

  const embedded = await step('ai-service /embed', async () => {
    const [vector] = await aiService.embed(['workshop học máy cho người mới'], { kind: 'query', feature: 'AI03' });
    return `vector ${vector.length} chiều`;
  });
  if (!embedded) {
    console.error('Kiểm tra AI_SERVICE_TOKEN ở hai đầu, thời gian chờ và ai_logs.error_message của lượt embed.');
    return false;
  }

  const ranked = await step('ai-service /rerank', async () => {
    const passages = ['Workshop nhập môn học máy', 'Giải bóng đá khoa'];
    const scores = await aiService.rerank('học máy', passages, { feature: 'AI03' });
    return scores.map((x) => x.toFixed(2)).join(' / ');
  });
  if (!ranked) console.error('Xem ai_logs.error_message của lượt rerank. Mỗi đoạn cần đúng một điểm từ 0 đến 1.');
  return ranked;
}

async function run(args) {
  const serviceOnly = args.includes('--service-only');
  const realModels = args.includes('--real-models');
  if (args.length && (!serviceOnly || args.length !== (realModels ? 2 : 1))) {
    console.error('Cách dùng: npm run ai:check [-- --service-only [--real-models]]');
    return false;
  }
  const geminiOk = serviceOnly || (await checkGemini());
  const serviceOk = await checkService({ requireToken: serviceOnly, realModels });
  return geminiOk && serviceOk;
}

if (require.main === module) {
  run(process.argv.slice(2))
    .then((ok) => {
      process.exitCode = ok ? 0 : 1;
    })
    .finally(() => db.pool.end());
}

module.exports = { run };
