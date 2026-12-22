// Album ảnh kỷ niệm của sự kiện (BTC quản lý). Service thuần: không dùng req/res, mọi truy vấn lọc theo organizerId.
// Ảnh lưu trên Cloudinary (thư mục <CLOUDINARY_FOLDER>/photos); bảng event_photos giữ URL + sha256 nội dung để chống trùng.
// Nhập từ liên kết: server tự tải ảnh về rồi đẩy lên Cloudinary. Chỉ nhận https và host trong IMPORT_HOSTS (chống SSRF).
const crypto = require('crypto');
const db = require('../../config/db');
const AppError = require('../../utils/AppError');
const upload = require('../../services/upload');

const MAX_PHOTOS = 60; // mỗi sự kiện
const MAX_IMPORT_BYTES = 8 * 1024 * 1024;
const IMPORT_TIMEOUT_MS = 15000;
// Đuôi tên miền được phép nhập ảnh từ liên kết (ảnh fanpage Facebook/Instagram, Google Photos/Drive, Cloudinary).
const IMPORT_HOSTS = ['fbcdn.net', 'cdninstagram.com', 'googleusercontent.com', 'res.cloudinary.com'];

const fieldErr = (field, message) => new AppError('VALIDATION_ERROR', message, 400, [{ field, message }]);

async function getOwnEvent(organizerId, eventId) {
  const ev = await db.one('SELECT id, title, slug, cover_url FROM events WHERE id = ? AND organizer_id = ?', [
    eventId,
    organizerId,
  ]);
  if (!ev) throw AppError.notFound('Không tìm thấy sự kiện');
  return ev;
}

/** Ảnh công khai của một sự kiện (trang chi tiết). */
function listPublic(eventId) {
  return db.query('SELECT id, url, caption FROM event_photos WHERE event_id = ? ORDER BY sort_order, id LIMIT ?', [
    eventId,
    MAX_PHOTOS,
  ]);
}

/** Trang O15: sự kiện + ảnh đã có. */
async function listForOrganizer(organizerId, eventId) {
  const event = await getOwnEvent(organizerId, eventId);
  const photos = await db.query(
    'SELECT id, url, caption, created_at FROM event_photos WHERE event_id = ? ORDER BY sort_order, id',
    [eventId],
  );
  return { event, photos };
}

function isAllowedUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return false;
  const host = u.hostname.toLowerCase();
  return IMPORT_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

/** Tải ảnh từ liên kết đã kiểm tra host; không theo chuyển hướng sang host khác. Trả Buffer. */
async function download(url) {
  const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(IMPORT_TIMEOUT_MS) });
  if (res.status >= 300 && res.status < 400) {
    const next = res.headers.get('location');
    if (!next || !isAllowedUrl(new URL(next, url).href))
      throw new Error('liên kết chuyển hướng tới nơi không cho phép');
    return download(new URL(next, url).href);
  }
  if (!res.ok) throw new Error(`máy chủ ảnh trả lỗi ${res.status}`);
  const type = (res.headers.get('content-type') || '').split(';')[0].trim();
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(type))
    throw new Error('liên kết không phải ảnh JPG/PNG/WebP');
  const declared = Number(res.headers.get('content-length') || 0);
  if (declared > MAX_IMPORT_BYTES) throw new Error('ảnh lớn hơn 8 MB');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_IMPORT_BYTES) throw new Error('ảnh lớn hơn 8 MB');
  return buf;
}

/**
 * Lưu một ảnh (Buffer) vào album: bỏ qua nếu trùng nội dung; ảnh đầu tiên làm ảnh bìa khi sự kiện chưa có bìa
 * và setCover = true. Trả { photo, duplicate }.
 */
async function saveBuffer(ev, userId, buffer, { caption = null, setCover = false } = {}) {
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  const dup = await db.one('SELECT id, url FROM event_photos WHERE event_id = ? AND content_hash = ?', [ev.id, hash]);
  if (dup) return { photo: dup, duplicate: true };
  const count = await db.one(
    'SELECT COUNT(*) AS n, COALESCE(MAX(sort_order), 0) AS last FROM event_photos WHERE event_id = ?',
    [ev.id],
  );
  if (Number(count.n) >= MAX_PHOTOS) throw fieldErr('file', `Mỗi sự kiện tối đa ${MAX_PHOTOS} ảnh`);
  const { url, public_id: publicId } = await upload.uploadImage(buffer, { folder: 'photos' });
  const result = await db.query(
    `INSERT INTO event_photos (event_id, url, public_id, caption, content_hash, sort_order, uploaded_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [ev.id, url, publicId, caption, hash, Number(count.last) + 1, userId],
  );
  if (setCover && !ev.cover_url) {
    await db.query('UPDATE events SET cover_url = ? WHERE id = ? AND cover_url IS NULL', [url, ev.id]);
    ev.cover_url = url;
  }
  return { photo: { id: result.insertId, url, caption }, duplicate: false };
}

/** Tải một ảnh từ máy (multer, ≤ 2 MB như ảnh bìa). */
async function uploadPhoto(organizerId, userId, eventId, file, { caption } = {}) {
  const ev = await getOwnEvent(organizerId, eventId);
  if (!file) throw fieldErr('file', 'Chọn một ảnh để tải lên');
  return saveBuffer(ev, userId, file.buffer, { caption: caption || null });
}

/**
 * Nhập nhiều ảnh từ liên kết (tối đa 20/lần). setCover: ảnh nhập được đầu tiên thành ảnh bìa nếu sự kiện chưa có bìa.
 * Lỗi từng ảnh không làm hỏng cả lô: trả { added, duplicates, failed: [{ index, message }], cover_url }.
 */
async function importFromUrls(organizerId, userId, eventId, urls, { setCover = false } = {}) {
  const ev = await getOwnEvent(organizerId, eventId);
  const out = { added: [], duplicates: 0, failed: [] };
  for (const [index, url] of urls.entries()) {
    if (!isAllowedUrl(url)) {
      out.failed.push({
        index,
        message: 'Liên kết phải là https từ Facebook, Instagram, Google Photos hoặc Cloudinary',
      });
      continue;
    }
    try {
      const buffer = await download(url);
      const { photo, duplicate } = await saveBuffer(ev, userId, buffer, { setCover });
      if (duplicate) out.duplicates += 1;
      else out.added.push(photo);
    } catch (err) {
      if (err instanceof AppError && err.code === 'VALIDATION_ERROR') {
        out.failed.push({ index, message: err.message });
        break; // hết chỗ trong album
      }
      out.failed.push({ index, message: `Không tải được ảnh: ${err.message}` });
    }
  }
  return { ...out, cover_url: ev.cover_url };
}

async function getOwnPhoto(organizerId, photoId) {
  const photo = await db.one(
    `SELECT p.id, p.event_id, p.url FROM event_photos p JOIN events e ON e.id = p.event_id
     WHERE p.id = ? AND e.organizer_id = ?`,
    [photoId, organizerId],
  );
  if (!photo) throw AppError.notFound('Không tìm thấy ảnh');
  return photo;
}

async function deletePhoto(organizerId, photoId) {
  const photo = await getOwnPhoto(organizerId, photoId);
  await db.query('DELETE FROM event_photos WHERE id = ?', [photo.id]);
  return { id: photo.id };
}

/** Đặt ảnh trong album làm ảnh bìa sự kiện. */
async function setCover(organizerId, photoId) {
  const photo = await getOwnPhoto(organizerId, photoId);
  await db.query('UPDATE events SET cover_url = ? WHERE id = ? AND organizer_id = ?', [
    photo.url,
    photo.event_id,
    organizerId,
  ]);
  return { cover_url: photo.url };
}

module.exports = {
  IMPORT_HOSTS,
  isAllowedUrl,
  listPublic,
  listForOrganizer,
  uploadPhoto,
  importFromUrls,
  deletePhoto,
  setCover,
};
