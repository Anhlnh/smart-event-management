/* admin-reports.js — A06 (P6.09): ẩn hoặc giữ bình luận bị báo cáo. */
(function ($) {
  'use strict';
  $(document).on('click', '[data-moderate]', async function () {
    const btn = this;
    const action = btn.dataset.moderate;
    const $item = $(btn).closest('[data-comment-id]');
    if (action === 'hide') {
      const ok = await ui.confirm('Ẩn bình luận này khỏi trang video?', {
        title: 'Ẩn bình luận',
        okText: 'Ẩn',
        danger: true,
      });
      if (!ok) return;
    }
    ui.setLoading(btn, true);
    try {
      await api.post(`/api/admin/comments/${$item.data('commentId')}/moderate`, { action });
      $item.remove();
      ui.toast(action === 'hide' ? 'Đã ẩn bình luận.' : 'Đã giữ bình luận.', 'success');
      if (!$('[data-comment-id]').length) window.location.reload();
    } catch (err) {
      ui.setLoading(btn, false);
      ui.toast(err.message, 'error');
    }
  });
})(jQuery);
