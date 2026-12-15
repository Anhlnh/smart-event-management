// Khai báo route của module: đường dẫn + middleware (quyền, validate) + controller. Không viết logic ở đây.
const express = require('express');
const controller = require('./events.controller');
const { listRules, searchRules, searchPageRules, slugRules, speakerIdRules } = require('./events.validator');
const validate = require('../../middlewares/validate');
const { aiLimiter } = require('../../middlewares/rateLimit');

const router = express.Router();

router.get('/events', listRules, validate, controller.listPage);
router.get('/api/events', listRules, validate, controller.listApi);
router.get('/search', searchPageRules, validate, controller.searchPage); // C03 (P3.03): kết quả tải qua /api/search
router.get('/api/search', aiLimiter, searchRules, validate, controller.searchApi); // AI01 (P1.05)
router.get('/events/:slug', slugRules, validate, controller.detailPage); // C04 (P3.04)
router.get('/speakers/:id', speakerIdRules, validate, controller.speakerPage); // C05 (P3.05)
router.get('/organizers/:slug', slugRules, validate, controller.organizerPage); // C06 (P3.05)

module.exports = router;
