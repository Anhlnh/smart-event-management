// Luật validate cho module events. Mỗi route có một mảng luật, gắn trước middleware validate.
const { query } = require('express-validator');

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
  query('page').optional().isInt({ min: 1 }).withMessage('Trang không hợp lệ'),
];

module.exports = { listRules };
