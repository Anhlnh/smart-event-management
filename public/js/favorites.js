/* favorites.js — nút tim trên thẻ sự kiện (F11, P3.08). Nạp ở partial scripts nên có trên mọi trang.
   Nút: <button data-favorite="<event id>" aria-pressed="true|false">. Bấm → POST hoặc DELETE /api/favorites/:id.
   Khách chưa đăng nhập → chuyển tới /login. Mọi nút cùng sự kiện trên trang được cập nhật cùng lúc.
   Trang /me/favorites (có [data-favorites-page]) ẩn thẻ vừa bỏ thích. */
(function (window, document) {
  'use strict';

  function setState(id, on) {
    document.querySelectorAll(`[data-favorite="${CSS.escape(String(id))}"]`).forEach((btn) => {
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      const name = btn.getAttribute('aria-label').replace(/^[^:]*:\s*/, '');
      btn.setAttribute('aria-label', `${on ? 'Bỏ yêu thích' : 'Thêm vào yêu thích'}: ${name}`);
      const icon = btn.querySelector('.bi');
      if (icon) icon.className = `bi ${on ? 'bi-heart-fill' : 'bi-heart'}`;
    });
  }

  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-favorite]');
    if (!btn || !window.api) return;
    e.preventDefault();
    if (btn.dataset.busy) return;
    const id = btn.dataset.favorite;
    const on = btn.getAttribute('aria-pressed') !== 'true';
    btn.dataset.busy = '1';
    setState(id, on); // cập nhật ngay, lỗi thì trả lại
    try {
      const url = `/api/favorites/${encodeURIComponent(id)}`;
      const res = on ? await window.api.post(url) : await window.api.del(url);
      setState(id, res.favorited);
      window.ui.toast(res.favorited ? 'Đã thêm vào yêu thích' : 'Đã bỏ khỏi yêu thích', 'success');
      const page = document.querySelector('[data-favorites-page]');
      if (page && !res.favorited) {
        const col = btn.closest('[data-favorite-item]');
        if (col) col.remove();
        if (!page.querySelector('[data-favorite-item]')) window.location.reload();
      }
    } catch (err) {
      setState(id, !on);
      if (err.code === 'UNAUTHORIZED') window.location.href = '/login';
      else window.ui.toast(err.message, 'error');
    } finally {
      delete btn.dataset.busy;
    }
  });
})(window, document);
