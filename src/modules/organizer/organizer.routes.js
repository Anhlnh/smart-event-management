// Route khu ban tổ chức (O01–O14, API mục 4). Mọi route yêu cầu vai trò organizer đã được duyệt.
const express = require('express');
const controller = require('./organizer.controller');
const {
  videoSignatureRules,
  idParam,
  listEventsRules,
  createEventRules,
  updateEventRules,
} = require('./organizer.validator');
const { imageUpload } = require('../../services/upload');
const validate = require('../../middlewares/validate');
const { requireRole } = require('../../middlewares/auth');

const router = express.Router();
const organizerOnly = requireRole('organizer');

// Trang (O01–O14)
router.get('/organizer', organizerOnly, controller.dashboard);
router.get('/organizer/events', organizerOnly, listEventsRules, validate, controller.myEvents);
router.get('/organizer/events/new', organizerOnly, controller.newEventPage);
router.get('/organizer/events/:id/edit', organizerOnly, idParam, validate, controller.editEventPage);

// API
router.post('/api/organizer/events', organizerOnly, createEventRules, validate, controller.createEvent);
router.put('/api/organizer/events/:id', organizerOnly, updateEventRules, validate, controller.updateEvent);
router.post(
  '/api/organizer/events/:id/cover',
  organizerOnly,
  idParam,
  validate,
  imageUpload('cover'),
  controller.updateCover,
);
router.post('/api/organizer/events/:id/submit', organizerOnly, idParam, validate, controller.submitEvent);
router.post(
  '/api/organizer/uploads/video-signature',
  organizerOnly,
  videoSignatureRules,
  validate,
  controller.videoSignature,
);

module.exports = router;
