// Controller MỎNG của module vod: đọc req → gọi service → render / res.ok().
const vodService = require('./vod.service');
const eventsService = require('../events/events.service');
const AppError = require('../../utils/AppError');
const { getPaging } = require('../../utils/pagination');

function pickFilters(q) {
  const { event, category, access, sort } = q;
  return { event, category, access, sort };
}

/** GET /videos — thư viện video C12 (F16). */
async function listPage(req, res) {
  const filters = pickFilters(req.query);
  const paging = getPaging(req.query, 12);
  const user = req.session.user || null;
  const [{ items, meta }, categories, events] = await Promise.all([
    req.validationErrors ? { items: [], meta: null } : vodService.listVideos(filters, paging, user),
    eventsService.listCategories(),
    vodService.listEventsWithVideos(),
  ]);
  res.render('pages/vod/list', {
    title: 'Video xem lại',
    videos: items,
    meta,
    categories,
    events,
    filters,
    errors: req.validationErrors || {},
  });
}

/** GET /videos/:id — trình xem video C13 (P3.07). Link phát lấy qua API stream sau khi kiểm tra quyền. */
async function watchPage(req, res) {
  if (req.validationErrors) throw AppError.notFound('Không tìm thấy video');
  const data = await vodService.getWatchPage(req.params.id, req.session.user || null);
  res.render('pages/vod/watch', { title: data.video.title, ...data });
}

/** GET /api/videos/:id/stream → { hls_url, chapters, resume_seconds } */
async function streamApi(req, res) {
  res.ok(await vodService.getStream(req.params.id, req.session.user || null));
}

/** PUT /api/videos/:id/progress { position_seconds } → { saved: true } */
async function progressApi(req, res) {
  res.ok(await vodService.saveProgress(req.params.id, req.session.user, req.body.position_seconds));
}

/** GET /me/history — lịch sử xem C14 (P3.08). */
async function historyPage(req, res) {
  const { items, meta } = await vodService.listHistory(req.session.user, getPaging(req.query, 12));
  res.render('pages/vod/history', { title: 'Lịch sử xem', videos: items, meta });
}

/** GET /api/videos/:id/comments → [Comment] + meta */
async function listCommentsApi(req, res) {
  const { items, meta } = await vodService.listComments(req.params.id, req.session.user || null, getPaging(req.query, 20));
  res.ok(items, meta);
}

/** POST /api/videos/:id/comments { content, at_seconds? } → Comment */
async function addCommentApi(req, res) {
  const { content, at_seconds } = req.body;
  res.ok(await vodService.addComment(req.params.id, req.session.user, { content, at_seconds }));
}

/** POST /api/comments/:id/report { reason? } → { reported: true } */
async function reportCommentApi(req, res) {
  res.ok(await vodService.reportComment(req.params.id, req.session.user, req.body.reason));
}

module.exports = {
  listPage,
  watchPage,
  streamApi,
  progressApi,
  historyPage,
  listCommentsApi,
  addCommentApi,
  reportCommentApi,
};
