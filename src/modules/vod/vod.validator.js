// Luật validate cho module vod (P3.06–P3.09).
const { query } = require('express-validator');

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

module.exports = { listRules };
