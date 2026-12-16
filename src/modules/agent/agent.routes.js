// Route AI hội thoại: AI02 agent (P1.07) và AI03 hỏi tài liệu sự kiện (P1.09). Mọi route AI gắn aiLimiter.
const express = require('express');
const controller = require('./agent.controller');
const { chatRules, handoffRules, askRules } = require('./agent.validator');
const validate = require('../../middlewares/validate');
const { requireLogin } = require('../../middlewares/auth');
const { aiLimiter } = require('../../middlewares/rateLimit');

const router = express.Router();

router.post('/api/agent/chat', aiLimiter, chatRules, validate, controller.chat);
router.post('/api/agent/handoff', requireLogin, handoffRules, validate, controller.handoff);
router.post('/api/events/:id/ask', aiLimiter, askRules, validate, controller.ask);

module.exports = router;
