// Cửa DUY NHẤT gọi Gemini. Không tạo GoogleGenAI ở chỗ khác, không hard-code tên model.
// Embedding, rerank, sinh ảnh, phân loại cảm xúc KHÔNG ở đây: gọi ai-service qua src/services/aiService.js.
// Mọi hàm nhận { feature: 'AI01'…, userId } để ghi ai_logs.
const { GoogleGenAI } = require('@google/genai');
const env = require('../config/env');
const db = require('../config/db');
const AppError = require('../utils/AppError');

let client = null;
function getClient() {
  if (!env.gemini.apiKey) throw new AppError('AI_UNAVAILABLE', 'Chưa cấu hình GEMINI_API_KEY', 503);
  if (!client) {
    client = new GoogleGenAI({
      apiKey: env.gemini.apiKey,
      httpOptions: {
        timeout: env.gemini.timeoutMs,
        ...(env.gemini.baseUrl ? { baseUrl: env.gemini.baseUrl } : {}),
      },
    });
  }
  return client;
}

const MODELS = {
  main: () => env.gemini.modelMain, // agent (AI02), câu trả lời của trợ lý tài liệu (AI03)
  lite: () => env.gemini.modelLite, // việc nhẹ: viết lại câu hỏi, dựng prompt poster (AI04)
};

function modelName(tier) {
  const name = MODELS[tier]();
  if (!name) throw new AppError('AI_UNAVAILABLE', `Chưa cấu hình model Gemini cho mức "${tier}"`, 503);
  return name;
}

/** Model dự phòng cho mức main (mặc định = model lite). Mức lite không có dự phòng. */
function fallbackFor(tier, model) {
  if (tier !== 'main') return null;
  const fb = env.gemini.modelFallback === 'off' ? '' : env.gemini.modelFallback || env.gemini.modelLite;
  return fb && fb !== model ? fb : null;
}

/**
 * Lỗi nên thử model khác: quá tải (503 "high demand"), lỗi máy chủ 5xx, hết thời gian chờ, và 429 hết hạn mức
 * (hạn mức tính riêng từng model nên model dự phòng vẫn còn). Các lỗi 4xx khác (sai yêu cầu, sai khoá) không thử lại.
 */
function isOverload(err) {
  const status = Number(err?.status || err?.code || 0);
  if (status === 429) return true;
  if (status >= 400 && status < 500) return false;
  return status >= 500 || /overload|high demand|unavailable|deadline|timed? ?out|aborted/i.test(err?.message || '');
}

// Model chính vừa quá tải thì các lượt sau dùng thẳng model dự phòng trong 5 phút, không bắt người dùng chờ hết giờ lần nữa.
const COOLDOWN_MS = 5 * 60 * 1000;
const coolingUntil = new Map();

/**
 * Gọi model chính; quá tải thì ghi log lỗi rồi thử lại MỘT lần với model dự phòng.
 * call(model) trả response; onOk(model, response) ghi log và trả kết quả cuối.
 */
async function withFallback({ tier, kind, feature, userId, contents }, call, onOk) {
  const main = modelName(tier);
  const spare = fallbackFor(tier, main);
  const cooling = Boolean(spare) && Date.now() < (coolingUntil.get(main) || 0);
  const model = cooling ? spare : main;
  const startedAt = Date.now();
  try {
    return await onOk(model, await call(model), startedAt);
  } catch (err) {
    await log({ feature, userId, model, kind, input: contents, startedAt, status: 'error', error: err.message });
    const fb = cooling ? null : spare;
    if (!fb || !isOverload(err)) throw toAppError(err);
    coolingUntil.set(model, Date.now() + COOLDOWN_MS);
    const retryAt = Date.now();
    try {
      return await onOk(fb, await call(fb), retryAt);
    } catch (err2) {
      await log({
        feature,
        userId,
        model: fb,
        kind,
        input: contents,
        startedAt: retryAt,
        status: 'error',
        error: err2.message,
      });
      throw toAppError(err2);
    }
  }
}

const clip = (v, n) => {
  if (v === undefined || v === null) return null;
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};

async function log({ feature, userId, model, kind, input, output, startedAt, status = 'ok', error }) {
  try {
    await db.query(
      `INSERT INTO ai_logs (feature, user_id, model, kind, input_summary, output_summary, latency_ms, status, error_message)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        feature,
        userId || null,
        model,
        kind,
        clip(input, 1000),
        clip(output, 2000),
        Date.now() - startedAt,
        status,
        clip(error, 500),
      ],
    );
  } catch (e) {
    console.error('[ai_logs] không ghi được log:', e.message);
  }
}

function toAppError(err) {
  if (err instanceof AppError) return err;
  const quota = err?.status === 429 || /quota|exhausted|rate/i.test(err?.message || '');
  return new AppError(
    'AI_UNAVAILABLE',
    quota ? 'Trợ lý AI đang quá tải, vui lòng thử lại sau ít phút' : 'Trợ lý AI tạm thời không phản hồi',
    503,
  );
}

/**
 * Gọi generateContent và trả nguyên response (để đọc .text hoặc .functionCalls).
 * opts: { feature, userId, tier: 'main'|'lite', contents, systemInstruction?, tools?, config? }
 */
async function generate({ feature, userId, tier = 'main', contents, systemInstruction, tools, config = {} }) {
  return withFallback(
    { tier, kind: 'generate', feature, userId, contents },
    (model) =>
      getClient().models.generateContent({
        model,
        contents,
        config: { ...config, ...(systemInstruction ? { systemInstruction } : {}), ...(tools ? { tools } : {}) },
      }),
    async (model, response, startedAt) => {
      const kind = response.functionCalls?.length ? 'tool_call' : 'generate';
      await log({
        feature,
        userId,
        model,
        kind,
        input: contents,
        output: response.functionCalls || response.text,
        startedAt,
      });
      return response;
    },
  );
}

/** Gọi Gemini với structured output, trả object đã parse. schema: JSON Schema (src/ai/schemas). */
async function generateJson({ feature, userId, tier = 'lite', contents, systemInstruction, schema }) {
  return withFallback(
    { tier, kind: 'json', feature, userId, contents },
    (model) =>
      getClient().models.generateContent({
        model,
        contents,
        config: {
          responseMimeType: 'application/json',
          responseJsonSchema: schema,
          ...(systemInstruction ? { systemInstruction } : {}),
        },
      }),
    async (model, response, startedAt) => {
      const data = JSON.parse(response.text);
      await log({ feature, userId, model, kind: 'json', input: contents, output: data, startedAt });
      return data;
    },
  );
}

/** Độ tương đồng cosine giữa hai vector cùng độ dài. */
function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}

/** Bọc nội dung do người khác viết trước khi đưa vào prompt (chống prompt injection). */
function asData(label, text) {
  // Tên tài liệu cũng do người dùng đặt, không cho tên hoặc nội dung đóng khối dữ liệu.
  const escape = (value) =>
    String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;');
  const source = escape(label)
    .replaceAll('"', '&quot;')
    .replace(/[\r\n]+/g, ' ');
  return `<data source="${source}">\n${escape(text)}\n</data>`;
}

module.exports = { generate, generateJson, cosine, asData, log };
