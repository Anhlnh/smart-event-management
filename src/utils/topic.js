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

/** Ảnh bìa của sự kiện; chưa có thì dùng hình minh hoạ theo danh mục. */
const coverOf = (event) => event.cover_url || `/img/covers/${topicOf(event.category)}.svg`;

module.exports = { TOPICS, topicOf, topicClass, coverOf };
