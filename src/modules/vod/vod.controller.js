// Controller MỎNG của module vod: đọc req → gọi service → render / res.ok().
const vodService = require('./vod.service');
const eventsService = require('../events/events.service');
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

module.exports = { listPage };
