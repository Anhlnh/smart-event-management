// Luật kiểm tra input của khu quản trị (P6.08).
const { body, param, query } = require('express-validator');
const { text, integer } = require('../../utils/inputRules');
const { EVENT_STATUSES, REPORT_STATUSES, AI_FEATURES } = require('./admin.service');

const idParam = [param('id').isInt({ min: 1 }).withMessage('Mã không hợp lệ').toInt()];

const reviewRules = [
  ...idParam,
  body('decision').isIn(['approve', 'reject']).withMessage('Quyết định phải là approve hoặc reject'),
  text(body('reason').if(body('decision').equals('reject')), {
    min: 1,
    max: 500,
    message: 'Cần nhập lý do từ chối, tối đa 500 ký tự',
  }),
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

// ---- P6.09 ----
const categoryRules = [
  text(body('name'), { min: 1, max: 80, message: 'Tên danh mục 1–80 ký tự' }),
  text(body('slug').optional({ values: 'falsy' }), { max: 100, message: 'Slug tối đa 100 ký tự' })
    .matches(/^[a-z0-9-]+$/)
    .withMessage('Slug chỉ gồm chữ thường không dấu, số và dấu gạch ngang'),
  body('is_active').optional().isBoolean().withMessage('is_active phải là true/false').toBoolean(),
  integer(body('sort_order').optional({ values: 'falsy' }), { max: 9999, message: 'Thứ tự từ 0 đến 9999' }),
];

const moderateRules = [
  ...idParam,
  body('action').isIn(['hide', 'keep']).withMessage('Hành động phải là hide hoặc keep'),
];

const kbRules = [
  text(body('title'), { min: 1, max: 200, message: 'Tiêu đề 1–200 ký tự' }),
  text(body('content'), { min: 1, max: 20000, message: 'Nội dung 1–20.000 ký tự' }),
  body('is_active').optional().isBoolean().withMessage('is_active phải là true/false').toBoolean(),
];

const listReportsRules = [query('status').optional({ values: 'falsy' }).isIn(REPORT_STATUSES)];
const listKbRules = [query('q').optional().trim().isLength({ max: 100 })];
const listAiLogsRules = [
  query('feature').optional({ values: 'falsy' }).isIn(AI_FEATURES),
  query('status').optional({ values: 'falsy' }).isIn(['ok', 'error', 'blocked']),
];

module.exports = {
  idParam,
  reviewRules,
  listEventsRules,
  listOrganizersRules,
  listUsersRules,
  categoryRules,
  moderateRules,
  kbRules,
  listReportsRules,
  listKbRules,
  listAiLogsRules,
};
