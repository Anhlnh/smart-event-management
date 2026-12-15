// Route khu ban tổ chức (O01–O14, API mục 4). Mọi route yêu cầu vai trò organizer đã được duyệt.
const express = require('express');
const controller = require('./organizer.controller');
const { videoSignatureRules } = require('./organizer.validator');
const validate = require('../../middlewares/validate');
const { requireRole } = require('../../middlewares/auth');

const router = express.Router();
const organizerOnly = requireRole('organizer');

// Trang (O01–O14)
router.get('/organizer', organizerOnly, controller.dashboard);

// API
router.post(
  '/api/organizer/uploads/video-signature',
  organizerOnly,
  videoSignatureRules,
  validate,
  controller.videoSignature,
);

module.exports = router;
