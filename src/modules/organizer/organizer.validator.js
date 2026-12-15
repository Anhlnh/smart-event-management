// Luật validate cho khu ban tổ chức.
const { body, param, query } = require('express-validator');

const EVENT_STATUSES = ['draft', 'pending', 'published', 'rejected', 'ended', 'cancelled'];

const videoSignatureRules = [body('event_id').isInt({ min: 1 }).withMessage('Sự kiện không hợp lệ').toInt()];

const idParam = [param('id').isInt({ min: 1 }).withMessage('Mã không hợp lệ').toInt()];

const listEventsRules = [
  query('status').optional({ values: 'falsy' }).isIn(EVENT_STATUSES).withMessage('Trạng thái không hợp lệ'),
  query('q').optional({ values: 'falsy' }).trim().isLength({ max: 100 }).withMessage('Từ khoá tối đa 100 ký tự'),
];

// f(field) trả về chuỗi kiểm tra gốc; với PUT thì f đã gắn .if(step = …) ở ĐẦU chuỗi để bước khác bỏ qua.
const forStep = (step) => (field) => body(field).if(body('step').equals(step));
const plain = (field) => body(field);

/** Bước 1 (thông tin chung) — dùng cho POST tạo và PUT step=info. */
const infoChains = (f) => [
  f('title').trim().isLength({ min: 5, max: 200 }).withMessage('Tên sự kiện 5–200 ký tự'),
  f('category_id').isInt({ min: 1 }).withMessage('Chọn danh mục').toInt(),
  f('summary').optional({ values: 'falsy' }).trim().isLength({ max: 300 }).withMessage('Tóm tắt tối đa 300 ký tự'),
  f('description').optional({ values: 'falsy' }).trim().isLength({ max: 20000 }).withMessage('Mô tả quá dài'),
  f('mode').isIn(['offline', 'online', 'hybrid']).withMessage('Hình thức không hợp lệ'),
  f('venue_id')
    .if(body('mode').isIn(['offline', 'hybrid']))
    .isInt({ min: 1 })
    .withMessage('Chọn địa điểm cho sự kiện trực tiếp')
    .toInt(),
  f('online_url')
    .if(body('mode').isIn(['online', 'hybrid']))
    .isURL({ protocols: ['http', 'https'], require_protocol: true })
    .withMessage('Link trực tuyến phải là URL http(s)'),
  f('start_at').isISO8601().withMessage('Giờ bắt đầu không hợp lệ'),
  f('end_at')
    .isISO8601()
    .withMessage('Giờ kết thúc không hợp lệ')
    .custom((v, { req }) => {
      if (new Date(v) <= new Date(req.body.start_at)) throw new Error('Giờ kết thúc phải sau giờ bắt đầu');
      return true;
    }),
];

const createEventRules = infoChains(plain);

const S = forStep('sessions');
const sessionsChains = [
  S('sessions').isArray({ max: 50 }).withMessage('Tối đa 50 phiên'),
  S('sessions.*.id').optional({ values: 'falsy' }).isInt({ min: 1 }).toInt(),
  S('sessions.*.title').trim().isLength({ min: 1, max: 200 }).withMessage('Tên phiên 1–200 ký tự'),
  S('sessions.*.description').optional({ values: 'falsy' }).trim().isLength({ max: 2000 }),
  S('sessions.*.room').optional({ values: 'falsy' }).trim().isLength({ max: 100 }),
  S('sessions.*.start_at').isISO8601().withMessage('Giờ bắt đầu phiên không hợp lệ'),
  S('sessions.*.end_at').isISO8601().withMessage('Giờ kết thúc phiên không hợp lệ'),
];
const SP = forStep('speakers');
const speakersChains = [
  SP('assignments').isArray({ max: 50 }),
  SP('assignments.*.session_id').isInt({ min: 1 }).toInt(),
  SP('assignments.*.speaker_ids').isArray({ max: 20 }),
  SP('assignments.*.speaker_ids.*').isInt({ min: 1 }).toInt(),
];
const T = forStep('tickets');
const ticketsChains = [
  T('tickets').isArray({ min: 1, max: 20 }).withMessage('Cần 1–20 loại vé'),
  T('tickets.*.id').optional({ values: 'falsy' }).isInt({ min: 1 }).toInt(),
  T('tickets.*.name').trim().isLength({ min: 1, max: 100 }).withMessage('Tên loại vé 1–100 ký tự'),
  T('tickets.*.price').isInt({ min: 0, max: 100000000 }).withMessage('Giá là số nguyên ≥ 0').toInt(),
  T('tickets.*.quantity').isInt({ min: 1, max: 100000 }).withMessage('Số lượng 1–100.000').toInt(),
  T('tickets.*.max_per_user').isInt({ min: 1, max: 5 }).withMessage('Mỗi người 1–5 vé').toInt(),
  T('tickets.*.sale_start_at').optional({ values: 'falsy' }).isISO8601().withMessage('Thời điểm mở bán không hợp lệ'),
  T('tickets.*.sale_end_at').optional({ values: 'falsy' }).isISO8601().withMessage('Hạn mở bán không hợp lệ'),
];

const updateEventRules = [
  ...idParam,
  body('step').isIn(['info', 'sessions', 'speakers', 'tickets']).withMessage('Bước không hợp lệ'),
  ...infoChains(forStep('info')),
  ...sessionsChains,
  ...speakersChains,
  ...ticketsChains,
];

const speakerRules = [
  body('full_name').trim().isLength({ min: 2, max: 100 }).withMessage('Họ tên 2–100 ký tự'),
  body('title').optional({ values: 'falsy' }).trim().isLength({ max: 150 }).withMessage('Chức danh tối đa 150 ký tự'),
  body('bio').optional({ values: 'falsy' }).trim().isLength({ max: 5000 }).withMessage('Giới thiệu tối đa 5000 ký tự'),
];

const checkinRules = [
  body('event_id').isInt({ min: 1 }).withMessage('Sự kiện không hợp lệ').toInt(),
  body('qr_token')
    .trim()
    .matches(/^[0-9a-fA-F]{8,64}$/)
    .withMessage('Mã vé không hợp lệ'),
  body('method').optional().isIn(['qr', 'manual']).withMessage('Cách check-in không hợp lệ'),
];

module.exports = {
  checkinRules,
  speakerRules,
  videoSignatureRules,
  idParam,
  listEventsRules,
  createEventRules,
  updateEventRules,
};
