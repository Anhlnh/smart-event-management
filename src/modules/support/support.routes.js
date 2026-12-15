// Route chat hỗ trợ (P6.05, F40). Trang A07 ở /admin/support; tin nhắn real-time qua Socket.IO.
const express = require('express');
const { requireLogin, requireRole } = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
const v = require('./support.validator');
const c = require('./support.controller');

const router = express.Router();

router.get('/admin/support', requireRole('admin'), c.adminPage);
router.post('/api/support/request', requireLogin, v.requestRules, validate, c.requestSupport);
router.get('/api/support/current', requireLogin, c.current);
router.get('/api/support/sessions/:id', requireLogin, v.idParam, validate, c.getSession);

module.exports = router;
