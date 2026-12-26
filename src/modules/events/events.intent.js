// Đọc ý lọc nằm sẵn trong câu tìm: "workshop AI miễn phí cuối tuần" → từ khoá "workshop AI" + miễn phí + cuối tuần.
// Dùng ở events.search.js. Trả ngày dạng YYYY-MM-DD theo giờ Việt Nam của server.
const dayjs = require('dayjs');

const fmt = (d) => d.format('YYYY-MM-DD');

// (?<![\p{L}\p{N}]) … (?![\p{L}\p{N}]) thay cho \b vì \b không hiểu chữ có dấu.
const phrase = (alternatives) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{N}])`, 'iu');

/** Thứ Hai của tuần chứa ngày d (tuần Việt Nam bắt đầu từ thứ Hai). */
const monday = (d) => d.subtract((d.day() + 6) % 7, 'day').startOf('day');

const PRICE = [
  { re: phrase('miễn phí|mien phi|không mất phí|free'), value: 'free', label: 'Miễn phí' },
  { re: phrase('có phí|có thu phí|co phi|trả phí'), value: 'paid', label: 'Có phí' },
];
const MODE = [
  { re: phrase('trực tuyến|truc tuyen|online'), value: 'online', label: 'Trực tuyến' },
  { re: phrase('offline'), value: 'offline', label: 'Trực tiếp' },
];
const TIME = [
  { re: phrase('sắp diễn ra|sắp tới|sap toi|sap dien ra'), value: 'upcoming', label: 'Sắp diễn ra' },
  { re: phrase('đã diễn ra|đã qua|da dien ra'), value: 'past', label: 'Đã diễn ra' },
];
const WEEKDAYS = [
  ['chủ nhật|chu nhat', 'Chủ nhật', 6],
  ['thứ hai|thứ 2|thu 2', 'Thứ Hai', 0],
  ['thứ ba|thứ 3|thu 3', 'Thứ Ba', 1],
  ['thứ tư|thứ 4|thu 4', 'Thứ Tư', 2],
  ['thứ năm|thứ 5|thu 5', 'Thứ Năm', 3],
  ['thứ sáu|thứ 6|thu 6', 'Thứ Sáu', 4],
  ['thứ bảy|thứ 7|thu 7', 'Thứ Bảy', 5],
].map(([names, label, offset]) => ({
  // "sinh viên năm thứ 3" không phải thứ Ba.
  re: phrase(`(?<!(?:năm|nam)\\s)(?:${names})(?:\\s+(?:này|nay|tuần này))?`),
  label,
  // Ngày gần nhất tính từ hôm nay: hôm nay là thứ Năm thì "thứ ba" là thứ Ba tuần sau.
  of: (t) => {
    const day = monday(t).add(offset, 'day');
    const next = day.isBefore(t, 'day') ? day.add(7, 'day') : day;
    return [next, next];
  },
}));
const RANGES = [
  { re: phrase('hôm nay|hom nay|tối nay|toi nay'), label: 'Hôm nay', of: (t) => [t, t] },
  { re: phrase('ngày mai|ngay mai'), label: 'Ngày mai', of: (t) => [t.add(1, 'day'), t.add(1, 'day')] },
  {
    re: phrase('cuối tuần sau|cuoi tuan sau'),
    label: 'Cuối tuần sau',
    of: (t) => [monday(t).add(12, 'day'), monday(t).add(13, 'day')],
  },
  {
    re: phrase('cuối tuần này|cuoi tuan nay|cuối tuần|cuoi tuan'),
    label: 'Cuối tuần',
    of: (t) => [monday(t).add(5, 'day'), monday(t).add(6, 'day')],
  },
  { re: phrase('tuần này|tuan nay'), label: 'Tuần này', of: (t) => [monday(t), monday(t).add(6, 'day')] },
  {
    re: phrase('tuần sau|tuần tới|tuan sau|tuan toi'),
    label: 'Tuần sau',
    of: (t) => [monday(t).add(7, 'day'), monday(t).add(13, 'day')],
  },
  { re: phrase('tháng này|thang nay'), label: 'Tháng này', of: (t) => [t.startOf('month'), t.endOf('month')] },
  {
    re: phrase('tháng sau|tháng tới|thang sau|thang toi'),
    label: 'Tháng sau',
    of: (t) => [t.add(1, 'month').startOf('month'), t.add(1, 'month').endOf('month')],
  },
  ...WEEKDAYS,
];

/**
 * Tách ý lọc khỏi câu tìm. Bộ lọc người dùng tự chọn (filters) luôn thắng ý đoán được.
 * Trả { text, intent: { price, mode, time, from, to, year }, labels: [{ key, label }] }.
 */
function parseIntent(q, filters = {}, now = dayjs()) {
  let text = ` ${String(q || '').normalize('NFC')} `;
  const intent = {};
  const labels = [];
  const take = (re) => {
    if (!re.test(text)) return false;
    text = text.replace(re, ' ');
    return true;
  };
  const pick = (list, key) => {
    if (filters[key]) return;
    const hit = list.find((x) => take(x.re));
    if (hit) {
      intent[key] = hit.value;
      labels.push({ key, label: hit.label });
    }
  };
  pick(PRICE, 'price');
  if (filters.exactMode) {
    // AI02 đã chọn hình thức. Tách phần lặp lại khỏi từ khoá, không bỏ bộ lọc này khi nới điều kiện.
    for (const { re } of MODE) take(re);
    if (filters.exactMode === 'hybrid') take(phrase('hybrid'));
  } else {
    pick(MODE, 'mode');
  }
  pick(TIME, 'time');

  if (!filters.from && !filters.to) {
    const range = RANGES.find((x) => take(x.re));
    if (range) {
      const [from, to] = range.of(now);
      Object.assign(intent, { from: fmt(from), to: fmt(to) });
      labels.push({ key: 'range', label: range.label });
    } else {
      const month = text.match(
        /(?<![\p{L}\p{N}])(?:tháng|thang)\s+(1[0-2]|0?[1-9])(?:\s*(?:\/|năm|nam)?\s*(20\d{2}))?(?!\p{N})/iu,
      );
      if (month) {
        const y = Number(month[2] || now.year());
        const first = dayjs(`${y}-${String(month[1]).padStart(2, '0')}-01`);
        Object.assign(intent, { from: fmt(first), to: fmt(first.endOf('month')) });
        labels.push({ key: 'range', label: `Tháng ${Number(month[1])}/${y}` });
        text = text.replace(month[0], ' ');
      } else {
        const year = text.match(/(?<![\p{L}\p{N}/])(?:(?:năm|nam)\s+)?(20\d{2})(?![\p{L}\p{N}])/iu);
        if (year) {
          intent.year = Number(year[1]);
          labels.push({ key: 'year', label: `Năm ${year[1]}` });
          text = text.replace(year[0], ' ');
        }
      }
    }
  }
  return { text: text.replace(/\s+/g, ' ').trim(), intent, labels };
}

module.exports = { parseIntent };
