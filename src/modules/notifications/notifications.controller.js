// Controller thông báo (P4.11): trang C16 và API cho chuông header.
const notificationsService = require('./notifications.service');
const { getPaging } = require('../../utils/pagination');

/** GET /me/notifications — C16 */
async function listPage(req, res) {
  const onlyUnread = req.query.unread === '1';
  const { items, meta } = await notificationsService.list(req.session.user.id, getPaging(req.query, 20), {
    onlyUnread,
  });
  res.render('pages/notifications/list', {
    title: 'Thông báo',
    items,
    meta,
    filter: onlyUnread ? 'unread' : 'all',
  });
}

/** GET /api/notifications?page=&limit=&unread=1 → [Notification], meta { page, limit, total, total_pages, unread } */
async function listApi(req, res) {
  const { items, meta } = await notificationsService.list(req.session.user.id, getPaging(req.query, 12), {
    onlyUnread: req.query.unread === '1',
  });
  res.ok(items, meta);
}

/** POST /api/notifications/read { ids? } → { unread } */
async function readApi(req, res) {
  res.ok(await notificationsService.markRead(req.session.user.id, req.body.ids));
}

module.exports = { listPage, listApi, readApi };
