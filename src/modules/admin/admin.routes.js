// Route khu quản trị (P6.08, P6.09). Trang ở /admin/…, API ở /api/admin/…; tất cả chỉ cho vai trò admin.
const express = require('express');
const { requireRole } = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
const v = require('./admin.validator');
const c = require('./admin.controller');

const router = express.Router();
const adminOnly = requireRole('admin');

// Trang
router.get('/admin', adminOnly, c.dashboardPage);
router.get('/admin/events', adminOnly, v.listEventsRules, validate, c.eventsPage);
router.get('/admin/organizers', adminOnly, v.listOrganizersRules, validate, c.organizersPage);
router.get('/admin/users', adminOnly, v.listUsersRules, validate, c.usersPage);
router.get('/admin/categories', adminOnly, c.categoriesPage);
router.get('/admin/reports', adminOnly, v.listReportsRules, validate, c.reportsPage);
router.get('/admin/knowledge', adminOnly, v.listKbRules, validate, c.knowledgePage);
router.get('/admin/ai-logs', adminOnly, v.listAiLogsRules, validate, c.aiLogsPage);

// API
router.post('/api/admin/events/:id/review', adminOnly, v.reviewRules, validate, c.reviewEvent);
router.post('/api/admin/organizers/:id/review', adminOnly, v.reviewRules, validate, c.reviewOrganizer);
router.post('/api/admin/users/:id/lock', adminOnly, v.idParam, validate, c.lockUser);
router.post('/api/admin/users/:id/unlock', adminOnly, v.idParam, validate, c.unlockUser);

router.post('/api/admin/categories', adminOnly, v.categoryRules, validate, c.createCategory);
router.put('/api/admin/categories/:id', adminOnly, v.idParam, v.categoryRules, validate, c.updateCategory);
router.delete('/api/admin/categories/:id', adminOnly, v.idParam, validate, c.deleteCategory);
router.post('/api/admin/comments/:id/moderate', adminOnly, v.moderateRules, validate, c.moderateComment);
router.post('/api/admin/kb', adminOnly, v.kbRules, validate, c.createKb);
router.put('/api/admin/kb/:id', adminOnly, v.idParam, v.kbRules, validate, c.updateKb);
router.delete('/api/admin/kb/:id', adminOnly, v.idParam, validate, c.deleteKb);

module.exports = router;
