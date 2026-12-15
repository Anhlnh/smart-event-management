// Route thông báo: C16 (P4.11). Gửi thông báo mới: src/services/notify.js (P6.06).
const express = require('express');
const controller = require('./notifications.controller');
const { listRules, readRules } = require('./notifications.validator');
const validate = require('../../middlewares/validate');
const { requireLogin } = require('../../middlewares/auth');

const router = express.Router();

router.get('/me/notifications', requireLogin, controller.listPage);
router.get('/api/notifications', requireLogin, listRules, validate, controller.listApi);
router.post('/api/notifications/read', requireLogin, readRules, validate, controller.readApi);

module.exports = router;
