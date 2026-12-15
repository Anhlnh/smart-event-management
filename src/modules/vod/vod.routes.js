// Route của module vod (P3.06–P3.09). Quyền xem video kiểm tra ở API stream (P3.07), không ở trang danh sách.
const express = require('express');
const controller = require('./vod.controller');
const { listRules } = require('./vod.validator');
const validate = require('../../middlewares/validate');

const router = express.Router();

router.get('/videos', listRules, validate, controller.listPage); // C12 (P3.06)

module.exports = router;
