// Khai báo route của module: đường dẫn + middleware (quyền, validate) + controller. Không viết logic ở đây.
const express = require('express');
const controller = require('./events.controller');
const { listRules } = require('./events.validator');
const validate = require('../../middlewares/validate');

const router = express.Router();

router.get('/events', listRules, validate, controller.listPage);
router.get('/api/events', listRules, validate, controller.listApi);
// P3.04 sẽ thêm: router.get('/events/:slug', controller.detailPage);

module.exports = router;
