// Luật nhập liệu dùng chung cho các file *.validator.js. Mỗi hàm nhận một chuỗi express-validator và gắn thêm luật:
//   text(body('title'), { min: 5, max: 200, message: 'Tên sự kiện 5–200 ký tự' })
// Khác với isLength/isInt/isISO8601 có sẵn ở ba điểm, đều là chỗ người dùng cố tình gửi sai làm server lỗi 500:
//   - chỉ nhận MỘT giá trị (gửi mảng hay object bị từ chối; isLength/isInt mặc định kiểm tra từng phần tử rồi cho qua);
//   - đếm ký tự giống MySQL ("❤️" là 2 ký tự trong VARCHAR, isLength chỉ đếm 1);
//   - ngày giờ phải có thật (31/02 bị từ chối) và nằm trong khoảng hợp lý.
const TEXT_BYTES = 65535; // cột TEXT của MySQL giới hạn theo byte, không theo ký tự

const isScalar = (v) => typeof v === 'string' || typeof v === 'number';
const charLength = (s) => [...s].length;
// Ký tự điều khiển (trừ tab, xuống dòng) không gõ được từ bàn phím, chỉ có khi cố tình chèn.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

/** Chuỗi min–max ký tự sau khi cắt khoảng trắng hai đầu. */
function text(chain, { min = 0, max, message }) {
  return chain
    .isString()
    .withMessage(message)
    .bail()
    .trim()
    .custom((v) => {
      const n = charLength(v);
      return n >= min && n <= max && Buffer.byteLength(v) <= TEXT_BYTES && !CONTROL.test(v);
    })
    .withMessage(message)
    .bail();
}

/** Số nguyên min–max, trả về kiểu số. */
function integer(chain, { min = 0, max = Number.MAX_SAFE_INTEGER, message }) {
  return chain.custom(isScalar).withMessage(message).bail().isInt({ min, max }).withMessage(message).bail().toInt();
}

const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ]([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})?$/;

/** 'YYYY-MM-DDTHH:mm' (ô datetime-local) hoặc có giây, múi giờ; ngày có thật, năm 2000–2100. */
function isRealDateTime(v) {
  const m = typeof v === 'string' && DATE_TIME.exec(v);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return y >= 2000 && y <= 2100 && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}
const dateTime = (chain, message) => chain.custom(isRealDateTime).withMessage(message).bail();

/** Số điện thoại 8–15 chữ số, cho phép +, dấu cách, chấm, gạch ngang (khớp chk_users_phone trong schema.sql). */
const isPhone = (v) =>
  typeof v === 'string' &&
  /^\+?[0-9 .-]+$/.test(v) &&
  charLength(v) <= 20 &&
  /^\+?\d{8,15}$/.test(v.replace(/[ .-]/g, ''));
const phone = (chain) =>
  chain
    .isString()
    .withMessage('Số điện thoại không hợp lệ')
    .bail()
    .trim()
    .custom(isPhone)
    .withMessage('Số điện thoại không hợp lệ');

/** URL http(s) tối đa 500 ký tự (cột VARCHAR(500)). */
const httpUrl = (chain, message) =>
  chain
    .isString()
    .withMessage(message)
    .bail()
    .trim()
    .isURL({ protocols: ['http', 'https'], require_protocol: true })
    .withMessage(message)
    .bail()
    .custom((v) => charLength(v) <= 500)
    .withMessage('Link tối đa 500 ký tự');

module.exports = { text, integer, dateTime, phone, httpUrl, isRealDateTime, isPhone, charLength };
