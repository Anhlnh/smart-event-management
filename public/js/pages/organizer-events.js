/* organizer-events.js — trang O02 (P5.02): nút Gửi duyệt (draft/rejected → pending). */
(function ($) {
  'use strict';
  $(document).on('click', '[data-submit-event]', async function () {
    const btn = this;
    const id = btn.dataset.submitEvent;
    const ok = await ui.confirm('Gửi sự kiện này cho quản trị viên duyệt? Trong lúc chờ duyệt bạn vẫn sửa được.', {
      title: 'Gửi duyệt',
      okText: 'Gửi duyệt',
    });
    if (!ok) return;
    ui.setLoading(btn, true);
    try {
      await api.post(`/api/organizer/events/${id}/submit`);
      const $item = $(btn).closest('[data-event-id]');
      $item.find('[data-status-badge]').attr('class', 'ss-badge ss-badge-warning').text('Chờ duyệt');
      $item.find('.text-danger').remove();
      $(btn).remove();
      ui.toast('Đã gửi duyệt. Bạn sẽ nhận thông báo khi có kết quả.', 'success');
    } catch (err) {
      ui.setLoading(btn, false);
      const extra = (err.details || []).map((d) => d.message).join('; ');
      ui.toast(extra ? `${err.message}: ${extra}` : err.message, 'error');
    }
  });
})(jQuery);
