// Cửa DUY NHẤT gọi ai-service (Python FastAPI, thư mục ai-service/) — các mô hình nhóm tự dựng:
//   AI01 tìm kiếm ngữ nghĩa, embedding + rerank cho AI03, AI04 sinh poster, AI05 phân loại cảm xúc.
// Hợp đồng HTTP: docs/API_CONTRACT.md mục "ai-service". Mọi hàm nhận { feature, userId } để ghi ai_logs.
// ai-service tắt/lỗi → AppError('AI_UNAVAILABLE', …, 503); nơi gọi tự quyết định phương án dự phòng
// (AI01 → tìm từ khoá trong Node, AI05 → gán theo số sao).
const { crc32 } = require('node:zlib');
const env = require('../config/env');
const { log } = require('../ai/gemini');
const AppError = require('../utils/AppError');

async function call(
  path,
  body,
  { feature, userId, kind, timeoutMs = env.aiService.timeoutMs, summary, validateResult } = {},
) {
  if (!env.aiService.url) throw new AppError('AI_UNAVAILABLE', 'Chưa cấu hình AI_SERVICE_URL', 503);
  const startedAt = Date.now();
  const model = `ai-service${path}`;
  try {
    const res = await fetch(`${env.aiService.url}${path}`, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        ...(env.aiService.token ? { 'X-AI-Token': env.aiService.token } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`ai-service ${path} trả ${res.status}: ${text.slice(0, 200)}`);
    }
    const data = await res.json();
    validateResult?.(data);
    await log({ feature, userId, model, kind, input: summary?.input, output: summary?.output?.(data), startedAt });
    return data;
  } catch (err) {
    await log({ feature, userId, model, kind, input: summary?.input, startedAt, status: 'error', error: err.message });
    throw new AppError('AI_UNAVAILABLE', 'Dịch vụ AI đang bận hoặc chưa bật, vui lòng thử lại sau', 503);
  }
}

/** Đã khai báo địa chỉ ai-service chưa (chưa thì nơi có phương án dự phòng dùng luôn phương án đó). */
const isConfigured = () => Boolean(env.aiService.url);

/** Kiểm tra ai-service còn sống (dùng cho trang admin/khởi động). */
async function health() {
  if (!env.aiService.url) return { ok: false };
  try {
    const res = await fetch(`${env.aiService.url}/health`, { redirect: 'error', signal: AbortSignal.timeout(3000) });
    return res.ok ? await res.json() : { ok: false };
  } catch {
    return { ok: false };
  }
}

/** Chỉ dùng cho ai:check. Danh sách rỗng không chạy mô hình kể cả khi dịch vụ quên bật xác thực. */
async function checkTokenRequired() {
  const res = await fetch(`${env.aiService.url}/rerank`, {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: 'SEMS', passages: [] }),
    signal: AbortSignal.timeout(env.aiService.timeoutMs),
  });
  await res.body?.cancel();
  if (res.status !== 401) {
    throw new Error(
      `Thiếu token phải bị từ chối (401), nhận HTTP ${res.status}. Kiểm tra AI_SERVICE_TOKEN phía FastAPI.`,
    );
  }
}

// Dùng chung cho phản hồi /embed và vector đã lưu. FastAPI làm tròn từng phần tử đến 6 chữ số.
function isUnitVector(vector, dimensions) {
  if (!Array.isArray(vector) || !vector.length || vector.length !== dimensions) return false;
  let sum = 0;
  for (const value of vector) {
    if (!Number.isFinite(value)) return false;
    sum += value * value;
  }
  return Math.abs(Math.sqrt(sum) - 1) <= 0.001;
}

/** kind = 'query' cho câu hỏi, 'passage' cho tài liệu. expectedDimensions lấy từ lô trước nếu có. */
async function embed(texts, { kind = 'passage', feature, userId, expectedDimensions } = {}) {
  const data = await call(
    '/embed',
    { texts, kind },
    {
      feature,
      userId,
      kind: 'embed',
      validateResult(data) {
        const vectors = data?.vectors;
        if (!Array.isArray(vectors) || vectors.length !== texts.length) {
          throw new Error(`/embed cần đúng ${texts.length} vector`);
        }
        const dimensions = expectedDimensions ?? vectors[0]?.length;
        if (!vectors.every((v) => isUnitVector(v, dimensions))) {
          throw new Error('/embed trả vector sai số chiều hoặc chưa chuẩn hóa L2');
        }
      },
      summary: { input: `${texts.length} đoạn (${kind})`, output: (d) => `${d.vectors.length} vector` },
    },
  );
  return data.vectors;
}

/** AI03: điểm liên quan của từng đoạn với câu hỏi (cross-encoder). Trả mảng số cùng thứ tự passages. */
async function rerank(query, passages, { feature = 'AI03', userId } = {}) {
  const data = await call(
    '/rerank',
    { query, passages },
    {
      feature,
      userId,
      kind: 'rerank',
      validateResult(data) {
        const scores = data?.scores;
        if (
          !Array.isArray(scores) ||
          scores.length !== passages.length ||
          !scores.every((score) => Number.isFinite(score) && score >= 0 && score <= 1)
        ) {
          throw new Error('/rerank cần đúng một điểm từ 0 đến 1 cho mỗi đoạn');
        }
      },
      summary: { input: `${query} | ${passages.length} đoạn`, output: () => 'ok' },
    },
  );
  return data.scores;
}

/**
 * AI01: nạp lại toàn bộ kho tìm kiếm. documents: [{ id: 'event:12', type: 'event'|'video'|'speaker', title, text, meta }].
 * Gọi khi khởi động server và sau mỗi lần công bố/sửa sự kiện, video, diễn giả.
 */
async function indexSearch(documents) {
  return call(
    '/search/index',
    { documents },
    {
      feature: 'AI01',
      kind: 'embed',
      timeoutMs: 120000,
      validateResult(data) {
        if (data?.indexed !== documents.length) {
          throw new Error(`/search/index chưa xác nhận đủ ${documents.length} tài liệu`);
        }
      },
      summary: { input: `${documents.length} tài liệu`, output: (d) => `${d.indexed} đã lập chỉ mục` },
    },
  );
}

/**
 * AI01: tìm kiếm. mode: 'bm25' | 'dense' | 'hybrid' | 'hybrid_rerank' (mặc định).
 * Trả [{ id, type, score }] đã xếp hạng; Node tự lấy chi tiết từ MySQL và kiểm tra trạng thái/quyền.
 */
async function search({ query, types, topK = 10, mode = 'hybrid_rerank' }, { userId } = {}) {
  const data = await call(
    '/search',
    { query, types, top_k: topK, mode },
    {
      feature: 'AI01',
      userId,
      kind: 'search',
      validateResult(data) {
        if (data?.mode !== mode || !Array.isArray(data.results) || data.results.length > topK) {
          throw new Error('/search trả sai chế độ hoặc danh sách kết quả không hợp lệ');
        }
        const seen = new Set();
        for (const hit of data.results) {
          const match = typeof hit?.id === 'string' && /^(event|video|speaker):([1-9]\d*)$/.exec(hit.id);
          if (!match || !Number.isSafeInteger(Number(match[2])) || seen.has(hit.id)) {
            throw new Error('/search trả mã tài liệu không hợp lệ hoặc bị lặp');
          }
          if (hit.type !== match[1] || (types && !types.includes(hit.type))) {
            throw new Error('/search trả sai loại tài liệu');
          }
          if (!Number.isFinite(hit.score) || hit.score < 0) {
            throw new Error('/search trả điểm xếp hạng không hợp lệ');
          }
          seen.add(hit.id);
        }
      },
      summary: { input: `${mode}: ${query}`, output: (d) => d.results.map((r) => r.id).join(',') },
    },
  );
  return data.results;
}

const PNG_PREFIX = 'data:image/png;base64,';
// Chữ ký PNG và khối IHDR dài 13 byte. Hai số tiếp theo là chiều rộng và chiều cao.
const PNG_HEADER = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
// /posters/choose nhận tối đa 6 MiB JSON, chừa chỗ cho event_id và tên trường.
const POSTER_URL_LIMIT = 6 * 1024 * 1024 - 64;

function validPoster(url, width, height) {
  if (typeof url !== 'string' || url.length > POSTER_URL_LIMIT || !url.startsWith(PNG_PREFIX)) return false;
  const encoded = url.slice(PNG_PREFIX.length);
  const png = Buffer.from(encoded, 'base64');
  // Buffer.from bỏ qua một số ký tự sai. Chỉ nhận base64 chuẩn do ai-service tạo.
  if (png.length < 33 || png.toString('base64') !== encoded) return false;
  if (!png.subarray(0, 16).equals(PNG_HEADER) || png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== height) {
    return false;
  }

  // Kiểm tra từng khối và dấu kết thúc để phát hiện ảnh hỏng, không giải nén điểm ảnh trên Node.
  let hasData = false;
  let offset = 8;
  while (offset + 12 <= png.length) {
    const size = png.readUInt32BE(offset);
    const end = offset + 8 + size;
    if (end + 4 > png.length || crc32(png.subarray(offset + 4, end)) !== png.readUInt32BE(end)) return false;
    const type = png.toString('latin1', offset + 4, offset + 8);
    if (type === 'IDAT' && size > 0) hasData = true;
    if (type === 'IEND') return hasData && size === 0 && end + 4 === png.length;
    offset = end + 4;
  }
  return false;
}

/** AI04: sinh n ảnh poster từ prompt tiếng Anh. Trả [{ data_url }] (PNG base64). Cần GPU phía ai-service. */
async function generatePoster({ prompt, negativePrompt, n = 4, width = 1024, height = 576, seed }, { userId } = {}) {
  const data = await call(
    '/generate/poster',
    { prompt, negative_prompt: negativePrompt, n, width, height, seed },
    {
      feature: 'AI04',
      userId,
      kind: 'image',
      timeoutMs: env.aiService.imageTimeoutMs,
      validateResult(result) {
        if (!Array.isArray(result?.images) || result.images.length !== n) {
          throw new Error(`AI04 cần đúng ${n} ảnh`);
        }
        if (!result.images.every((image) => validPoster(image?.data_url, width, height))) {
          throw new Error(`AI04 trả ảnh PNG không hợp lệ hoặc sai kích thước ${width}×${height}`);
        }
      },
      summary: { input: prompt, output: (d) => `${d.images.length} ảnh, ${d.model}` },
    },
  );
  return data;
}

/** AI05: nhãn cảm xúc cho mảng nhận xét. Trả { model, results: [{ label, score }] }. */
async function sentiment(texts, { userId } = {}) {
  return call(
    '/sentiment',
    { texts },
    {
      feature: 'AI05',
      userId,
      kind: 'classify',
      validateResult(data) {
        const model = typeof data?.model === 'string' ? data.model.trim() : '';
        if (!model || model.toLowerCase() === 'rating') {
          throw new Error('/sentiment thiếu tên mô hình hợp lệ');
        }
        // Kết quả ghép theo vị trí. Thiếu một phần tử có thể làm lệch nhãn của cả lô.
        if (!Array.isArray(data.results) || data.results.length !== texts.length) {
          throw new Error(`/sentiment cần đúng ${texts.length} kết quả`);
        }
        for (const result of data.results) {
          if (!['positive', 'neutral', 'negative'].includes(result?.label)) {
            throw new Error('/sentiment trả nhãn cảm xúc không hợp lệ');
          }
          if (!Number.isFinite(result.score) || result.score < 0 || result.score > 1) {
            throw new Error('/sentiment cần điểm từ 0 đến 1 cho mỗi nhận xét');
          }
        }
      },
      summary: { input: `${texts.length} nhận xét`, output: (d) => d.results.map((r) => r.label).join(',') },
    },
  );
}

module.exports = {
  isConfigured,
  health,
  checkTokenRequired,
  isUnitVector,
  embed,
  rerank,
  indexSearch,
  search,
  generatePoster,
  sentiment,
};
