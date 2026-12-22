// Dịch vụ upload dùng chung (việc P6.03). Không lưu file lên ổ server: multer giữ file trong RAM rồi đẩy lên Cloudinary.
//
// Ảnh (bìa sự kiện, avatar, logo, ảnh diễn giả) ≤ 2 MB:   router.post('/x', imageUpload('file'), handler)
//   rồi trong service: const { url, public_id } = await upload.uploadImage(req.file.buffer, { folder: 'covers' })
// Tài liệu cho trợ lý (PDF/DOCX) ≤ 10 MB:               router.post('/x', documentUpload('file'), handler)
//   rồi: const { url } = await upload.uploadDocument(req.file.buffer, req.file.originalname)
// Video (≤ 500 MB) tải thẳng từ trình duyệt lên Cloudinary bằng chữ ký server: videoSignature({ eventId }).
// Lỗi kích thước/định dạng → AppError VALIDATION_ERROR (400) gắn với field.
const crypto = require('crypto');
const path = require('path');
const multer = require('multer');
const cloudinary = require('cloudinary').v2;
const env = require('../config/env');
const AppError = require('../utils/AppError');

const MB = 1024 * 1024;
const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const DOCUMENT_TYPES = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
};

const configured = () => Boolean(env.cloudinary.cloudName && env.cloudinary.apiKey && env.cloudinary.apiSecret);
cloudinary.config({
  cloud_name: env.cloudinary.cloudName,
  api_key: env.cloudinary.apiKey,
  api_secret: env.cloudinary.apiSecret,
  secure: true,
});

function requireConfigured() {
  if (!configured()) throw new AppError('INTERNAL', 'Chưa cấu hình Cloudinary (CLOUDINARY_* trong .env)', 500);
}

/** Tạo middleware multer một file, kiểm tra định dạng + kích thước, đổi lỗi thành VALIDATION_ERROR. */
function single(field, { types, maxBytes, label }) {
  const handler = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: 1 },
    fileFilter: (req, file, cb) => {
      if (types[file.mimetype]) return cb(null, true);
      return cb(new AppError('VALIDATION_ERROR', `Chỉ nhận ${label}`, 400, [{ field, message: `Chỉ nhận ${label}` }]));
    },
  }).single(field);

  return (req, res, next) =>
    handler(req, res, (err) => {
      if (!err) return next();
      if (err instanceof AppError) return next(err);
      if (err.code === 'LIMIT_FILE_SIZE') {
        const message = `Tệp tối đa ${Math.round(maxBytes / MB)} MB`;
        return next(new AppError('VALIDATION_ERROR', message, 400, [{ field, message }]));
      }
      return next(new AppError('VALIDATION_ERROR', 'Tệp tải lên không hợp lệ', 400, [{ field, message: err.message }]));
    });
}

const imageUpload = (field = 'file') =>
  single(field, { types: IMAGE_TYPES, maxBytes: 2 * MB, label: 'ảnh JPG, PNG hoặc WebP' });
const documentUpload = (field = 'file') =>
  single(field, { types: DOCUMENT_TYPES, maxBytes: 10 * MB, label: 'tệp PDF hoặc DOCX' });

function uploadBuffer(buffer, options) {
  requireConfigured();
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(options, (err, result) => {
      if (err) return reject(new AppError('INTERNAL', `Tải lên Cloudinary lỗi: ${err.message}`, 500));
      return resolve({ url: result.secure_url, public_id: result.public_id, bytes: result.bytes });
    });
    stream.end(buffer);
  });
}

/** Ảnh: giới hạn 1920 px, nén tự động. folder con: 'covers' | 'avatars' | 'logos' | 'speakers' | 'posters'. */
function uploadImage(buffer, { folder = 'images' } = {}) {
  return uploadBuffer(buffer, {
    folder: `${env.cloudinary.folder}/${folder}`,
    resource_type: 'image',
    transformation: [{ width: 1920, height: 1920, crop: 'limit', quality: 'auto', fetch_format: 'auto' }],
  });
}

/** Ảnh dạng data URL (ảnh poster AI04 do BTC chọn): 'data:image/png;base64,...'. */
function uploadDataUrl(dataUrl, { folder = 'posters' } = {}) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
  if (!m) throw new AppError('VALIDATION_ERROR', 'Ảnh không hợp lệ', 400);
  const buffer = Buffer.from(m[2], 'base64');
  if (buffer.length > 5 * MB) throw new AppError('VALIDATION_ERROR', 'Ảnh tối đa 5 MB', 400);
  return uploadImage(buffer, { folder });
}

/** Tài liệu PDF/DOCX: lưu dạng raw, giữ đuôi file để tải về mở được. */
function uploadDocument(buffer, originalName = 'tai-lieu') {
  const ext =
    path
      .extname(originalName)
      .toLowerCase()
      .replace(/[^.a-z0-9]/g, '') || '';
  const base = path
    .basename(originalName, path.extname(originalName))
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return uploadBuffer(buffer, {
    folder: `${env.cloudinary.folder}/documents`,
    resource_type: 'raw',
    public_id: `${base || 'tai-lieu'}-${crypto.randomBytes(4).toString('hex')}${ext}`,
  });
}

/**
 * Chữ ký để trình duyệt tải video thẳng lên Cloudinary (không đi qua server, tránh giới hạn 1 MB của body).
 * Trình duyệt POST https://api.cloudinary.com/v1_1/<cloud_name>/video/upload với file + api_key + timestamp + folder + signature.
 */
function videoSignature({ eventId }) {
  requireConfigured();
  const timestamp = Math.round(Date.now() / 1000);
  const folder = videoFolder(eventId);
  const signature = cloudinary.utils.api_sign_request({ timestamp, folder }, env.cloudinary.apiSecret);
  return { signature, timestamp, api_key: env.cloudinary.apiKey, cloud_name: env.cloudinary.cloudName, folder };
}

/** URL phát HLS cho video đã tải lên (P3.07 dùng): streaming profile tự động của Cloudinary. */
function hlsUrl(publicId) {
  return cloudinary.url(publicId, { resource_type: 'video', streaming_profile: 'auto', format: 'm3u8', secure: true });
}

/** Tiền tố public_id hợp lệ cho video của một sự kiện (khớp folder trong videoSignature). */
function videoFolder(eventId) {
  return `${env.cloudinary.folder}/videos/event-${eventId}`;
}

/** Ảnh thu nhỏ của video (khung hình giây thứ 2) do Cloudinary sinh. */
function videoThumbnail(publicId) {
  if (!configured()) return null;
  return cloudinary.url(publicId, {
    resource_type: 'video',
    format: 'jpg',
    secure: true,
    // Chỉ đổi đuôi URL thành .jpg có thể vẫn nhận video MP4 từ CDN.
    transformation: [{ start_offset: 2, width: 640, height: 360, crop: 'fill', fetch_format: 'jpg' }],
  });
}

module.exports = {
  videoFolder,
  videoThumbnail,
  imageUpload,
  documentUpload,
  uploadImage,
  uploadDataUrl,
  uploadDocument,
  videoSignature,
  hlsUrl,
  configured,
  IMAGE_TYPES,
  DOCUMENT_TYPES,
};
