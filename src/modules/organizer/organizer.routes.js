// Route khu ban tổ chức (O01–O14, API mục 4). Mọi route yêu cầu vai trò organizer đã được duyệt.
const express = require('express');
const env = require('../../config/env');
const AppError = require('../../utils/AppError');
const controller = require('./organizer.controller');
const {
  videoSignatureRules,
  idParam,
  listEventsRules,
  statsRules,
  orderRules,
  createEventRules,
  updateEventRules,
  speakerRules,
  attendeeRules,
  checkinRules,
  createVideoRules,
  updateVideoRules,
  feedbackRules,
  announcementRules,
  profileRules,
  qaSessionRules,
  qaQuestionRules,
  posterRules,
  posterChooseRules,
  photoImportRules,
  photoUploadRules,
} = require('./organizer.validator');
const { imageUpload, documentUpload } = require('../../services/upload');
const validate = require('../../middlewares/validate');
const { requireRole } = require('../../middlewares/auth');
const { aiLimiter } = require('../../middlewares/rateLimit');

const router = express.Router();
const organizerOnly = requireRole('organizer');

// Trang (O01–O14)
router.get('/organizer', organizerOnly, controller.dashboard);
router.get('/organizer/events', organizerOnly, listEventsRules, validate, controller.myEvents);
router.get('/organizer/stats', organizerOnly, statsRules, validate, controller.statsPage);
router.get('/organizer/orders', organizerOnly, orderRules, validate, controller.ordersPage);
router.get('/organizer/profile', organizerOnly, controller.profilePage);
router.post('/organizer/profile', organizerOnly, profileRules, validate, controller.profileSubmit);
router.get('/organizer/events/new', organizerOnly, controller.newEventPage);
router.get('/organizer/events/:id/edit', organizerOnly, idParam, validate, controller.editEventPage);
router.get('/organizer/events/:id/speakers', organizerOnly, idParam, validate, controller.speakersPage);
router.get('/organizer/events/:id/attendees', organizerOnly, attendeeRules, validate, controller.attendeesPage);
router.get('/organizer/events/:id/checkin', organizerOnly, idParam, validate, controller.checkinPage);
router.get('/organizer/events/:id/videos', organizerOnly, idParam, validate, controller.videosPage);
router.get('/organizer/events/:id/documents', organizerOnly, idParam, validate, controller.documentsPage);
router.get('/organizer/events/:id/feedback', organizerOnly, feedbackRules, validate, controller.feedbackPage);
router.get('/organizer/events/:id/announcements', organizerOnly, idParam, validate, controller.announcementsPage);
router.get('/organizer/events/:id/qa', organizerOnly, idParam, validate, controller.qaListPage); // P5.10
router.get('/organizer/qa/:id', organizerOnly, idParam, validate, controller.qaMcPage); // O10
router.get('/organizer/events/:id/photos', organizerOnly, idParam, validate, controller.photosPage); // O15
router.get('/organizer/photos/import', organizerOnly, controller.photoImportPage);

// API
router.post(
  '/api/organizer/events/:id/announcements',
  organizerOnly,
  announcementRules,
  validate,
  controller.announcementApi,
);
router.post('/api/organizer/profile/logo', organizerOnly, imageUpload('logo'), controller.logoApi);
router.get('/api/organizer/events/:id/feedback', organizerOnly, feedbackRules, validate, controller.feedbackApi);
router.get('/api/organizer/events/:id/documents', organizerOnly, idParam, validate, controller.listDocumentsApi);
router.post(
  '/api/organizer/events/:id/documents',
  organizerOnly,
  idParam,
  validate,
  documentUpload('file'),
  controller.uploadDocumentApi,
);
router.delete('/api/organizer/documents/:id', organizerOnly, idParam, validate, controller.deleteDocumentApi);
// O15 album ảnh: tải từ máy (multer chạy trước để đọc caption trong form), nhập từ liên kết, xoá, đặt làm ảnh bìa
router.post(
  '/api/organizer/events/:id/photos',
  organizerOnly,
  imageUpload('file'),
  photoUploadRules,
  validate,
  controller.uploadPhotoApi,
);
router.post(
  '/api/organizer/events/:id/photos/import',
  organizerOnly,
  photoImportRules,
  validate,
  controller.importPhotosApi,
);
router.delete('/api/organizer/photos/:id', organizerOnly, idParam, validate, controller.deletePhotoApi);
router.post('/api/organizer/photos/:id/cover', organizerOnly, idParam, validate, controller.setCoverPhotoApi);
router.post('/api/organizer/events/:id/videos', organizerOnly, createVideoRules, validate, controller.createVideoApi);
router.put('/api/organizer/videos/:id', organizerOnly, updateVideoRules, validate, controller.updateVideoApi);
router.post('/api/organizer/checkin', organizerOnly, checkinRules, validate, controller.checkinApi);
router.get('/api/organizer/speakers', organizerOnly, controller.listSpeakersApi);
router.post('/api/organizer/speakers', organizerOnly, speakerRules, validate, controller.createSpeakerApi);
router.put('/api/organizer/speakers/:id', organizerOnly, idParam, speakerRules, validate, controller.updateSpeakerApi);
router.delete('/api/organizer/speakers/:id', organizerOnly, idParam, validate, controller.deleteSpeakerApi);
router.post(
  '/api/organizer/speakers/:id/avatar',
  organizerOnly,
  idParam,
  validate,
  imageUpload('avatar'),
  controller.speakerAvatarApi,
);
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

// P5.10 Q&A
router.post('/api/organizer/qa-sessions', organizerOnly, qaSessionRules, validate, controller.createQaSession);
router.post('/api/organizer/qa-sessions/:id/close', organizerOnly, idParam, validate, controller.closeQaSession);
router.get('/api/organizer/qa-sessions/:id/questions', organizerOnly, idParam, validate, controller.qaQuestions);
router.put('/api/organizer/qa-questions/:id', organizerOnly, qaQuestionRules, validate, controller.updateQaQuestion);

// P1.10/P5.04 AI04 sinh poster (aiLimiter: mỗi lần sinh 4 ảnh tốn GPU). Tắt AI_EXTRAS thì hai route này trả 404.
const postersOn = (req, res, next) =>
  next(env.ai.extras ? undefined : AppError.notFound('Tính năng sinh poster đang tắt'));
router.post(
  '/api/organizer/ai/posters',
  organizerOnly,
  postersOn,
  aiLimiter,
  posterRules,
  validate,
  controller.generatePosters,
);
router.post(
  '/api/organizer/ai/posters/choose',
  organizerOnly,
  postersOn,
  posterChooseRules,
  validate,
  controller.choosePoster,
);

module.exports = router;
