// Route khu quản trị (P6.08). Trang ở /admin/…, API ở /api/admin/…; tất cả chỉ cho vai trò admin.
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

// API
router.post('/api/admin/events/:id/review', adminOnly, v.reviewRules, validate, c.reviewEvent);
router.post('/api/admin/organizers/:id/review', adminOnly, v.reviewRules, validate, c.reviewOrganizer);
router.post('/api/admin/users/:id/lock', adminOnly, v.idParam, validate, c.lockUser);
router.post('/api/admin/users/:id/unlock', adminOnly, v.idParam, validate, c.unlockUser);

module.exports = router;
