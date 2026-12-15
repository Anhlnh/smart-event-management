/* organizer-dashboard.js — trang O01 (P5.01): vẽ cột vé 7 ngày theo data-pct (CSP không cho style inline trong view). */
(function (document) {
  'use strict';
  document.querySelectorAll('.ss-bars-fill[data-pct]').forEach((el) => {
    const pct = Math.max(0, Math.min(100, Number(el.dataset.pct) || 0));
    el.style.height = `${pct}%`;
  });
})(document);
