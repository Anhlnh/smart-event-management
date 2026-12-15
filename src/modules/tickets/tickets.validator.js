// Luật validate cho vé (P4.04, P4.07).
const { body, param } = require('express-validator');

const registerRules = [
  body('ticket_type_id').isInt({ min: 1 }).withMessage('Loại vé không hợp lệ').toInt(),
  body('quantity').isInt({ min: 1, max: 5 }).withMessage('Số lượng từ 1 đến 5').toInt(),
];

const ticketIdRules = [param('id').isInt({ min: 1 }).withMessage('Vé không hợp lệ').toInt()];

module.exports = { registerRules, ticketIdRules };
