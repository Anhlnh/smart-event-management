// Màu và ảnh bìa mặc định theo danh mục sự kiện. Dùng trong view qua topicClass(), coverOf() (middlewares/locals.js).
// Nhận tên hoặc slug danh mục vì EventCard chỉ có tên. Danh mục admin tự thêm được gán một màu cố định theo tên.
const TOPICS = ['tech', 'start', 'skill', 'culture', 'acad', 'career', 'volunteer', 'union'];

const BY_SLUG = [
  ['cong-nghe', 'tech'],
  ['khoi-nghiep', 'start'],
  ['ky-nang', 'skill'],
  ['van-hoa', 'culture'],
  ['the-thao', 'culture'],
  ['hoc-thuat', 'acad'],
  ['tuyen-dung', 'career'],
  ['nghe-nghiep', 'career'],
  ['tinh-nguyen', 'volunteer'],
  ['doan', 'union'],
];

const toSlug = (v) =>
  String(v || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** Khoá màu của danh mục: tech | start | skill | culture | acad | career | volunteer | union. */
function topicOf(category) {
  const slug = toSlug(category);
  if (!slug) return 'tech';
  const known = BY_SLUG.find(([prefix]) => slug.startsWith(prefix));
  if (known) return known[1];
  const sum = [...slug].reduce((n, ch) => n + ch.charCodeAt(0), 0);
  return TOPICS[sum % TOPICS.length];
}

const topicClass = (category) => `ss-topic-${topicOf(category)}`;

// Mỗi danh mục có 3 hình ở public/img/covers: <khoá>.svg, <khoá>-2.svg, <khoá>-3.svg.
// Tên sự kiện gợi ý rõ nội dung thì chọn đúng hình (giải bóng đá không dùng hình cắm trại), còn lại chia đều theo id.
const COVER_HINTS = [
  ['culture', /bong-da|league|co-vua|the-thao/, 1],
  ['culture', /nhac|acoustic|trien-lam|show/, 2],
  ['culture', /trai|ky-phuc/, 3],
  ['tech', /chatbot|ngon-ngu/, 1],
  ['tech', /wecode|ucpc|lap-trinh|giao-dien/, 2],
  ['tech', /hoc-may|thi-giac|devops|phan-mem|hackathon/, 3],
  ['skill', /thuyet-trinh/, 3],
  ['career', /cv|phong-van/, 2],
  ['start', /demo-day|khoi-nghiep/, 2],
];

/** Ảnh bìa của sự kiện; chưa có thì dùng hình minh hoạ theo danh mục. */
function coverOf(event) {
  if (event.cover_url) return event.cover_url;
  const topic = topicOf(event.category);
  const title = toSlug(event.title);
  const hint = COVER_HINTS.find(([t, words]) => t === topic && words.test(title));
  const n = hint ? hint[2] : (Number(event.id || 0) % 3) + 1;
  return `/img/covers/${topic}${n > 1 ? `-${n}` : ''}.svg`;
}

module.exports = { TOPICS, topicOf, topicClass, coverOf };
