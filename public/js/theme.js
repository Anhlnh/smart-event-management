/* theme.js — chế độ sáng / tối / theo máy. Nạp ở <head> và chạy ngay (không defer) để trang không nháy màu khi mở.
   Lựa chọn lưu ở localStorage 'ss-theme' (light | dark | auto, mặc định auto) và đồng bộ giữa các tab.
   Nút bấm: <button data-theme-set="dark"> (partial components/theme-toggle.ejs).
   Đổi chế độ xong phát sự kiện 'ss:theme' trên document cho phần vẽ bằng canvas (biểu đồ) tô lại màu. */
(function (window, document) {
  'use strict';

  const KEY = 'ss-theme';
  const MODES = ['light', 'dark', 'auto'];
  const root = document.documentElement;
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
  let mode = 'auto';

  function readSaved() {
    try {
      const saved = window.localStorage.getItem(KEY);
      return MODES.includes(saved) ? saved : 'auto';
    } catch {
      return 'auto'; // trình duyệt chặn localStorage: theo máy
    }
  }

  const resolve = () => (mode === 'auto' ? (systemDark.matches ? 'dark' : 'light') : mode);

  function syncButtons() {
    document.querySelectorAll('[data-theme-set]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.themeSet === mode));
    });
  }

  function apply() {
    const next = resolve();
    if (root.getAttribute('data-bs-theme') === next) return;
    root.setAttribute('data-bs-theme', next);
    document.dispatchEvent(new CustomEvent('ss:theme', { detail: { theme: next } }));
  }

  // Chỉ bật chuyển màu mượt trong lúc đổi chế độ, để không làm chậm hiệu ứng khác của trang.
  let fadeTimer;
  function applySmooth() {
    root.classList.add('ss-theme-fade');
    apply();
    window.clearTimeout(fadeTimer);
    fadeTimer = window.setTimeout(() => root.classList.remove('ss-theme-fade'), 400);
  }

  mode = readSaved();
  apply();

  document.addEventListener('DOMContentLoaded', syncButtons);
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-theme-set]');
    if (!btn || !MODES.includes(btn.dataset.themeSet)) return;
    mode = btn.dataset.themeSet;
    try {
      window.localStorage.setItem(KEY, mode);
    } catch {
      // Không lưu được thì vẫn đổi cho lần xem này.
    }
    applySmooth();
    syncButtons();
  });
  systemDark.addEventListener('change', () => {
    if (mode === 'auto') applySmooth();
  });
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    mode = readSaved();
    applySmooth();
    syncButtons();
  });
})(window, document);
