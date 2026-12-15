/* layout.js — JS dùng chung cho khung trang (P2.02), nạp ở partial scripts cho mọi trang.
   - Chuông thông báo: đọc số chưa đọc từ GET /api/notifications (P4.11). API chưa có hoặc lỗi thì ẩn chấm đỏ, không báo lỗi.
     P6.06 gọi window.ssLayout.setUnread(n) khi nhận socket "notification:new".
   - Đóng menu offcanvas khi bấm một link trong đó (trên điện thoại). */
(function (window, document) {
  'use strict';

  const countEl = document.querySelector('[data-notif-count]');
  const bellEl = document.querySelector('[data-notif-bell]');

  function setUnread(n) {
    if (!countEl || !bellEl) return;
    const value = Math.max(0, Number(n) || 0);
    countEl.textContent = value > 99 ? '99+' : String(value);
    countEl.classList.toggle('d-none', value === 0);
    bellEl.setAttribute('aria-label', value ? `Thông báo, ${value} chưa đọc` : 'Thông báo');
  }

  async function loadUnread() {
    if (!bellEl || !window.api) return;
    try {
      const res = await window.api.get('/api/notifications', { limit: 50 });
      const list = Array.isArray(res) ? res : res.data || [];
      setUnread(list.filter((n) => !n.is_read).length);
    } catch {
      setUnread(0); // API chưa sẵn sàng: giữ chuông trơn
    }
  }

  document.addEventListener('click', (e) => {
    const link = e.target.closest('.offcanvas.show a[href]');
    if (!link || !window.bootstrap) return;
    const canvas = link.closest('.offcanvas');
    const inst = window.bootstrap.Offcanvas.getInstance(canvas);
    if (inst) inst.hide();
  });

  loadUnread();
  window.ssLayout = { setUnread, loadUnread };
})(window, document);
