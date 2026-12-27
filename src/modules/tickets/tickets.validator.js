// Luật validate cho vé (P4.04, P4.07).
const { body, param } = require('express-validator');
const { integer } = require('../../utils/inputRules');

const registerRules = [
  integer(body('ticket_type_id'), { min: 1, message: 'Loại vé không hợp lệ' }),
  integer(body('quantity'), { min: 1, max: 5, message: 'Số lượng từ 1 đến 5' }),
];

const ticketIdRules = [param('id').isInt({ min: 1 }).withMessage('Vé không hợp lệ').toInt()];

module.exports = { registerRules, ticketIdRules };
