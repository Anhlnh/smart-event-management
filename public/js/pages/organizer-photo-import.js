/* organizer-photo-import.js — nhập ảnh hàng loạt (O15). Đọc JSON từ ô nhập hoặc từ #hash của đường dẫn, kiểm tra sơ bộ,
   rồi gọi API nhập theo từng sự kiện, mỗi lần tối đa 20 liên kết. Server kiểm tra lại quyền, host ảnh và trùng lặp. */
(function ($) {
  'use strict';
  if (!document.getElementById('photoImportPage')) return;
  const $data = $('#bulkData');
  const $summary = $('#bulkSummary');
  const $log = $('#bulkLog');

  // Dữ liệu trong #hash: đưa vào ô rồi xoá khỏi thanh địa chỉ (không lưu vào lịch sử trình duyệt).
  if (window.location.hash.length > 1) {
    try {
      $data.val(decodeURIComponent(window.location.hash.slice(1)));
    } catch {
      ui.toast('Dữ liệu trong đường dẫn không đọc được.', 'error');
    }
    history.replaceState(null, '', window.location.pathname);
  }

  function parse() {
    const raw = $data.val().trim();
    if (!raw) return { items: [], error: 'Chưa có dữ liệu.' };
    let items;
    try {
      items = JSON.parse(raw);
    } catch {
      return { items: [], error: 'JSON không hợp lệ.' };
    }
    if (!Array.isArray(items)) return { items: [], error: 'Dữ liệu phải là một mảng.' };
    items = items
      .filter((it) => it && Number.isInteger(it.event_id) && Array.isArray(it.urls))
      .map((it) => ({
        event_id: it.event_id,
        urls: it.urls.filter((u) => typeof u === 'string' && u.startsWith('https://')),
        set_cover: it.set_cover !== false,
        label: typeof it.label === 'string' ? it.label : '',
      }))
      .filter((it) => it.urls.length);
    return { items };
  }

  function refresh() {
    const { items, error } = parse();
    const total = items.reduce((n, it) => n + it.urls.length, 0);
    $summary.text(error || `${items.length} sự kiện, ${total} ảnh.`);
  }
  $data.on('input', refresh);
  refresh();

  function logLine(text, cls) {
    return $('<li class="small py-1 border-bottom"></li>')
      .addClass(cls || '')
      .text(text)
      .appendTo($log);
  }

  $('#bulkForm').on('submit', async function (e) {
    e.preventDefault();
    const { items, error } = parse();
    if (error || !items.length) return ui.toast(error || 'Không có ảnh để nhập.', 'error');
    const btn = this.querySelector('[type="submit"]');
    ui.setLoading(btn, true);
    $log.empty();
    let added = 0;
    let failed = 0;
    for (const it of items) {
      const $line = logLine(`#${it.event_id} ${it.label} — đang nhập ${it.urls.length} ảnh…`);
      let a = 0;
      let d = 0;
      let f = 0;
      try {
        for (let i = 0; i < it.urls.length; i += 20) {
          const res = await api.post(`/api/organizer/events/${it.event_id}/photos/import`, {
            urls: it.urls.slice(i, i + 20),
            set_cover: it.set_cover,
          });
          a += res.added.length;
          d += res.duplicates;
          f += res.failed.length;
        }
        $line
          .text(`#${it.event_id} ${it.label} — thêm ${a}, trùng ${d}, lỗi ${f}`)
          .addClass(f ? 'text-warning' : 'text-success');
      } catch (err) {
        f += it.urls.length;
        $line.text(`#${it.event_id} ${it.label} — ${err.message}`).addClass('text-danger');
      }
      added += a;
      failed += f;
    }
    ui.setLoading(btn, false);
    logLine(`Xong: thêm ${added} ảnh, ${failed} liên kết lỗi.`, 'fw-semibold');
    ui.toast(`Đã nhập ${added} ảnh.`, failed ? 'info' : 'success');
    return undefined;
  });
})(jQuery);
