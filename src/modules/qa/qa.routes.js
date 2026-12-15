// Route Q&A cho khán giả (P6.07). Màn hình MC và API điều phối ở module organizer (P5.10).
const express = require('express');
const validate = require('../../middlewares/validate');
const v = require('./qa.validator');
const c = require('./qa.controller');

const router = express.Router();

router.get('/qa/:code', v.codeParam, validate, c.roomPage);

module.exports = router;
