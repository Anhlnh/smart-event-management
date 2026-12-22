/* organizer-photos.js — trang O15: tải ảnh (nhiều ảnh, gửi lần lượt), nhập từ liên kết, xoá, đặt làm ảnh bìa. */
(function ($) {
  'use strict';
  const page = document.getElementById('photosPage');
  if (!page) return;
  const eventId = page.dataset.eventId;
  const MAX = 2 * 1024 * 1024;

  $('#photoUploadForm').on('submit', async function (e) {
    e.preventDefault();
    const files = [...this.elements.file.files];
    if (!files.length) return ui.toast('Chọn ít nhất một ảnh.', 'error');
    const tooBig = files.filter((f) => f.size > MAX);
    if (tooBig.length) return ui.toast(`${tooBig.length} ảnh lớn hơn 2 MB, hãy giảm kích thước rồi thử lại.`, 'error');
    const btn = this.querySelector('[type="submit"]');
    ui.setLoading(btn, true);
    let ok = 0;
    for (const file of files) {
      const fd = new FormData();
      fd.append('file', file);
      try {
        await api.upload(`/api/organizer/events/${eventId}/photos`, fd);
        ok += 1;
      } catch (err) {
        ui.toast(`${file.name}: ${err.message}`, 'error');
      }
    }
    if (ok) window.location.reload();
    else ui.setLoading(btn, false);
    return undefined;
  });

  $('#photoImportForm').on('submit', async function (e) {
    e.preventDefault();
    const urls = this.elements.urls.value
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!urls.length) return ui.toast('Dán ít nhất một liên kết ảnh.', 'error');
    if (urls.length > 20) return ui.toast('Mỗi lần tối đa 20 liên kết.', 'error');
    const btn = this.querySelector('[type="submit"]');
    ui.setLoading(btn, true);
    try {
      const res = await api.post(`/api/organizer/events/${eventId}/photos/import`, {
        urls,
        set_cover: this.elements.set_cover.checked,
      });
      const parts = [`Đã thêm ${res.added.length} ảnh`];
      if (res.duplicates) parts.push(`${res.duplicates} ảnh trùng`);
      if (res.failed.length) parts.push(`${res.failed.length} liên kết lỗi`);
      ui.toast(parts.join(', ') + '.', res.failed.length ? 'info' : 'success');
      if (res.added.length) setTimeout(() => window.location.reload(), 800);
      else ui.setLoading(btn, false);
    } catch (err) {
      ui.toast(err.message, 'error');
      ui.setLoading(btn, false);
    }
    return undefined;
  });

  $(document).on('click', '[data-photo-delete]', async function () {
    const ok = await ui.confirm('Xoá ảnh này khỏi album?', { title: 'Xoá ảnh', okText: 'Xoá', danger: true });
    if (!ok) return;
    try {
      await api.del(`/api/organizer/photos/${this.dataset.photoDelete}`);
      window.location.reload();
    } catch (err) {
      ui.toast(err.message, 'error');
    }
  });

  $(document).on('click', '[data-photo-cover]', async function () {
    try {
      await api.post(`/api/organizer/photos/${this.dataset.photoCover}/cover`, {});
      window.location.reload();
    } catch (err) {
      ui.toast(err.message, 'error');
    }
  });
})(jQuery);
