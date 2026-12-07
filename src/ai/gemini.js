// Cửa DUY NHẤT gọi Gemini. Không tạo GoogleGenAI ở chỗ khác, không hard-code tên model.
// Mọi hàm nhận { feature: 'AI01'…, userId } để ghi ai_logs.
const { GoogleGenAI } = require('@google/genai');
const env = require('../config/env');
const db = require('../config/db');
const AppError = require('../utils/AppError');

let client = null;
function getClient() {
  if (!env.gemini.apiKey) throw new AppError('AI_UNAVAILABLE', 'Chưa cấu hình GEMINI_API_KEY', 503);
  if (!client) client = new GoogleGenAI({ apiKey: env.gemini.apiKey });
  return client;
}

const MODELS = {
  main: () => env.gemini.modelMain, // agent, text-to-SQL, trả lời RAG
  lite: () => env.gemini.modelLite, // trích xuất poster, kiểm duyệt, viết lại câu hỏi
  embed: () => env.gemini.modelEmbed,
};

function modelName(tier) {
  const name = MODELS[tier]();
  if (!name) throw new AppError('AI_UNAVAILABLE', `Chưa cấu hình model Gemini cho mức "${tier}"`, 503);
  return name;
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
  const model = modelName(tier);
  const startedAt = Date.now();
  try {
    const response = await getClient().models.generateContent({
      model,
      contents,
      config: { ...config, ...(systemInstruction ? { systemInstruction } : {}), ...(tools ? { tools } : {}) },
    });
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
  } catch (err) {
    await log({
      feature,
      userId,
      model,
      kind: 'generate',
      input: contents,
      startedAt,
      status: 'error',
      error: err.message,
    });
    throw toAppError(err);
  }
}

/** Gọi Gemini với structured output, trả object đã parse. schema: JSON Schema (src/ai/schemas). */
async function generateJson({ feature, userId, tier = 'lite', contents, systemInstruction, schema }) {
  const model = modelName(tier);
  const startedAt = Date.now();
  try {
    const response = await getClient().models.generateContent({
      model,
      contents,
      config: {
        responseMimeType: 'application/json',
        responseJsonSchema: schema,
        ...(systemInstruction ? { systemInstruction } : {}),
      },
    });
    const data = JSON.parse(response.text);
    await log({ feature, userId, model, kind: 'json', input: contents, output: data, startedAt });
    return data;
  } catch (err) {
    await log({
      feature,
      userId,
      model,
      kind: 'json',
      input: contents,
      startedAt,
      status: 'error',
      error: err.message,
    });
    throw toAppError(err);
  }
}

/** Tạo embedding cho một mảng chuỗi, trả mảng vector (number[][]). */
async function embed(texts, { feature, userId } = {}) {
  const model = modelName('embed');
  const startedAt = Date.now();
  try {
    const response = await getClient().models.embedContent({ model, contents: texts });
    const vectors = response.embeddings.map((e) => e.values);
    await log({
      feature,
      userId,
      model,
      kind: 'embed',
      input: `${texts.length} đoạn`,
      output: `${vectors.length} vector`,
      startedAt,
    });
    return vectors;
  } catch (err) {
    await log({
      feature,
      userId,
      model,
      kind: 'embed',
      input: `${texts.length} đoạn`,
      startedAt,
      status: 'error',
      error: err.message,
    });
    throw toAppError(err);
  }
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
  const safe = String(text ?? '').replaceAll('</data>', '<\\/data>');
  return `<data source="${label}">\n${safe}\n</data>`;
}

module.exports = { generate, generateJson, embed, cosine, asData, log };
