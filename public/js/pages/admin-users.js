/* admin-users.js — A04 (P6.08): khoá / mở khoá tài khoản. */
(function ($) {
  'use strict';
  $(document).on('click', '[data-lock-toggle]', async function () {
    const btn = this;
    const action = btn.dataset.lockToggle;
    const $row = $(btn).closest('[data-user-id]');
    const name = $row.data('userName');
    if (action === 'lock') {
      const ok = await ui.confirm(`Khoá tài khoản "${name}"? Người này sẽ bị đăng xuất khỏi mọi thiết bị.`, {
        title: 'Khoá tài khoản',
        okText: 'Khoá',
        danger: true,
      });
      if (!ok) return;
    }
    ui.setLoading(btn, true);
    try {
      await api.post(`/api/admin/users/${$row.data('userId')}/${action}`);
      const locked = action === 'lock';
      $row
        .find('[data-lock-badge]')
        .attr('class', `ss-badge ${locked ? 'ss-badge-danger' : 'ss-badge-success'}`)
        .text(locked ? 'Đã khoá' : 'Hoạt động');
      ui.setLoading(btn, false);
      btn.dataset.lockToggle = locked ? 'unlock' : 'lock';
      btn.className = `btn btn-sm ${locked ? 'btn-outline-success' : 'btn-outline-danger'}`;
      btn.textContent = locked ? 'Mở khoá' : 'Khoá';
      ui.toast(locked ? 'Đã khoá tài khoản.' : 'Đã mở khoá tài khoản.', 'success');
    } catch (err) {
      ui.setLoading(btn, false);
      ui.toast(err.message, 'error');
    }
  });
})(jQuery);
