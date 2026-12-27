/* ui.js — tiện ích giao diện dùng chung (Bootstrap 5).
   ui.toast('Đã lưu', 'success' | 'error' | 'info');
   ui.toastNext('Đã đăng ký', 'success') — hiện ở trang kế tiếp; gọi ngay trước khi chuyển hoặc tải lại trang.
   if (await ui.confirm('Huỷ vé này?', { okText: 'Huỷ vé', danger: true })) { … }
   ui.setLoading(buttonEl, true) — khoá nút và hiện spinner khi đang gửi. */
(function (window, document) {
  'use strict';

  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = String(text);
    return div.innerHTML;
  }

  function toastContainer() {
    let el = document.getElementById('ssToasts');
    if (!el) {
      el = document.createElement('div');
      el.id = 'ssToasts';
      el.className = 'toast-container position-fixed bottom-0 end-0 p-3';
      document.body.appendChild(el);
    }
    return el;
  }

  function toast(message, type = 'info') {
    const cls =
      { success: 'text-bg-success', error: 'text-bg-danger', info: 'text-bg-primary' }[type] || 'text-bg-primary';
    const el = document.createElement('div');
    el.className = `toast align-items-center border-0 ${cls}`;
    el.setAttribute('role', 'status');
    el.innerHTML =
      `<div class="d-flex"><div class="toast-body">${escapeHtml(message)}</div>` +
      '<button type="button" class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast" aria-label="Đóng"></button></div>';
    toastContainer().appendChild(el);
    const t = new window.bootstrap.Toast(el, { delay: 4000 });
    el.addEventListener('hidden.bs.toast', () => el.remove());
    t.show();
  }

  const NEXT_KEY = 'sems-toast-next';
  /** Thông báo cho trang sau: toast() gọi ngay trước khi chuyển trang sẽ mất cùng trang cũ. */
  function toastNext(message, type = 'info') {
    try {
      window.sessionStorage.setItem(NEXT_KEY, JSON.stringify({ message, type }));
    } catch {
      // Trình duyệt chặn sessionStorage: trang sau vẫn hiện đúng dữ liệu, chỉ thiếu thông báo.
    }
  }
  function showPendingToast() {
    try {
      const saved = window.sessionStorage.getItem(NEXT_KEY);
      if (!saved) return;
      window.sessionStorage.removeItem(NEXT_KEY);
      const { message, type } = JSON.parse(saved);
      toast(message, type);
    } catch {
      // Dữ liệu hỏng hoặc bị chặn: bỏ qua.
    }
  }

  function confirm(message, { title = 'Xác nhận', okText = 'Đồng ý', cancelText = 'Huỷ', danger = false } = {}) {
    return new Promise((resolve) => {
      const el = document.createElement('div');
      el.className = 'modal fade';
      el.tabIndex = -1;
      el.innerHTML = `
        <div class="modal-dialog modal-dialog-centered"><div class="modal-content">
          <div class="modal-header"><h5 class="modal-title">${escapeHtml(title)}</h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Đóng"></button></div>
          <div class="modal-body">${escapeHtml(message)}</div>
          <div class="modal-footer">
            <button type="button" class="btn btn-light" data-bs-dismiss="modal">${escapeHtml(cancelText)}</button>
            <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok>${escapeHtml(okText)}</button>
          </div></div></div>`;
      document.body.appendChild(el);
      const modal = new window.bootstrap.Modal(el);
      let answered = false;
      el.querySelector('[data-ok]').addEventListener('click', () => {
        answered = true;
        modal.hide();
      });
      el.addEventListener('hidden.bs.modal', () => {
        el.remove();
        resolve(answered);
      });
      modal.show();
    });
  }

  function setLoading(button, loading) {
    if (!button) return;
    if (loading) {
      button.dataset.originalHtml = button.innerHTML;
      button.disabled = true;
      button.innerHTML = '<span class="spinner-border spinner-border-sm" aria-hidden="true"></span> Đang xử lý';
    } else {
      button.disabled = false;
      if (button.dataset.originalHtml) button.innerHTML = button.dataset.originalHtml;
    }
  }

  window.ui = { toast, toastNext, confirm, setLoading, escapeHtml };
  showPendingToast();
})(window, document);
