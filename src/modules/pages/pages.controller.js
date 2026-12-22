const dayjs = require('dayjs');
const eventsService = require('../events/events.service');
const pagesService = require('./pages.service');

/** GET /healthz — kiểm tra server sống (dùng khi deploy). */
function health(req, res) {
  res.ok({ status: 'up' });
}

/** GET / — trang chủ C01 (F06): tường áp phích (nổi bật + sắp diễn ra), chủ đề, video mới. Chỉ sự kiện published. */
async function home(req, res) {
  const [featured, categories, videos] = await Promise.all([
    eventsService.listFeatured(6),
    eventsService.listCategoryCounts(),
    pagesService.listLatestVideos(req.session.user, 4),
  ]);
  // Ô lớn là sự kiện nổi bật nhất còn đăng ký được (chưa bắt đầu), 7 ô còn lại là các buổi gần nhất.
  const lead = featured.find((e) => dayjs(e.start_at).isAfter(dayjs())) || featured[0];
  const upcoming = await eventsService.listUpcoming(7, lead ? [lead.id] : []);
  const posters = lead ? [lead, ...upcoming] : upcoming;
  res.render('pages/home', { title: 'Trang chủ', posters, categories, videos });
}

/** GET /about — giới thiệu (C26). */
function about(req, res) {
  res.render('pages/static/about', { title: 'Giới thiệu' });
}

/** GET /faq — câu hỏi thường gặp lấy từ kho tri thức kb_documents (C26). */
async function faq(req, res) {
  const items = await pagesService.listFaq();
  res.render('pages/static/faq', { title: 'Câu hỏi thường gặp', items });
}

/** GET /policy — chính sách vé và bảo mật (C26). */
function policy(req, res) {
  res.render('pages/static/policy', { title: 'Chính sách vé và bảo mật' });
}

/** GET /dev/components — trang xem thử các partial dùng chung (P2.03). Chỉ mount khi NODE_ENV=development. */
async function devComponents(req, res) {
  const events = await eventsService.listFeatured(3);
  const sample = {
    id: 0,
    slug: 'mau',
    title: 'Workshop mẫu: Thiết kế giao diện với Bootstrap 5',
    cover_url: null,
    category: 'Công nghệ',
    mode: 'offline',
    venue: 'Hội trường E',
    start_at: '2026-12-19 18:00:00',
    end_at: '2026-12-19 20:00:00',
    price_from: 0,
    organizer_name: 'CLB Lập trình',
  };
  const videos = [
    {
      id: 1,
      title: 'Tổng kết workshop LLM',
      thumbnail_url: null,
      duration_seconds: 1520,
      event_title: 'Workshop LLM',
      visibility: 'public',
      can_watch: true,
    },
    {
      id: 2,
      title: 'Phiên hỏi đáp với diễn giả',
      thumbnail_url: null,
      duration_seconds: 3725,
      event_title: 'Hội thảo AI',
      visibility: 'attendees',
      can_watch: false,
    },
    {
      id: 3,
      title: 'Giới thiệu câu lạc bộ',
      thumbnail_url: null,
      duration_seconds: 245,
      event_title: 'Ngày hội CLB',
      visibility: 'paid',
      can_watch: false,
    },
  ];
  res.render('pages/dev/components', {
    title: 'Thành phần giao diện',
    events: events.length ? events : [sample],
    sample,
    videos,
    meta: { page: 6, limit: 12, total: 240, total_pages: 20 },
  });
}

module.exports = { health, home, about, faq, policy, devComponents };
