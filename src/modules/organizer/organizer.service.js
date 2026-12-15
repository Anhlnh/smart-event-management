// Nghiệp vụ khu ban tổ chức (P5.x). Mọi truy vấn lọc theo organizerId lấy từ session, không tin id gửi từ client.
const db = require('../../config/db');
const AppError = require('../../utils/AppError');
const upload = require('../../services/upload');

/** Sự kiện thuộc ban tổ chức này, hoặc NOT_FOUND (không tiết lộ sự kiện của BTC khác). */
async function getOwnEvent(organizerId, eventId) {
  const ev = await db.one('SELECT id, title, status, organizer_id FROM events WHERE id = ? AND organizer_id = ?', [
    eventId,
    organizerId,
  ]);
  if (!ev) throw AppError.notFound('Không tìm thấy sự kiện');
  return ev;
}

/** P6.03: chữ ký tải video thẳng từ trình duyệt lên Cloudinary cho sự kiện của mình. */
async function videoUploadSignature(organizerId, eventId) {
  await getOwnEvent(organizerId, eventId);
  return upload.videoSignature({ eventId });
}

module.exports = { getOwnEvent, videoUploadSignature };
