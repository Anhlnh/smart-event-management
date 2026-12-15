// Route của module vod (P3.06–P3.09). Quyền xem video kiểm tra ở API stream (P3.07), không ở trang danh sách.
const express = require('express');
const controller = require('./vod.controller');
const { listRules, idRules, progressRules, pageRules } = require('./vod.validator');
const { requireLogin } = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');

const router = express.Router();

router.get('/videos', listRules, validate, controller.listPage); // C12 (P3.06)
router.get('/videos/:id', idRules, validate, controller.watchPage); // C13 (P3.07)
router.get('/api/videos/:id/stream', idRules, validate, controller.streamApi); // P3.07
router.put('/api/videos/:id/progress', requireLogin, progressRules, validate, controller.progressApi); // P3.07
router.get('/me/history', requireLogin, pageRules, validate, controller.historyPage); // C14 (P3.08)

module.exports = router;
