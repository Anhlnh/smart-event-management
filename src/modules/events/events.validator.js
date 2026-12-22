// Luật validate cho module events. Mỗi route có một mảng luật, gắn trước middleware validate.
const { query, param } = require('express-validator');

const listRules = [
  query('category').optional({ values: 'falsy' }).isSlug().withMessage('Danh mục không hợp lệ'),
  query('from').optional({ values: 'falsy' }).isDate({ format: 'YYYY-MM-DD' }).withMessage('Ngày bắt đầu không hợp lệ'),
  query('to')
    .optional({ values: 'falsy' })
    .isDate({ format: 'YYYY-MM-DD' })
    .withMessage('Ngày kết thúc không hợp lệ')
    .bail()
    // Chuỗi YYYY-MM-DD so sánh được trực tiếp; chỉ so khi "from" đúng định dạng.
    .custom((to, { req }) => !/^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') || to >= req.query.from)
    .withMessage('"Đến ngày" phải bằng hoặc sau "Từ ngày"'),
  query('mode')
    .optional({ values: 'falsy' })
    .isIn(['offline', 'online', 'hybrid'])
    .withMessage('Hình thức không hợp lệ'),
  query('price').optional({ values: 'falsy' }).isIn(['free', 'paid']).withMessage('Bộ lọc giá không hợp lệ'),
  query('sort').optional({ values: 'falsy' }).isIn(['upcoming', 'newest']).withMessage('Cách sắp xếp không hợp lệ'),
  query('time').optional({ values: 'falsy' }).isIn(['past']).withMessage('Bộ lọc thời gian không hợp lệ'),
  query('page').optional().isInt({ min: 1 }).withMessage('Trang không hợp lệ'),
  query('view').optional({ values: 'falsy' }).isIn(['calendar', 'list']).withMessage('Kiểu xem không hợp lệ'),
  query('week').optional({ values: 'falsy' }).isDate({ format: 'YYYY-MM-DD' }).withMessage('Tuần không hợp lệ'),
];

// GET /api/search (AI01, P1.05). Dùng chung luật ngày/danh mục/giá với listRules.
const searchRules = [
  query('q')
    .trim()
    .notEmpty()
    .withMessage('Nhập nội dung cần tìm')
    .bail()
    .isLength({ max: 300 })
    .withMessage('Nội dung tìm kiếm tối đa 300 ký tự'),
  query('type').optional({ values: 'falsy' }).isIn(['event', 'video']).withMessage('Loại kết quả không hợp lệ'),
  ...listRules.filter((rule) => ['category', 'from', 'to', 'price'].includes(rule.builder.fields[0])),
];

// GET /search (trang C03, P3.03): ô tìm được để trống (hiện gợi ý), còn lại dùng chung luật với /api/search.
const searchPageRules = [
  query('q').optional().trim().isLength({ max: 300 }).withMessage('Nội dung tìm kiếm tối đa 300 ký tự'),
  ...searchRules.slice(1),
];

// GET /events/:slug (C04, P3.04). Slug sai định dạng → trang 404.
const slugRules = [param('slug').isSlug().withMessage('Đường dẫn sự kiện không hợp lệ')];

// GET /speakers/:id, GET /organizers/:slug (C05, C06, P3.05). Sai định dạng → trang 404.
const speakerIdRules = [param('id').isInt({ min: 1 }).withMessage('Mã diễn giả không hợp lệ').toInt()];

// POST/DELETE /api/favorites/:eventId (F11, P3.08).
const favoriteRules = [param('eventId').isInt({ min: 1 }).withMessage('Mã sự kiện không hợp lệ').toInt()];

// GET /me/favorites (C15, P3.08).
const pageRules = [query('page').optional().isInt({ min: 1 }).withMessage('Trang không hợp lệ')];

module.exports = { listRules, searchRules, searchPageRules, slugRules, speakerIdRules, favoriteRules, pageRules };
