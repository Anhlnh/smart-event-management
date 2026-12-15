// Luật kiểm tra input của khu quản trị (P6.08).
const { body, param, query } = require('express-validator');
const { EVENT_STATUSES } = require('./admin.service');

const idParam = [param('id').isInt({ min: 1 }).withMessage('Mã không hợp lệ').toInt()];

const reviewRules = [
  ...idParam,
  body('decision').isIn(['approve', 'reject']).withMessage('Quyết định phải là approve hoặc reject'),
  body('reason')
    .if(body('decision').equals('reject'))
    .trim()
    .notEmpty()
    .withMessage('Cần nhập lý do từ chối')
    .bail()
    .isLength({ max: 500 })
    .withMessage('Lý do tối đa 500 ký tự'),
];

const listEventsRules = [
  query('status').optional({ values: 'falsy' }).isIn(EVENT_STATUSES).withMessage('Trạng thái không hợp lệ'),
  query('q').optional().trim().isLength({ max: 100 }),
];

const listOrganizersRules = [
  query('status')
    .optional({ values: 'falsy' })
    .isIn(['pending', 'approved', 'rejected'])
    .withMessage('Trạng thái không hợp lệ'),
];

const listUsersRules = [
  query('q').optional().trim().isLength({ max: 100 }),
  query('role')
    .optional({ values: 'falsy' })
    .isIn(['attendee', 'organizer', 'admin'])
    .withMessage('Vai trò không hợp lệ'),
  query('locked').optional({ values: 'falsy' }).isIn(['yes', 'no']).withMessage('Bộ lọc khoá không hợp lệ'),
];

module.exports = { idParam, reviewRules, listEventsRules, listOrganizersRules, listUsersRules };
