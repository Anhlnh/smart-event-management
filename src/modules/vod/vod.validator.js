// Luật validate cho module vod (P3.06–P3.09).
const { query, param, body } = require('express-validator');
const { text, integer } = require('../../utils/inputRules');

// GET /videos (C12, P3.06): lọc theo sự kiện, danh mục, quyền xem; sắp xếp; phân trang.
const listRules = [
  query('event').optional({ values: 'falsy' }).isSlug().withMessage('Sự kiện không hợp lệ'),
  query('category').optional({ values: 'falsy' }).isSlug().withMessage('Danh mục không hợp lệ'),
  query('access')
    .optional({ values: 'falsy' })
    .isIn(['public', 'attendees', 'paid'])
    .withMessage('Bộ lọc quyền xem không hợp lệ'),
  query('sort').optional({ values: 'falsy' }).isIn(['newest', 'oldest']).withMessage('Cách sắp xếp không hợp lệ'),
  query('page').optional().isInt({ min: 1 }).withMessage('Trang không hợp lệ'),
];

// /videos/:id, /api/videos/:id/... (P3.07–P3.09).
const idRules = [param('id').isInt({ min: 1 }).withMessage('Mã video không hợp lệ').toInt()];

// PUT /api/videos/:id/progress { position_seconds } (P3.07).
const progressRules = [
  ...idRules,
  body('position_seconds').isInt({ min: 0, max: 86400 }).withMessage('Vị trí xem không hợp lệ').toInt(),
];

// GET /me/history (C14, P3.08).
const pageRules = [query('page').optional().isInt({ min: 1 }).withMessage('Trang không hợp lệ')];

// Bình luận theo mốc (F18, P3.09).
const commentListRules = [
  ...idRules,
  query('page').optional().isInt({ min: 1 }).withMessage('Trang không hợp lệ'),
  query('limit').optional().isInt({ min: 1, max: 50 }).withMessage('Số dòng mỗi trang tối đa 50'),
];
const commentRules = [
  ...idRules,
  text(body('content'), { min: 1, max: 1000, message: 'Nhập nội dung bình luận, tối đa 1000 ký tự' }),
  integer(body('at_seconds').optional({ values: 'null' }), { max: 86400, message: 'Mốc thời gian không hợp lệ' }),
];
const reportRules = [
  param('id').isInt({ min: 1 }).withMessage('Mã bình luận không hợp lệ').toInt(),
  text(body('reason').optional({ values: 'falsy' }), { max: 300, message: 'Lý do tối đa 300 ký tự' }),
];

module.exports = { listRules, idRules, progressRules, pageRules, commentListRules, commentRules, reportRules };
