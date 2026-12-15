/* organizer-profile.js — trang O14 (P5.13): tải logo ban tổ chức. */
(function ($) {
  'use strict';
  $('[data-logo-upload]').on('change', async function () {
    const file = this.files[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('logo', file);
    try {
      const res = await api.upload('/api/organizer/profile/logo', fd);
      $('#logoPreview').attr('src', res.data.logo_url);
      ui.toast('Đã cập nhật logo.', 'success');
    } catch (err) {
      ui.toast(err.message, 'error');
    }
    this.value = '';
  });
})(jQuery);
