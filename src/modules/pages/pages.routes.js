// Trang chung (trang chủ tạm thời, health check). P3.01 hoàn thiện trang chủ; P2.05 thêm trang tĩnh.
const express = require('express');
const controller = require('./pages.controller');

const router = express.Router();

router.get('/healthz', controller.health);
router.get('/', controller.home);

module.exports = router;
