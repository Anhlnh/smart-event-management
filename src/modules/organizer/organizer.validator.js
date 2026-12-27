// Luật validate cho khu ban tổ chức.
const { body, param, query } = require('express-validator');
const { text, integer, dateTime, phone, httpUrl } = require('../../utils/inputRules');

const EVENT_STATUSES = ['draft', 'pending', 'published', 'rejected', 'ended', 'cancelled'];

const videoSignatureRules = [integer(body('event_id'), { min: 1, message: 'Sự kiện không hợp lệ' })];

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

const MAX_EVENT_MS = 365 * 24 * 60 * 60 * 1000;

/** Bước 1 (thông tin chung) — dùng cho POST tạo và PUT step=info. */
const infoChains = (f) => [
  text(f('title'), { min: 5, max: 200, message: 'Tên sự kiện 5–200 ký tự' }),
  integer(f('category_id'), { min: 1, message: 'Chọn danh mục' }),
  text(f('summary').optional({ values: 'falsy' }), { max: 300, message: 'Tóm tắt tối đa 300 ký tự' }),
  text(f('description').optional({ values: 'falsy' }), { max: 20000, message: 'Mô tả tối đa 20.000 ký tự' }),
  f('mode').isIn(['offline', 'online', 'hybrid']).withMessage('Hình thức không hợp lệ'),
  integer(f('venue_id').if(body('mode').isIn(['offline', 'hybrid'])), {
    min: 1,
    message: 'Chọn địa điểm cho sự kiện trực tiếp',
  }),
  httpUrl(f('online_url').if(body('mode').isIn(['online', 'hybrid'])), 'Link trực tuyến phải là URL http(s)'),
  dateTime(f('start_at'), 'Giờ bắt đầu không hợp lệ'),
  dateTime(f('end_at'), 'Giờ kết thúc không hợp lệ').custom((v, { req }) => {
    const [start, end] = [new Date(req.body.start_at), new Date(v)];
    if (end <= start) throw new Error('Giờ kết thúc phải sau giờ bắt đầu');
    if (end - start > MAX_EVENT_MS) throw new Error('Sự kiện kéo dài tối đa một năm');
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
  text(S('sessions.*.title'), { min: 1, max: 200, message: 'Tên phiên 1–200 ký tự' }),
  text(S('sessions.*.description').optional({ values: 'falsy' }), { max: 2000, message: 'Mô tả tối đa 2.000 ký tự' }),
  text(S('sessions.*.room').optional({ values: 'falsy' }), { max: 100, message: 'Phòng tối đa 100 ký tự' }),
  dateTime(S('sessions.*.start_at'), 'Giờ bắt đầu phiên không hợp lệ'),
  dateTime(S('sessions.*.end_at'), 'Giờ kết thúc phiên không hợp lệ'),
];
const SP = forStep('speakers');
const speakersChains = [
  SP('assignments').isArray({ max: 50 }).withMessage('Chọn tối đa 50 phiên'),
  rowId(SP('assignments.*.session_id')),
  SP('assignments.*.speaker_ids').isArray({ max: 20 }).withMessage('Chọn tối đa 20 diễn giả mỗi phiên'),
  rowId(SP('assignments.*.speaker_ids.*')),
];
const T = forStep('tickets');
const TICKET_PRICE = 'Giá vé là 0 (miễn phí) hoặc từ 1.000 ₫ đến 100.000.000 ₫';
const ticketsChains = [
  T('tickets').isArray({ min: 1, max: 20 }).withMessage('Cần 1–20 loại vé'),
  optionalRowId(T('tickets.*.id')),
  text(T('tickets.*.name'), { min: 1, max: 100, message: 'Tên loại vé 1–100 ký tự' }),
  integer(T('tickets.*.price'), { max: 100000000, message: TICKET_PRICE })
    .custom((v) => v === 0 || v >= 1000)
    .withMessage(TICKET_PRICE),
  integer(T('tickets.*.quantity'), { min: 1, max: 100000, message: 'Số lượng 1–100.000' }),
  integer(T('tickets.*.max_per_user'), { min: 1, max: 5, message: 'Mỗi người 1–5 vé' }),
  dateTime(T('tickets.*.sale_start_at').optional({ values: 'falsy' }), 'Thời điểm mở bán không hợp lệ'),
  dateTime(T('tickets.*.sale_end_at').optional({ values: 'falsy' }), 'Hạn mở bán không hợp lệ'),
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
  text(body('full_name'), { min: 2, max: 100, message: 'Họ tên 2–100 ký tự' }),
  text(body('title').optional({ values: 'falsy' }), { max: 150, message: 'Chức danh tối đa 150 ký tự' }),
  text(body('bio').optional({ values: 'falsy' }), { max: 5000, message: 'Giới thiệu tối đa 5000 ký tự' }),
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
  text(body('description').optional({ values: 'null' }), { max: 5000, message: 'Mô tả tối đa 5.000 ký tự' }),
];
const createVideoRules = [
  ...idParam,
  ...videoDetails,
  text(body('title'), { min: 1, max: 200, message: 'Tiêu đề 1–200 ký tự' }),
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
  text(body('title').optional(), { min: 1, max: 200, message: 'Tiêu đề 1–200 ký tự' }),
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
  text(body('chapters.*.title'), { min: 1, max: 200, message: 'Tên chương 1–200 ký tự' }),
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
  text(body('subject'), { min: 3, max: 150, message: 'Tiêu đề 3–150 ký tự' }),
  text(body('body'), { min: 1, max: 5000, message: 'Nội dung 1–5000 ký tự' }),
  body('audience', 'Nhóm nhận không hợp lệ').isString().bail().isIn(['all', 'not_checked_in', 'ticket_type']),
  body('ticket_type_id', 'Chọn loại vé')
    .if(body('audience').equals('ticket_type'))
    .custom((value) => typeof value === 'number' || typeof value === 'string')
    .bail()
    .isInt({ min: 1, max: Number.MAX_SAFE_INTEGER })
    .toInt(),
];

const profileRules = [
  text(body('name'), { min: 3, max: 150, message: 'Tên ban tổ chức 3–150 ký tự' }),
  text(body('description').optional({ values: 'falsy' }), { max: 5000, message: 'Giới thiệu tối đa 5000 ký tự' }),
  text(body('contact_name'), { min: 2, max: 100, message: 'Người liên hệ 2–100 ký tự' }),
  text(body('contact_email'), { max: 191, message: 'Email liên hệ không hợp lệ' })
    .isEmail()
    .withMessage('Email liên hệ không hợp lệ'),
  phone(body('contact_phone').optional({ values: 'falsy' })),
];

// ---- P5.10 Q&A ----
const qaSessionRules = [
  integer(body('event_id'), { min: 1, message: 'Chọn sự kiện' }),
  integer(body('session_id').optional({ values: 'falsy' }), { min: 1, message: 'Phiên trình bày không hợp lệ' }),
  text(body('title'), { min: 1, max: 200, message: 'Tiêu đề phiên hỏi đáp 1–200 ký tự' }),
];
const qaQuestionRules = [
  param('id').isInt({ min: 1 }).withMessage('Mã câu hỏi không hợp lệ').toInt(),
  body('status').isIn(['open', 'pinned', 'answered', 'hidden']).withMessage('Trạng thái không hợp lệ'),
];

// ---- P1.10/P5.04 (AI04): sinh poster ----
const posterRules = [
  integer(body('event_id').optional({ values: 'null' }), { min: 1, message: 'Sự kiện không hợp lệ' }),
  text(body('title'), { min: 3, max: 200, message: 'Tên sự kiện từ 3 đến 200 ký tự' }),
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
  integer(body('event_id'), { min: 1, message: 'Sự kiện không hợp lệ' }),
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
  text(body('caption').optional({ values: 'falsy' }), { max: 200, message: 'Chú thích tối đa 200 ký tự' }),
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
