// Luật validate cho khu ban tổ chức.
const { body, param, query } = require('express-validator');

const EVENT_STATUSES = ['draft', 'pending', 'published', 'rejected', 'ended', 'cancelled'];

const videoSignatureRules = [body('event_id').isInt({ min: 1 }).withMessage('Sự kiện không hợp lệ').toInt()];

const idParam = [param('id').isInt({ min: 1 }).withMessage('Mã không hợp lệ').toInt()];

const pageRules = [
  query('page', 'Trang không hợp lệ').optional().isString().bail().isInt({ min: 1, max: 2147483647 }),
  query('limit', 'Mỗi trang có từ 1 đến 50 dòng').optional().isString().bail().isInt({ min: 1, max: 50 }),
];
const listEventsRules = [
  ...pageRules,
  query('status', 'Trạng thái không hợp lệ').optional({ values: 'falsy' }).isString().bail().isIn(EVENT_STATUSES),
  query('q', 'Từ khoá tối đa 100 ký tự').optional().isString().bail().trim().isLength({ max: 100 }),
];
const statsRules = [
  query('event_id', 'Sự kiện không hợp lệ')
    .optional({ values: 'falsy' })
    .isString()
    .bail()
    .isInt({ min: 1, max: Number.MAX_SAFE_INTEGER }),
];
const orderRules = [
  ...statsRules,
  ...pageRules,
  query('status', 'Trạng thái đơn không hợp lệ')
    .optional({ values: 'falsy' })
    .isString()
    .bail()
    .isIn(['pending', 'paid', 'expired', 'cancelled', 'refund_pending']),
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

// Dòng mới chưa có id (ô ẩn rỗng). ID đã gửi phải là một số nguyên đơn, không nhận mảng hay 0.
const rowId = (chain) =>
  chain
    .custom(
      (v) =>
        (typeof v === 'number' || typeof v === 'string') && /^[1-9]\d*$/.test(v) && Number.isSafeInteger(Number(v)),
    )
    .withMessage('Mã không hợp lệ. Hãy tải lại trang.')
    .bail()
    .toInt();
const optionalRowId = (chain) => rowId(chain.optional({ values: 'null' }).if((v) => v !== ''));

const S = forStep('sessions');
const sessionsChains = [
  S('sessions').isArray({ max: 50 }).withMessage('Tối đa 50 phiên'),
  optionalRowId(S('sessions.*.id')),
  S('sessions.*.title').trim().isLength({ min: 1, max: 200 }).withMessage('Tên phiên 1–200 ký tự'),
  S('sessions.*.description').optional({ values: 'falsy' }).trim().isLength({ max: 2000 }),
  S('sessions.*.room').optional({ values: 'falsy' }).trim().isLength({ max: 100 }),
  S('sessions.*.start_at').isISO8601().withMessage('Giờ bắt đầu phiên không hợp lệ'),
  S('sessions.*.end_at').isISO8601().withMessage('Giờ kết thúc phiên không hợp lệ'),
];
const SP = forStep('speakers');
const speakersChains = [
  SP('assignments').isArray({ max: 50 }).withMessage('Chọn tối đa 50 phiên'),
  rowId(SP('assignments.*.session_id')),
  SP('assignments.*.speaker_ids').isArray({ max: 20 }).withMessage('Chọn tối đa 20 diễn giả mỗi phiên'),
  rowId(SP('assignments.*.speaker_ids.*')),
];
const T = forStep('tickets');
const ticketsChains = [
  T('tickets').isArray({ min: 1, max: 20 }).withMessage('Cần 1–20 loại vé'),
  optionalRowId(T('tickets.*.id')),
  T('tickets.*.name').trim().isLength({ min: 1, max: 100 }).withMessage('Tên loại vé 1–100 ký tự'),
  T('tickets.*.price').isInt({ min: 0, max: 100000000 }).withMessage('Giá là số nguyên ≥ 0').toInt(),
  T('tickets.*.quantity').isInt({ min: 1, max: 100000 }).withMessage('Số lượng 1–100.000').toInt(),
  T('tickets.*.max_per_user').isInt({ min: 1, max: 5 }).withMessage('Mỗi người 1–5 vé').toInt(),
  T('tickets.*.sale_start_at').optional({ values: 'falsy' }).isISO8601().withMessage('Thời điểm mở bán không hợp lệ'),
  T('tickets.*.sale_end_at').optional({ values: 'falsy' }).isISO8601().withMessage('Hạn mở bán không hợp lệ'),
];

const updateEventRules = [
  ...idParam,
  body('step', 'Bước không hợp lệ').isString().bail().isIn(['info', 'sessions', 'speakers', 'tickets']),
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

const attendeeRules = [
  ...idParam,
  query('q', 'Nhập một tên hoặc email, tối đa 191 ký tự').optional().isString().bail().trim().isLength({ max: 191 }),
  query('ticket_type_id', 'Loại vé không hợp lệ')
    .optional({ values: 'falsy' })
    .isString()
    .bail()
    .isInt({ min: 1, max: Number.MAX_SAFE_INTEGER }),
  query('checked', 'Trạng thái check-in không hợp lệ')
    .optional({ values: 'falsy' })
    .isString()
    .bail()
    .isIn(['yes', 'no']),
  query('export', 'Chỉ hỗ trợ xuất CSV').optional().isString().bail().equals('csv'),
  query('page', 'Trang không hợp lệ').optional().isString().bail().isInt({ min: 1, max: 2147483647 }),
  query('limit', 'Mỗi trang có từ 1 đến 50 vé').optional().isString().bail().isInt({ min: 1, max: 50 }),
];

const checkinRules = [
  body('event_id', 'Sự kiện không hợp lệ')
    .custom((value) => typeof value === 'number' || typeof value === 'string')
    .bail()
    .isInt({ min: 1, max: Number.MAX_SAFE_INTEGER })
    .toInt(),
  body('qr_token')
    .isString()
    .withMessage('Mã vé phải là chuỗi ký tự')
    .bail()
    .trim()
    .matches(/^[0-9a-fA-F]{8,64}$/)
    .withMessage('Mã vé không hợp lệ')
    .bail()
    .custom((token, { req }) => req.body.method !== 'qr' || token.length === 64)
    .withMessage('Mã QR không đầy đủ. Hãy quét lại hoặc nhập mã tay.'),
  body('method')
    .optional()
    .custom((value) => ['qr', 'manual'].includes(value))
    .withMessage('Cách check-in không hợp lệ'),
];

const VISIBILITY = ['public', 'attendees', 'paid'];
const videoInteger = (field, message) =>
  body(field, message)
    .custom((v) => typeof v === 'number' || typeof v === 'string')
    .bail();
const videoDetails = [
  videoInteger('session_id', 'Phiên không hợp lệ')
    .optional({ values: 'null' })
    .isInt({ min: 0, max: Number.MAX_SAFE_INTEGER })
    .toInt(),
  body('description', 'Mô tả tối đa 5.000 ký tự')
    .optional({ values: 'null' })
    .isString()
    .bail()
    .trim()
    .isLength({ max: 5000 }),
];
const createVideoRules = [
  ...idParam,
  ...videoDetails,
  body('title', 'Tiêu đề 1–200 ký tự').isString().bail().trim().isLength({ min: 1, max: 200 }),
  body('cloudinary_public_id', 'Mã video không hợp lệ')
    .isString()
    .bail()
    .trim()
    .isLength({ min: 3, max: 300 })
    .matches(/^[\w\-/.]+$/),
  videoInteger('duration_seconds', 'Thời lượng không hợp lệ').isInt({ min: 0, max: 86400 }).toInt(),
  body('visibility', 'Quyền xem không hợp lệ').isString().bail().isIn(VISIBILITY),
  body('price', 'Giá video trả phí từ 1.000 ₫')
    .if(body('visibility').equals('paid'))
    .custom((v) => typeof v === 'number' || typeof v === 'string')
    .bail()
    .isInt({ min: 1000, max: 10000000 })
    .toInt(),
];
const updateVideoRules = [
  ...idParam,
  ...videoDetails,
  body('title', 'Tiêu đề 1–200 ký tự').optional().isString().bail().trim().isLength({ min: 1, max: 200 }),
  body('visibility', 'Quyền xem không hợp lệ').optional().isString().bail().isIn(VISIBILITY),
  videoInteger('price', 'Giá không hợp lệ').optional().isInt({ min: 0, max: 10000000 }).toInt(),
  body('is_hidden', 'Ẩn/hiện không hợp lệ')
    .optional()
    .custom((v) => !Array.isArray(v))
    .bail()
    .isBoolean()
    .toBoolean(),
  body('chapters').optional().isArray({ max: 100 }).withMessage('Tối đa 100 chương'),
  videoInteger('chapters.*.start_seconds', 'Mốc giây không hợp lệ').isInt({ min: 0, max: 86400 }).toInt(),
  body('chapters.*.title', 'Tên chương 1–200 ký tự').isString().bail().trim().isLength({ min: 1, max: 200 }),
];

const feedbackRules = [
  ...idParam,
  query('sentiment', 'Nhãn cảm xúc không hợp lệ')
    .optional({ values: 'falsy' })
    .isString()
    .bail()
    .isIn(['positive', 'neutral', 'negative']),
  query('page', 'Trang không hợp lệ').optional().isString().bail().isInt({ min: 1, max: 2147483647 }),
  query('limit', 'Mỗi trang có từ 1 đến 50 phản hồi').optional().isString().bail().isInt({ min: 1, max: 50 }),
];

const announcementRules = [
  ...idParam,
  body('subject', 'Tiêu đề 3–150 ký tự').isString().bail().trim().isLength({ min: 3, max: 150 }),
  body('body', 'Nội dung 1–5000 ký tự').isString().bail().trim().isLength({ min: 1, max: 5000 }),
  body('audience', 'Nhóm nhận không hợp lệ').isString().bail().isIn(['all', 'not_checked_in', 'ticket_type']),
  body('ticket_type_id', 'Chọn loại vé')
    .if(body('audience').equals('ticket_type'))
    .custom((value) => typeof value === 'number' || typeof value === 'string')
    .bail()
    .isInt({ min: 1, max: Number.MAX_SAFE_INTEGER })
    .toInt(),
];

const profileRules = [
  body('name').trim().isLength({ min: 3, max: 150 }).withMessage('Tên ban tổ chức 3–150 ký tự'),
  body('description')
    .optional({ values: 'falsy' })
    .trim()
    .isLength({ max: 5000 })
    .withMessage('Giới thiệu tối đa 5000 ký tự'),
  body('contact_name').trim().isLength({ min: 2, max: 100 }).withMessage('Người liên hệ 2–100 ký tự'),
  body('contact_email').trim().isEmail().withMessage('Email liên hệ không hợp lệ').isLength({ max: 191 }),
  body('contact_phone')
    .optional({ values: 'falsy' })
    .trim()
    .matches(/^[0-9+\s.-]{8,20}$/)
    .withMessage('Số điện thoại không hợp lệ'),
];

// ---- P5.10 Q&A ----
const qaSessionRules = [
  body('event_id').isInt({ min: 1 }).withMessage('Chọn sự kiện').toInt(),
  body('session_id')
    .optional({ values: 'falsy' })
    .isInt({ min: 1 })
    .withMessage('Phiên trình bày không hợp lệ')
    .toInt(),
  body('title')
    .trim()
    .notEmpty()
    .withMessage('Nhập tiêu đề phiên hỏi đáp')
    .bail()
    .isLength({ max: 200 })
    .withMessage('Tiêu đề tối đa 200 ký tự'),
];
const qaQuestionRules = [
  param('id').isInt({ min: 1 }).withMessage('Mã câu hỏi không hợp lệ').toInt(),
  body('status').isIn(['open', 'pinned', 'answered', 'hidden']).withMessage('Trạng thái không hợp lệ'),
];

// ---- P1.10/P5.04 (AI04): sinh poster ----
const posterRules = [
  body('event_id').optional({ values: 'null' }).isInt({ min: 1 }).withMessage('Sự kiện không hợp lệ').toInt(),
  body('title').isString().bail().trim().isLength({ min: 3, max: 200 }).withMessage('Tên sự kiện từ 3 đến 200 ký tự'),
  body('description')
    .isString()
    .bail()
    .trim()
    .isLength({ min: 10, max: 1000 })
    .withMessage('Mô tả poster từ 10 đến 1000 ký tự'),
  body('style')
    .optional({ values: 'falsy' })
    .isIn(['modern', 'minimal', 'vibrant', 'academic'])
    .withMessage('Phong cách không hợp lệ'),
  body('color')
    .optional({ values: 'falsy' })
    .isString()
    .trim()
    .isLength({ max: 30 })
    .withMessage('Màu tối đa 30 ký tự'),
];
const posterChooseRules = [
  body('event_id').isInt({ min: 1 }).withMessage('Sự kiện không hợp lệ').toInt(),
  body('data_url')
    .isString()
    .withMessage('Ảnh không hợp lệ')
    .bail()
    .matches(/^data:image\/(png|jpeg|webp);base64,/)
    .withMessage('Ảnh không hợp lệ'),
];

// Album ảnh (O15). Nhập từ liên kết: 1–20 URL https mỗi lần; host được kiểm tra lại ở service.
const photoImportRules = [
  ...idParam,
  body('urls').isArray({ min: 1, max: 20 }).withMessage('Gửi 1–20 liên kết ảnh mỗi lần'),
  body('urls.*')
    .isString()
    .trim()
    .isLength({ min: 10, max: 2000 })
    .withMessage('Liên kết ảnh không hợp lệ')
    .bail()
    .isURL({ protocols: ['https'], require_protocol: true })
    .withMessage('Liên kết ảnh phải bắt đầu bằng https://'),
  body('set_cover').optional().isBoolean().withMessage('set_cover phải là true/false').toBoolean(),
];
const photoUploadRules = [
  ...idParam,
  body('caption').optional({ values: 'falsy' }).trim().isLength({ max: 200 }).withMessage('Chú thích tối đa 200 ký tự'),
];

module.exports = {
  photoImportRules,
  photoUploadRules,
  posterRules,
  posterChooseRules,
  qaSessionRules,
  qaQuestionRules,
  announcementRules,
  profileRules,
  feedbackRules,
  createVideoRules,
  updateVideoRules,
  attendeeRules,
  checkinRules,
  speakerRules,
  videoSignatureRules,
  idParam,
  statsRules,
  orderRules,
  listEventsRules,
  createEventRules,
  updateEventRules,
};
