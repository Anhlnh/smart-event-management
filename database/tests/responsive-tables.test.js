// P2.06 — kiểm tra nhãn và thao tác của cùng một bản ghi ở cả bố cục bảng và điện thoại.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const ejs = require('ejs');

const customer = { id: 7, full_name: 'Nguyễn <An>', email: 'an@example.org' };
const cases = [
  ['admin/users', { me: 1, users: [{ ...customer, role: 'attendee' }] }, 'Trạng thái', 'data-lock-toggle="lock"'],
  ['admin/categories', { categories: [{ name: 'Thể thao', event_count: 0 }] }, 'Thao tác', 'data-crud-delete'],
  [
    'admin/ai-logs',
    { today: {}, features: [], logs: [{ status: 'error', error_message: 'Chờ quá lâu' }] },
    'Trạng thái',
    'Chờ quá lâu',
  ],
  [
    'organizer/attendees',
    { event: {}, summary: {}, ticketTypes: [], items: [{ ...customer, status: 'refund_pending' }] },
    'Check-in',
    'Chờ hoàn tiền',
  ],
  [
    'organizer/orders',
    { events: [], revenue: [], revenueTotal: 0, items: [{ ...customer, status: 'paid', total_amount: 1234567890 }] },
    'Số tiền',
    '1234567890 ₫',
  ],
];

for (const [page, data, label, content] of cases) {
  test(`${page} giữ đủ nhãn và nội dung khi xếp từng dòng trên điện thoại`, () => {
    const template = readFileSync(path.join(__dirname, '../../views/pages', `${page}.ejs`), 'utf8');
    const html = ejs.render(template, {
      include: () => '',
      title: 'Kiểm thử',
      filters: {},
      meta: { limit: 12, total: 1 },
      fmtDate: () => '28/12/2026',
      fmtDateTime: () => '09:00 28/12/2026',
      fmtMoney: (amount) => `${amount} ₫`,
      ...data,
    });
    assert.match(html, /<table class="[^"]*ss-record-table/);
    const headers = html.match(/<th scope="col"/g);
    const cells = html.match(/<td\b[^>]*>/g);
    assert.equal(cells.length, headers.length);
    for (const cell of cells) assert.match(cell, /data-label="[^"]+"/);
    assert.ok(html.includes(`data-label="${label}"`));
    assert.ok(html.includes(content));
    if (data.users || data.items) {
      assert.ok(html.includes('Nguyễn &lt;An&gt;'));
      assert.ok(!html.includes(customer.full_name));
    }
  });
}
