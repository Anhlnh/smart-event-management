// AI04 — sinh poster/banner (P1.10). Không dùng req/res.
// generatePosters: dựng prompt (Gemini lite, lỗi thì dùng mẫu) → ai-service /generate/poster → 4 ảnh data URL.
// choosePoster: chỉ nhận ảnh do chính lần sinh này tạo ra (so mã băm), tải lên Cloudinary, gán events.cover_url.
const crypto = require('node:crypto');
const db = require('../config/db');
const AppError = require('../utils/AppError');
const aiService = require('../services/aiService');
const upload = require('../services/upload');
const gemini = require('./gemini');
const { NEGATIVE, templatePrompt, sceneRequest, composePrompt } = require('./prompts/poster');

const COUNT = 4;
const hashOf = (dataUrl) => crypto.createHash('sha256').update(String(dataUrl)).digest('hex');

async function ownEvent(organizerId, eventId) {
  const ev = await db.one(
    `SELECT e.id, e.title, e.summary, e.start_at, c.name AS category
       FROM events e JOIN categories c ON c.id = e.category_id
      WHERE e.id = ? AND e.organizer_id = ?`,
    [eventId, organizerId],
  );
  if (!ev) throw AppError.notFound('Không tìm thấy sự kiện');
  return ev;
}

/** Trả { prompt, source: 'gemini'|'template' }. */
async function buildPrompt(info, userId) {
  try {
    const { scene } = await gemini.generateJson({ feature: 'AI04', userId, tier: 'lite', ...sceneRequest(info) });
    if (scene && scene.trim()) return { prompt: composePrompt(scene, info), source: 'gemini' };
  } catch (err) {
    if (err.code !== 'AI_UNAVAILABLE') throw err;
  }
  return { prompt: templatePrompt(info), source: 'template' };
}

/**
 * input: { event_id?, title, description, style?, color? }. Có event_id thì phải là sự kiện của BTC này.
 * Trả { prompt, prompt_source, model, images: [{ index, data_url }], hashes } — hashes để controller giữ trong session.
 */
async function generatePosters(organizerId, userId, input) {
  let category = null;
  if (input.event_id) category = (await ownEvent(organizerId, input.event_id)).category;
  const info = {
    title: input.title,
    description: input.description,
    style: input.style,
    color: input.color,
    category,
  };
  const { prompt, source } = await buildPrompt(info, userId);
  const out = await aiService.generatePoster({ prompt, negativePrompt: NEGATIVE, n: COUNT }, { userId });
  const images = (out.images || [])
    .filter((img) => typeof img.data_url === 'string' && img.data_url.startsWith('data:image/'))
    .slice(0, COUNT)
    .map((img, index) => ({ index, data_url: img.data_url }));
  if (!images.length) throw new AppError('AI_UNAVAILABLE', 'Mô hình chưa tạo được ảnh, thử lại sau', 503);
  return { prompt, prompt_source: source, model: out.model, images, hashes: images.map((i) => hashOf(i.data_url)) };
}

/** allowedHashes: mã băm các ảnh đã sinh cho người này (session). Trả { cover_url }. */
async function choosePoster(organizerId, eventId, dataUrl, allowedHashes = []) {
  await ownEvent(organizerId, eventId);
  if (!allowedHashes.includes(hashOf(dataUrl))) {
    throw new AppError('VALIDATION_ERROR', 'Chỉ chọn được ảnh vừa được sinh, hãy tạo lại ảnh', 400, [
      { field: 'data_url', message: 'Ảnh không thuộc lần sinh gần nhất' },
    ]);
  }
  const { url } = await upload.uploadDataUrl(dataUrl, { folder: 'covers' });
  await db.query('UPDATE events SET cover_url = ? WHERE id = ? AND organizer_id = ?', [url, eventId, organizerId]);
  return { cover_url: url };
}

module.exports = { generatePosters, choosePoster, hashOf };
