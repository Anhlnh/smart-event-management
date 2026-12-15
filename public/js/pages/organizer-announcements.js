/* organizer-announcements.js — trang O07 (P5.13): chọn nhóm nhận, xác nhận rồi gửi email thông báo. */
(function ($) {
  'use strict';
  const page = document.getElementById('announcePage');
  if (!page) return;
  const form = document.getElementById('announceForm');
  const $tt = $(form).find('[data-tt-select]');
  $(form).on('change', '[name="audience"]', () =>
    $tt.toggleClass('d-none', form.elements.audience.value !== 'ticket_type'),
  );

  $(form).on('submit', async (e) => {
    e.preventDefault();
    $(form).find('.is-invalid').removeClass('is-invalid');
    const data = Object.fromEntries(new FormData(form).entries());
    if (data.audience !== 'ticket_type') delete data.ticket_type_id;
    const ok = await ui.confirm('Gửi email này tới nhóm người nhận đã chọn? Không thể thu hồi sau khi gửi.', {
      title: 'Gửi thông báo',
      okText: 'Gửi',
    });
    if (!ok) return;
    const btn = form.querySelector('[type="submit"]');
    ui.setLoading(btn, true);
    try {
      const res = await api.post(`/api/organizer/events/${page.dataset.eventId}/announcements`, data);
      ui.toast(`Đã xếp ${res.data.queued} email vào hàng gửi.`, 'success');
      form.reset();
      $tt.addClass('d-none');
    } catch (err) {
      (err.details || []).forEach((d) => {
        $(form).find(`[name="${d.field}"]`).addClass('is-invalid');
        $(form).find(`[data-error-for="${d.field}"]`).text(d.message);
      });
      ui.toast(err.message, 'error');
    } finally {
      ui.setLoading(btn, false);
    }
  });
})(jQuery);
