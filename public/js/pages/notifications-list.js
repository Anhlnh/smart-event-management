/* C16 — bấm thông báo chưa đọc: đánh dấu đã đọc rồi mới mở link; nút đánh dấu tất cả đã đọc. */
$(function () {
  'use strict';
  const setUnread = (n) => {
    $('[data-unread-count]').text(n);
    $('[data-read-all]').prop('disabled', n === 0);
    if (window.ssLayout) window.ssLayout.setUnread(n);
  };

  $('[data-notif-list]').on('click', 'a[data-notif-id]', async function (e) {
    const $a = $(this);
    if ($a.data('read') === 1 || $a.data('read') === '1') return; // đã đọc: mở link luôn
    e.preventDefault();
    try {
      const res = await api.post('/api/notifications/read', { ids: [Number($a.data('notif-id'))] });
      setUnread(res.unread);
    } catch {
      // Không đánh dấu được vẫn mở link: thông báo vẫn còn chưa đọc, không mất gì.
    }
    window.location.href = $a.attr('href');
  });

  $('[data-read-all]').on('click', async function () {
    ui.setLoading(this, true);
    try {
      const res = await api.post('/api/notifications/read', {});
      setUnread(res.unread);
      $('.ss-notif-unread')
        .removeClass('ss-notif-unread')
        .attr('data-read', '1')
        .data('read', 1)
        .find('.fw-semibold')
        .removeClass('fw-semibold');
      $('[data-notif-list] .visually-hidden').remove();
      ui.toast('Đã đánh dấu tất cả là đã đọc', 'success');
    } catch (err) {
      ui.toast(err.message, 'error');
    } finally {
      ui.setLoading(this, false);
      setTimeout(() => $(this).prop('disabled', $('[data-unread-count]').text() === '0'), 0);
    }
  });
});
