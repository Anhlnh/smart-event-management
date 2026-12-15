// Luật validate cho khu ban tổ chức.
const { body } = require('express-validator');

const videoSignatureRules = [body('event_id').isInt({ min: 1 }).withMessage('Sự kiện không hợp lệ').toInt()];

module.exports = { videoSignatureRules };
