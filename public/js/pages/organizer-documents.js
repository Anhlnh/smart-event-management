/* organizer-documents.js — trang O09 (P5.09): tải tài liệu, tự làm mới trạng thái khi còn tài liệu đang xử lý, xoá. */
(function ($) {
  'use strict';
  const page = document.getElementById('docsPage');
  if (!page) return;
  const eventId = page.dataset.eventId;
  const MAX = 10 * 1024 * 1024;

  $('#docForm').on('submit', async function (e) {
    e.preventDefault();
    const file = this.elements.file.files[0];
    if (!file) return ui.toast('Chọn tệp PDF hoặc DOCX.', 'error');
    if (file.size > MAX) return ui.toast('Tệp vượt quá 10 MB.', 'error');
    const btn = this.querySelector('[type="submit"]');
    const fd = new FormData();
    fd.append('file', file);
    ui.setLoading(btn, true);
    try {
      await api.upload(`/api/organizer/events/${eventId}/documents`, fd);
      window.location.reload();
    } catch (err) {
      ui.toast(err.message, 'error');
      ui.setLoading(btn, false);
    }
    return undefined;
  });

  $(document).on('click', '[data-doc-delete]', async function () {
    const ok = await ui.confirm('Xoá tài liệu này? Trợ lý sẽ không còn dùng nội dung của nó.', {
      title: 'Xoá tài liệu',
      okText: 'Xoá',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.del(`/api/organizer/documents/${this.dataset.docDelete}`);
      window.location.reload();
    } catch (err) {
      ui.toast(err.message, 'error');
    }
  });

  // Còn tài liệu 'processing' thì hỏi lại mỗi 4 giây; có thay đổi trạng thái thì tải lại trang
  async function poll() {
    if (!document.querySelector('[data-status="processing"]')) return;
    try {
      const res = await api.get(`/api/organizer/events/${eventId}/documents`);
      const changed = res.data.some((d) => {
        const el = document.querySelector(`[data-doc-id="${d.id}"]`);
        return el && el.dataset.status !== d.status;
      });
      if (changed) {
        window.location.reload();
        return;
      }
    } catch {
      // Lỗi mạng tạm thời: thử lại ở lượt sau
    }
    setTimeout(poll, 4000);
  }
  setTimeout(poll, 4000);
})(jQuery);
