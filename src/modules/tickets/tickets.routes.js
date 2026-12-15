// Route vé: C07 chọn vé (P4.04), C10–C11 vé của tôi (P4.07).
const express = require('express');
const controller = require('./tickets.controller');
const { registerRules, ticketIdRules } = require('./tickets.validator');
const validate = require('../../middlewares/validate');
const { requireLogin } = require('../../middlewares/auth');

const router = express.Router();

router.get('/events/:slug/register', requireLogin, controller.registerPage);
router.post('/api/tickets/register', requireLogin, registerRules, validate, controller.registerApi);
router.get('/me/tickets', requireLogin, controller.listPage);
router.get('/me/tickets/:id', requireLogin, ticketIdRules, validate, controller.detailPage);
router.post('/api/tickets/:id/cancel', requireLogin, ticketIdRules, validate, controller.cancelApi);

module.exports = router;
