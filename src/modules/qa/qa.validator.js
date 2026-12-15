// Luật kiểm tra input Q&A (P6.07). Câu hỏi và lượt thích đi qua Socket.IO, kiểm tra trong qa.service.
const { param } = require('express-validator');

const codeParam = [param('code').trim().isLength({ min: 3, max: 12 }).withMessage('Mã phiên không hợp lệ')];

module.exports = { codeParam };
