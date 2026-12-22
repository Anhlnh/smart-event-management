// Dựng lưới lịch theo tuần (bắt đầu từ thứ Hai) cho trang C02 dạng tờ lịch. Hàm thuần, không đụng DB hay req/res.
const dayjs = require('dayjs');

const DATE = 'YYYY-MM-DD';
const WEEKS = 3;

/** Ngày thứ Hai của tuần chứa `date` (YYYY-MM-DD); bỏ trống → tuần này. */
function weekStart(date) {
  const d = date ? dayjs(date) : dayjs();
  return d.subtract((d.day() + 6) % 7, 'day').format(DATE);
}

/** Khoảng ngày của tờ lịch: ngày đầu, ngày cuối, và ngày đầu của tờ trước / tờ sau. */
function calendarRange(week) {
  const from = weekStart(week);
  const start = dayjs(from);
  return {
    from,
    to: start.add(WEEKS * 7 - 1, 'day').format(DATE),
    prev: start.subtract(WEEKS * 7, 'day').format(DATE),
    next: start.add(WEEKS * 7, 'day').format(DATE),
    is_current: from === weekStart(),
  };
}

/** Xếp sự kiện (có start_at) vào từng ngày. Trả { days: [{ date, is_today, is_past, events }], selected }. */
function buildCalendar(events, range) {
  const today = dayjs().format(DATE);
  const byDate = new Map();
  for (const e of events) {
    const key = String(e.start_at).slice(0, 10);
    if (!byDate.has(key)) byDate.set(key, []);
    byDate.get(key).push(e);
  }
  const days = Array.from({ length: WEEKS * 7 }, (_, i) => {
    const date = dayjs(range.from).add(i, 'day').format(DATE);
    return { date, is_today: date === today, is_past: date < today, events: byDate.get(date) || [] };
  });
  // Mở sẵn ngày gần nhất từ hôm nay trở đi; tờ lịch đã qua thì mở ngày có sự kiện cuối cùng.
  const busy = days.filter((d) => d.events.length > 0);
  const selected = busy.find((d) => !d.is_past) || busy[busy.length - 1];
  return { days, selected: selected ? selected.date : null };
}

module.exports = { calendarRange, buildCalendar };
