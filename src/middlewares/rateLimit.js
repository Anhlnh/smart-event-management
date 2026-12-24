// Giới hạn tần suất theo docs/SPEC.md (Yêu cầu phi chức năng).
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const env = require('../config/env');
const { isConfigured } = require('../services/aiService');

const tooMany = (message) => ({ ok: false, error: { code: 'RATE_LIMITED', message } });
// Người đã đăng nhập tính theo user, khách tính theo IP.
const keyByUserOrIp = (req) => (req.session?.user ? `u:${req.session.user.id}` : ipKeyGenerator(req.ip));

/** Gắn vào mọi route AI: /api/agent/*, /api/events/:id/ask, /api/organizer/ai/* */
const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: env.ai.rateLimitPerMinute,
  keyGenerator: keyByUserOrIp,
  // Chưa cấu hình ai-service thì /api/search chỉ tìm từ khoá trong bộ nhớ, không tốn lượt AI nào nên không đếm.
  skip: (req) => req.path === '/api/search' && !isConfigured(),
  message: tooMany('Bạn hỏi hơi nhanh, chờ một chút rồi thử lại nhé'),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

/**
 * Gắn vào POST /login và /forgot-password: 5 lần mỗi 15 phút mỗi IP.
 * Đăng nhập THÀNH CÔNG không bị đếm (cả lớp dùng chung một IP wifi trường vẫn đăng nhập được); chỉ lần sai bị đếm.
 * Quên mật khẩu luôn bị đếm (chống spam email).
 */
const LOGIN_LIMIT_MESSAGE = 'Bạn đã thử quá nhiều lần, vui lòng thử lại sau 15 phút';
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  skipSuccessfulRequests: true,
  requestWasSuccessful: (req, res) => req.path === '/login' && res.statusCode < 400,
  // Form trang (POST /login, /forgot-password) render lại form kèm thông báo; API trả JSON RATE_LIMITED.
  handler: (req, res) => {
    if (req.originalUrl.startsWith('/api/')) return res.status(429).json(tooMany(LOGIN_LIMIT_MESSAGE));
    const view = req.path === '/forgot-password' ? 'forgot-password' : 'login';
    return res.status(429).render(`pages/auth/${view}`, {
      title: view === 'login' ? 'Đăng nhập' : 'Quên mật khẩu',
      errors: {},
      old: { email: req.body?.email },
      formError: LOGIN_LIMIT_MESSAGE,
      sent: false,
    });
  },
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

module.exports = { aiLimiter, loginLimiter, keyByUserOrIp };
