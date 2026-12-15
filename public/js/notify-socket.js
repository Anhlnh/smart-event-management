/* notify-socket.js — nạp cho người đã đăng nhập (partial scripts). Nghe "notification:new" ở phòng user:<id>
   (server tự cho socket vào phòng theo session, docs/API_CONTRACT.md mục 6): hiện toast + cập nhật số trên chuông.
   Không có Socket.IO (server tắt socket, mạng chặn) thì thôi, chuông vẫn đọc số qua API khi tải trang. */
(function (window) {
  'use strict';
  if (typeof window.io !== 'function') return;
  const socket = window.io({ transports: ['websocket', 'polling'] });

  socket.on('notification:new', (n) => {
    if (window.ui && n && n.title) window.ui.toast(n.title, 'info');
    // Đọc lại số chưa đọc từ server (đã gồm thông báo vừa tới) để không lệch khi mở nhiều tab.
    if (window.ssLayout) window.ssLayout.loadUnread();
  });

  window.ssNotifySocket = socket;
})(window);
