// Trang chung (trang chủ tạm thời, health check). P3.01 hoàn thiện trang chủ; P2.05 thêm trang tĩnh.
const express = require('express');
const env = require('../../config/env');
const controller = require('./pages.controller');

const router = express.Router();

router.get('/healthz', controller.health);
router.get('/', controller.home);

// Trang xem thử thành phần giao diện (P2.03): chỉ có khi chạy development.
if (env.isDev) router.get('/dev/components', controller.devComponents);

module.exports = router;
