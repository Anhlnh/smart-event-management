/* organizer-documents.js — trang O09 (P5.09): tải tài liệu, tự làm mới trạng thái khi còn tài liệu đang xử lý, xoá. */
(function ($) {
  'use strict';
  const page = document.getElementById('docsPage');
  if (!page) return;
  const eventId = page.dataset.eventId;
  const statuses = JSON.parse(page.dataset.statuses);
  const refresh = document.getElementById('docRefresh');
  const MAX = 10 * 1024 * 1024;

  $('#docForm').on('submit', async function (e) {
    e.preventDefault();
    const btn = this.querySelector('[type="submit"]');
    if (btn.disabled) return;
    const file = this.elements.file.files[0];
    if (!file) return ui.toast('Chọn tệp PDF hoặc DOCX.', 'error');
    if (!file.size) return ui.toast('Tệp trống. Hãy chọn tệp khác.', 'error');
    if (file.size > MAX) return ui.toast('Tệp vượt quá 10 MB.', 'error');
    const fd = new FormData();
    fd.append('file', file);
    this.elements.file.disabled = true;
    ui.setLoading(btn, true);
    try {
      await api.upload(`/api/organizer/events/${eventId}/documents`, fd);
      window.location.reload();
    } catch (err) {
      this.elements.file.disabled = false;
      ui.toast(err.message, 'error');
      ui.setLoading(btn, false);
    }
    return undefined;
  });

  function removeRow(row) {
    row.remove();
    if (!page.querySelector('[data-doc-id]')) document.getElementById('docsEmpty').hidden = false;
    if (!page.querySelector('[data-status="processing"]')) refresh.hidden = true;
  }

  $(document).on('click', '[data-doc-delete]', async function () {
    const ok = await ui.confirm('Xoá tài liệu này? Trợ lý sẽ không còn dùng nội dung của nó.', {
      title: 'Xoá tài liệu',
      okText: 'Xoá',
      danger: true,
    });
    if (!ok || this.disabled || !this.isConnected) return;
    this.disabled = true;
    try {
      await api.del(`/api/organizer/documents/${this.dataset.docDelete}`);
      removeRow(this.closest('[data-doc-id]'));
    } catch (err) {
      this.disabled = false;
      ui.toast(err.message, 'error');
    }
  });

  function updateRow(row, doc) {
    if (!doc) return removeRow(row);
    if (!['ready', 'failed'].includes(doc.status)) return;
    const badge = row.querySelector('[data-doc-badge]');
    const meta = row.querySelector('[data-doc-meta]');
    row.dataset.status = doc.status;
    badge.className = 'ss-badge ' + statuses[doc.status].badge;
    badge.textContent = statuses[doc.status].label;
    if (doc.status === 'failed') {
      meta.classList.add('text-danger');
      meta.textContent = doc.error_message || 'Không xử lý được tài liệu.';
    } else {
      const pages = doc.page_count ? `${doc.page_count} trang · ` : '';
      meta.textContent = `${pages}${doc.chunk_count} đoạn đã lập chỉ mục`;
    }
  }

  // Không tải lại toàn trang khi xử lý xong tài liệu cũ vì có thể ngắt lượt tải mới.
  async function poll() {
    const pending = page.querySelectorAll('[data-doc-id][data-status="processing"]');
    if (!pending.length) return;
    try {
      const res = await api.get(`/api/organizer/events/${eventId}/documents`);
      const byId = new Map(res.map((d) => [String(d.id), d]));
      refresh.hidden = true;
      for (const row of pending) {
        if (row.isConnected) updateRow(row, byId.get(row.dataset.docId));
      }
    } catch {
      refresh.hidden = !page.querySelector('[data-status="processing"]');
    }
    if (page.querySelector('[data-status="processing"]')) setTimeout(poll, 4000);
  }
  if (page.querySelector('[data-status="processing"]')) setTimeout(poll, 4000);
})(jQuery);
