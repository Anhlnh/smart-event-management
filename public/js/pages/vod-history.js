/* vod-history.js — trang C14 (P3.08): vẽ thanh tiến độ theo data-width (CSP không cho style inline trong view). */
(function (document) {
  'use strict';
  document.querySelectorAll('.ss-history-bar-fill[data-width]').forEach((el) => {
    const pct = Math.max(0, Math.min(100, Number(el.dataset.width) || 0));
    el.style.width = `${pct}%`;
  });
})(document);
