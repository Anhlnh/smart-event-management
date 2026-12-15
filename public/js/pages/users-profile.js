/* C23 — đổi ảnh đại diện: chọn ảnh → kiểm tra phía trình duyệt → POST /api/me/avatar (multipart, field "avatar").
   Server kiểm tra lại định dạng và kích thước (≤ 2 MB). */
$(function () {
  'use strict';
  const $input = $('[data-avatar-input]');
  if (!$input.length) return;
  const TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  const MAX = 2 * 1024 * 1024;

  $input.on('change', async function () {
    const file = this.files && this.files[0];
    this.value = '';
    if (!file) return;
    if (!TYPES.includes(file.type)) return ui.toast('Chỉ nhận ảnh JPG, PNG hoặc WebP', 'error');
    if (file.size > MAX) return ui.toast('Ảnh tối đa 2 MB', 'error');

    const $label = $(`label[for="${this.id}"]`);
    ui.setLoading($label[0], true);
    const form = new FormData();
    form.append('avatar', file);
    try {
      const res = await api.upload('/api/me/avatar', form);
      $('[data-avatar-img]').attr('src', res.avatar_url).removeClass('d-none');
      $('[data-avatar-initials]').addClass('d-none');
      ui.toast('Đã cập nhật ảnh đại diện', 'success');
    } catch (err) {
      ui.toast(err.message, 'error');
    } finally {
      ui.setLoading($label[0], false);
    }
  });
});
