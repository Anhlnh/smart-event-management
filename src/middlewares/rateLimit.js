// Giới hạn tần suất theo docs/SPEC.md (Yêu cầu phi chức năng).
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const env = require('../config/env');

const tooMany = (message) => ({ ok: false, error: { code: 'RATE_LIMITED', message } });
// Người đã đăng nhập tính theo user, khách tính theo IP.
const keyByUserOrIp = (req) => (req.session?.user ? `u:${req.session.user.id}` : ipKeyGenerator(req.ip));

/** Gắn vào mọi route AI: /api/agent/*, /api/events/:id/ask, /api/organizer/ai/* */
const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: env.ai.rateLimitPerMinute,
  keyGenerator: keyByUserOrIp,
  message: tooMany('Bạn hỏi hơi nhanh, chờ một chút rồi thử lại nhé'),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

/** Gắn vào POST /login: 5 lần mỗi 15 phút mỗi IP. */
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  message: tooMany('Bạn đã thử đăng nhập quá nhiều lần, vui lòng thử lại sau 15 phút'),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

module.exports = { aiLimiter, loginLimiter, keyByUserOrIp };
