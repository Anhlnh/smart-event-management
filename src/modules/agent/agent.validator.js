// Luật validate cho agent (AI02) và hỏi tài liệu (AI03).
const { body, param } = require('express-validator');

const sessionId = body('session_id')
  .optional({ values: 'null' })
  .isInt({ min: 1 })
  .withMessage('Mã phiên không hợp lệ')
  .toInt();

const chatRules = [
  sessionId,
  body('message')
    .isString()
    .withMessage('Tin nhắn không hợp lệ')
    .bail()
    .trim()
    .isLength({ min: 1, max: 1000 })
    .withMessage('Tin nhắn từ 1 đến 1000 ký tự'),
];

const handoffRules = [sessionId];

const askRules = [
  param('id').isInt({ min: 1 }).withMessage('Sự kiện không hợp lệ').toInt(),
  body('question')
    .isString()
    .withMessage('Câu hỏi không hợp lệ')
    .bail()
    .trim()
    .isLength({ min: 3, max: 500 })
    .withMessage('Câu hỏi từ 3 đến 500 ký tự'),
];

module.exports = { chatRules, handoffRules, askRules };
