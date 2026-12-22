// Đọc biến môi trường MỘT lần, ở MỘT chỗ. Code khác chỉ require file này, không đọc process.env trực tiếp.
require('dotenv').config({ quiet: true });

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Thiếu biến môi trường ${name} — xem .env.example`);
  return value;
}

const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isDev: (process.env.NODE_ENV || 'development') === 'development',
  port: Number(process.env.PORT || 3000),
  appUrl: process.env.APP_URL || 'http://localhost:3000',
  // Phiên bản file tĩnh (?v=) — Render tự đặt RENDER_GIT_COMMIT; nơi khác dùng thời điểm khởi động server.
  assetVersion: (process.env.RENDER_GIT_COMMIT || '').slice(0, 8) || Date.now().toString(36),
  sessionSecret: required('SESSION_SECRET'),

  db: {
    host: required('DB_HOST'),
    port: Number(process.env.DB_PORT || 3306),
    user: required('DB_USER'),
    password: process.env.DB_PASSWORD || '',
    database: required('DB_NAME'),
    ssl: process.env.DB_SSL === 'true',
    // MySQL 8 trên máy cá nhân (không TLS) cần lấy public key để đăng nhập bằng caching_sha2_password.
    allowPublicKeyRetrieval: ['localhost', '127.0.0.1'].includes(process.env.DB_HOST || ''),
  },

  gemini: {
    apiKey: process.env.GEMINI_API_KEY || '',
    modelMain: process.env.GEMINI_MODEL_MAIN || '',
    modelLite: process.env.GEMINI_MODEL_LITE || '',
    // Model dự phòng khi model chính quá tải (503) hoặc quá thời gian. Để trống = dùng GEMINI_MODEL_LITE; "off" = tắt.
    modelFallback: process.env.GEMINI_MODEL_FALLBACK || '',
    timeoutMs: Number(process.env.GEMINI_TIMEOUT_MS || 45000),
    // Để trống khi chạy thật. Chỉ đặt khi kiểm thử với Gemini giả hoặc đi qua proxy.
    baseUrl: (process.env.GEMINI_BASE_URL || '').replace(/\/$/, ''),
  },

  ai: {
    ragMinScore: Number(process.env.RAG_MIN_SCORE || 0.6),
    rateLimitPerMinute: Number(process.env.AI_RATE_LIMIT_PER_MINUTE || 10),
  },

  // Service Python chạy mô hình tự dựng (AI01, AI03, AI04, AI05) — xem ai-service/README.md
  aiService: {
    url: (process.env.AI_SERVICE_URL || '').replace(/\/$/, ''),
    token: process.env.AI_SERVICE_TOKEN || '',
    timeoutMs: Number(process.env.AI_SERVICE_TIMEOUT_MS || 15000),
    imageTimeoutMs: Number(process.env.AI_SERVICE_IMAGE_TIMEOUT_MS || 60000),
  },

  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME || '',
    apiKey: process.env.CLOUDINARY_API_KEY || '',
    apiSecret: process.env.CLOUDINARY_API_SECRET || '',
    folder: process.env.CLOUDINARY_FOLDER || 'sems',
  },

  mail: {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT || 587),
    user: process.env.SMTP_USER || '',
    password: process.env.SMTP_PASSWORD || '',
    from: process.env.MAIL_FROM || 'SEMS <no-reply@sems.local>',
  },

  vnpay: {
    tmnCode: process.env.VNPAY_TMN_CODE || '',
    hashSecret: process.env.VNPAY_HASH_SECRET || '',
    url: process.env.VNPAY_URL || 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
    returnUrl: process.env.VNPAY_RETURN_URL || 'http://localhost:3000/payments/vnpay/return',
  },
};

module.exports = env;
