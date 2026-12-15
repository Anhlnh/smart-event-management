// Luật validate cho khu ban tổ chức.
const { body, param, query } = require('express-validator');

const EVENT_STATUSES = ['draft', 'pending', 'published', 'rejected', 'ended', 'cancelled'];

const videoSignatureRules = [body('event_id').isInt({ min: 1 }).withMessage('Sự kiện không hợp lệ').toInt()];

const idParam = [param('id').isInt({ min: 1 }).withMessage('Mã không hợp lệ').toInt()];

const listEventsRules = [
  query('status').optional({ values: 'falsy' }).isIn(EVENT_STATUSES).withMessage('Trạng thái không hợp lệ'),
  query('q').optional({ values: 'falsy' }).trim().isLength({ max: 100 }).withMessage('Từ khoá tối đa 100 ký tự'),
];

module.exports = { videoSignatureRules, idParam, listEventsRules };
