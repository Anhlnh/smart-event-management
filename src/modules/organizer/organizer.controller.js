// Controller khu ban tổ chức: organizer_id luôn lấy từ session.
const env = require('../../config/env');
const organizerService = require('./organizer.service');
const photosService = require('./organizer.photos');
const dayjs = require('dayjs');
const { getPaging } = require('../../utils/pagination');

/** Giờ dạng ô datetime-local (YYYY-MM-DDTHH:mm, giờ Việt Nam như DB). */
const dtl = (v) => (v ? dayjs(v).format('YYYY-MM-DDTHH:mm') : '');

/** Dữ liệu form: đổi DATETIME sang chuỗi datetime-local để view và JS dùng thẳng. */
function toForm(editor) {
  return {
    event: { ...editor.event, start_at: dtl(editor.event.start_at), end_at: dtl(editor.event.end_at) },
    sessions: editor.sessions.map((s) => ({ ...s, start_at: dtl(s.start_at), end_at: dtl(s.end_at) })),
    tickets: editor.tickets.map((t) => ({
      ...t,
      sale_start_at: dtl(t.sale_start_at),
      sale_end_at: dtl(t.sale_end_at),
    })),
    speakers: editor.speakers,
  };
}

/** POST /api/organizer/uploads/video-signature */
async function videoSignature(req, res) {
  const data = await organizerService.videoUploadSignature(req.session.user.organizer_id, req.body.event_id);
  res.ok(data);
}

/** GET /organizer — O01 dashboard (P5.01) */
async function dashboard(req, res) {
  const data = await organizerService.getDashboard(req.session.user.organizer_id);
  res.render('pages/organizer/dashboard', { title: 'Tổng quan ban tổ chức', ...data });
}

/** GET /organizer/events — O02 danh sách sự kiện của tôi (P5.02) */
async function myEvents(req, res) {
  if (req.validationErrors) {
    return res.status(400).render('pages/organizer/events', {
      title: 'Sự kiện của tôi',
      errors: req.validationErrors,
      filters: { status: '', q: '' },
    });
  }
  const filters = { status: req.query.status || '', q: (req.query.q || '').trim() };
  const { items, meta } = await organizerService.listMyEvents(
    req.session.user.organizer_id,
    filters,
    getPaging(req.query, 10),
  );
  res.render('pages/organizer/events', { title: 'Sự kiện của tôi', events: items, meta, filters });
}

/** POST /api/organizer/events/:id/submit — gửi duyệt (P5.02) */
async function submitEvent(req, res) {
  res.ok(await organizerService.submitEvent(req.session.user.organizer_id, req.params.id));
}

/** GET /organizer/events/new — O03 bước 1 (P5.03) */
async function newEventPage(req, res) {
  const options = await organizerService.getFormOptions();
  res.render('pages/organizer/event-form', { title: 'Tạo sự kiện', editor: null, step: 'info', ...options });
}

/** GET /organizer/events/:id/edit?step= — O03 form 4 bước (P5.03) */
async function editEventPage(req, res) {
  const [options, editor] = await Promise.all([
    organizerService.getFormOptions(),
    organizerService.getEditor(req.session.user.organizer_id, req.params.id).then(toForm),
  ]);
  const step = ['info', 'sessions', 'speakers', 'tickets'].includes(req.query.step) ? req.query.step : 'info';
  res.render('pages/organizer/event-form', { title: `Sửa: ${editor.event.title}`, editor, step, ...options });
}

/** POST /api/organizer/events — tạo nháp (bước 1) */
async function createEvent(req, res) {
  res.created(toForm(await organizerService.createEvent(req.session.user.organizer_id, req.body)));
}

/** PUT /api/organizer/events/:id — lưu một bước */
async function updateEvent(req, res) {
  res.ok(toForm(await organizerService.updateEvent(req.session.user.organizer_id, req.params.id, req.body)));
}

/** POST /api/organizer/events/:id/cover (multipart "cover") */
async function updateCover(req, res) {
  res.ok(await organizerService.updateCover(req.session.user.organizer_id, req.params.id, req.file));
}

/** GET /organizer/events/:id/speakers — O04 diễn giả + gắn vào phiên (P5.05) */
async function speakersPage(req, res) {
  const editor = toForm(await organizerService.getEditor(req.session.user.organizer_id, req.params.id));
  const speakers = await organizerService.listSpeakers(req.session.user.organizer_id);
  res.render('pages/organizer/speakers', { title: 'Diễn giả', editor, speakers });
}

const orgId = (req) => req.session.user.organizer_id;
const listSpeakersApi = async (req, res) => res.ok(await organizerService.listSpeakers(orgId(req)));
const createSpeakerApi = async (req, res) => res.created(await organizerService.createSpeaker(orgId(req), req.body));
const updateSpeakerApi = async (req, res) =>
  res.ok(await organizerService.updateSpeaker(orgId(req), req.params.id, req.body));
const deleteSpeakerApi = async (req, res) => res.ok(await organizerService.deleteSpeaker(orgId(req), req.params.id));
const speakerAvatarApi = async (req, res) =>
  res.ok(await organizerService.updateSpeakerAvatar(orgId(req), req.params.id, req.file));

/** GET /organizer/events/:id/attendees (?export=csv) — O05 (P5.06) */
async function attendeesPage(req, res) {
  const { q, ticket_type_id, checked, export: format } = req.query;
  const filters = {
    q: typeof q === 'string' ? q.trim() : '',
    ticket_type_id: ticket_type_id && !req.validationErrors?.ticket_type_id ? Number(ticket_type_id) : '',
    checked: typeof checked === 'string' ? checked : '',
  };
  const data = await organizerService.listAttendees(orgId(req), req.params.id, filters, getPaging(req.query, 20), {
    errors: req.validationErrors,
    exportCsv: format === 'csv',
  });
  if (data.csv) {
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="${data.filename}"`);
    return res.send(data.csv);
  }
  if (data.errors) res.status(400);
  return res.render('pages/organizer/attendees', { title: `Người đăng ký: ${data.event.title}`, filters, ...data });
}

/** GET /organizer/events/:id/checkin — O06 (P5.07) */
async function checkinPage(req, res) {
  const data = await organizerService.getCheckinInfo(orgId(req), req.params.id);
  res.render('pages/organizer/checkin', { title: `Check-in: ${data.event.title}`, ...data });
}

/** POST /api/organizer/checkin */
async function checkinApi(req, res) {
  const { event_id, qr_token, method = qr_token.length === 64 ? 'qr' : 'manual' } = req.body;
  res.ok(await organizerService.checkin(req.session.user.id, orgId(req), { event_id, qr_token, method }));
}

/** GET /organizer/events/:id/videos — O08 (P5.08) */
async function videosPage(req, res) {
  const data = await organizerService.listEventVideos(orgId(req), req.params.id);
  res.render('pages/organizer/videos', { title: `Video: ${data.event.title}`, ...data });
}
const createVideoApi = async (req, res) =>
  res.created(await organizerService.createVideo(orgId(req), req.params.id, req.body));
const updateVideoApi = async (req, res) =>
  res.ok(await organizerService.updateVideo(orgId(req), req.params.id, req.body));

/** GET /organizer/events/:id/documents — O09 (P5.09) */
async function documentsPage(req, res) {
  const data = await organizerService.listDocuments(orgId(req), req.params.id);
  res.render('pages/organizer/documents', { title: `Tài liệu: ${data.event.title}`, ...data });
}
/** GET /api/organizer/events/:id/documents — trạng thái để trang tự làm mới */
const listDocumentsApi = async (req, res) =>
  res.ok((await organizerService.listDocuments(orgId(req), req.params.id)).documents);
const uploadDocumentApi = async (req, res) =>
  res.created(await organizerService.uploadDocument(orgId(req), req.session.user.id, req.params.id, req.file));
const deleteDocumentApi = async (req, res) => res.ok(await organizerService.deleteDocument(orgId(req), req.params.id));

/** GET /organizer/events/:id/photos — O15 album ảnh kỷ niệm */
async function photosPage(req, res) {
  const data = await photosService.listForOrganizer(orgId(req), req.params.id);
  res.render('pages/organizer/photos', { title: `Ảnh: ${data.event.title}`, ...data });
}
/** GET /organizer/photos/import — nhập ảnh hàng loạt từ liên kết cho nhiều sự kiện (dữ liệu dán vào ô hoặc trong #hash) */
const photoImportPage = (req, res) => res.render('pages/organizer/photo-import', { title: 'Nhập ảnh hàng loạt' });
const uploadPhotoApi = async (req, res) =>
  res.created(await photosService.uploadPhoto(orgId(req), req.session.user.id, req.params.id, req.file, req.body));
const importPhotosApi = async (req, res) =>
  res.ok(
    await photosService.importFromUrls(orgId(req), req.session.user.id, req.params.id, req.body.urls, {
      setCover: req.body.set_cover === true,
    }),
  );
const deletePhotoApi = async (req, res) => res.ok(await photosService.deletePhoto(orgId(req), req.params.id));
const setCoverPhotoApi = async (req, res) => res.ok(await photosService.setCover(orgId(req), req.params.id));

/** GET /organizer/stats?event_id= — O11 (P5.11) */
async function statsPage(req, res) {
  if (req.validationErrors) {
    return res.status(400).render('pages/organizer/stats', {
      title: 'Thống kê',
      errors: req.validationErrors,
      events: [],
      event: null,
    });
  }
  const eventId = req.query.event_id ? Number(req.query.event_id) : null;
  const data = await organizerService.getStats(orgId(req), eventId);
  res.render('pages/organizer/stats', { title: 'Thống kê', ...data });
}

/** GET /organizer/events/:id/feedback?sentiment= — O12 (P5.12) */
async function feedbackPage(req, res) {
  if (req.validationErrors) {
    const event = await organizerService.getOwnEvent(orgId(req), req.params.id);
    return res.status(400).render('pages/organizer/feedback', {
      title: `Phản hồi: ${event.title}`,
      event,
      errors: req.validationErrors,
    });
  }
  const sentiment = env.ai.extras ? req.query.sentiment || '' : '';
  const data = await organizerService.listFeedback(orgId(req), req.params.id, sentiment, getPaging(req.query, 20));
  res.render('pages/organizer/feedback', { title: `Phản hồi: ${data.event.title}`, sentiment, ...data });
}

/** GET /api/organizer/events/:id/feedback?sentiment=&page= */
async function feedbackApi(req, res) {
  const { items, meta } = await organizerService.listFeedback(
    orgId(req),
    req.params.id,
    req.query.sentiment || '',
    getPaging(req.query, 20),
  );
  res.ok(items, meta);
}

/** GET /organizer/events/:id/announcements — O07 (P5.13) */
async function announcementsPage(req, res) {
  const data = await organizerService.getAnnouncementInfo(orgId(req), req.params.id);
  res.render('pages/organizer/announcements', { title: `Gửi thông báo: ${data.event.title}`, ...data });
}
const announcementApi = async (req, res) =>
  res.ok(await organizerService.sendAnnouncement(orgId(req), req.params.id, req.body));

/** GET /organizer/orders?event_id=&status= — O13 (P5.13) */
async function ordersPage(req, res) {
  if (req.validationErrors) {
    return res.status(400).render('pages/organizer/orders', {
      title: 'Đơn hàng',
      errors: req.validationErrors,
      filters: {},
      events: [],
      revenue: [],
    });
  }
  const filters = {
    event_id: req.query.event_id ? Number(req.query.event_id) : '',
    status: req.query.status || '',
  };
  const data = await organizerService.listOrders(orgId(req), filters, getPaging(req.query, 20));
  res.render('pages/organizer/orders', { title: 'Đơn hàng', filters, ...data });
}

/** GET/POST /organizer/profile — O14 (P5.13) */
async function renderProfile(req, res, extra = {}) {
  const profile = await organizerService.getProfile(orgId(req));
  res.render('pages/organizer/profile', { title: 'Hồ sơ ban tổ chức', profile, old: profile, errors: {}, ...extra });
}
const profilePage = (req, res) => renderProfile(req, res);
async function profileSubmit(req, res) {
  if (req.validationErrors) return renderProfile(req, res.status(400), { errors: req.validationErrors, old: req.body });
  await organizerService.updateProfile(orgId(req), req.body);
  req.flash('success', 'Đã lưu hồ sơ ban tổ chức.');
  return res.redirect('/organizer/profile');
}
const logoApi = async (req, res) => res.ok(await organizerService.updateLogo(orgId(req), req.file));

// ---- P5.10 Q&A ----
/** GET /organizer/events/:id/qa — danh sách phiên Q&A của sự kiện + mở phiên mới */
async function qaListPage(req, res) {
  const data = await organizerService.listQaSessions(orgId(req), req.params.id);
  res.render('pages/organizer/qa-list', { title: `Hỏi đáp: ${data.event.title}`, ...data });
}

/** GET /organizer/qa/:id — O10 màn hình MC */
async function qaMcPage(req, res) {
  const data = await organizerService.getQaMc(orgId(req), req.params.id);
  res.render('pages/organizer/qa-mc', { title: `MC: ${data.qa.title}`, ...data });
}

/** POST /api/organizer/qa-sessions */
async function createQaSession(req, res) {
  res.created(await organizerService.createQaSession(orgId(req), req.session.user.id, req.body));
}

/** POST /api/organizer/qa-sessions/:id/close */
async function closeQaSession(req, res) {
  res.ok(await organizerService.closeQaSession(orgId(req), req.params.id));
}

/** GET /api/organizer/qa-sessions/:id/questions — MC tải lại cả câu đã ẩn */
async function qaQuestions(req, res) {
  res.ok(await organizerService.listQaQuestions(orgId(req), req.params.id));
}

/** PUT /api/organizer/qa-questions/:id */
async function updateQaQuestion(req, res) {
  res.ok(await organizerService.updateQaQuestion(orgId(req), req.params.id, req.body.status));
}

// ---- P1.10/P5.04 (AI04): sinh poster. Mã băm ảnh vừa sinh giữ trong session để chỉ chọn được ảnh của mình. ----
const poster = require('../../ai/poster');

async function generatePosters(req, res) {
  const { hashes, ...out } = await poster.generatePosters(req.session.user.organizer_id, req.session.user.id, req.body);
  req.session.posterHashes = hashes;
  res.ok(out);
}

async function choosePoster(req, res) {
  const out = await poster.choosePoster(
    req.session.user.organizer_id,
    req.body.event_id,
    req.body.data_url,
    req.session.posterHashes || [],
  );
  req.session.posterHashes = [];
  res.ok(out);
}

module.exports = {
  generatePosters,
  choosePoster,
  qaListPage,
  qaMcPage,
  createQaSession,
  closeQaSession,
  qaQuestions,
  updateQaQuestion,
  announcementsPage,
  announcementApi,
  ordersPage,
  profilePage,
  profileSubmit,
  logoApi,
  feedbackPage,
  feedbackApi,
  statsPage,
  photosPage,
  photoImportPage,
  uploadPhotoApi,
  importPhotosApi,
  deletePhotoApi,
  setCoverPhotoApi,
  documentsPage,
  listDocumentsApi,
  uploadDocumentApi,
  deleteDocumentApi,
  videosPage,
  createVideoApi,
  updateVideoApi,
  checkinPage,
  checkinApi,
  attendeesPage,
  speakersPage,
  listSpeakersApi,
  createSpeakerApi,
  updateSpeakerApi,
  deleteSpeakerApi,
  speakerAvatarApi,
  videoSignature,
  dashboard,
  myEvents,
  submitEvent,
  newEventPage,
  editEventPage,
  createEvent,
  updateEvent,
  updateCover,
};
