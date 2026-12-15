/* support-chat.js — chat với nhân viên hỗ trợ trong khung chat nổi (P6.05, nối với P2.04 qua window.ssChat).
   Nạp cho người đã đăng nhập, sau notify-socket.js (dùng chung socket window.ssNotifySocket).
   - Tải trang: GET /api/support/current để khôi phục phiên đang mở (tin mới hơn lần trước thì hiện thêm).
   - "Gặp nhân viên" (sự kiện DOM ss:support-requested) → đồng bộ lại, chuyển khung chat sang chế độ nhân viên.
   - Socket: support:accepted, support:message, support:closed (docs/API_CONTRACT.md mục 6). */
(function (window, document) {
  'use strict';
  const chat = window.ssChat;
  const socket = window.ssNotifySocket;
  if (!chat || !window.api) return;

  const IDLE_STATUS = 'Hỏi về sự kiện, vé và lịch';
  const state = () => chat.getState();

  function show(m) {
    const st = state();
    if (!st.support || m.support_session_id !== st.support.id || m.id <= st.support.last_id) return;
    st.support.last_id = m.id;
    const role = m.sender === 'user' ? 'user' : m.sender === 'system' ? 'system' : 'bot';
    chat.push({ role, text: m.content });
  }

  function sendToStaff(content) {
    return new Promise((resolve, reject) => {
      const st = state();
      if (!socket || !socket.connected) return reject(new Error('Mất kết nối, hãy tải lại trang rồi thử lại.'));
      socket.timeout(8000).emit('support:message', { support_session_id: st.support.id, content }, (err, res) => {
        if (err) return reject(new Error('Máy chủ không phản hồi, thử lại.'));
        if (!res || !res.ok)
          return reject(new Error((res && res.error && res.error.message) || 'Chưa gửi được tin nhắn.'));
        resolve(res.data);
      });
    });
  }

  function attach(s) {
    const st = state();
    if (!st.support || st.support.id !== s.id) st.support = { id: s.id, last_id: 0 };
    chat.setSupportSender(sendToStaff);
    chat.setStatus(
      s.status === 'connected' ? `Đã kết nối với ${s.staff_name || 'nhân viên'}` : 'Đang chờ nhân viên nhận…',
    );
    s.messages.forEach((m) => show({ ...m, support_session_id: s.id }));
    chat.save();
  }

  function detach(note) {
    const st = state();
    if (!st.support) return;
    st.support = null;
    chat.setSupportSender(null);
    chat.setStatus(IDLE_STATUS);
    if (note) chat.push({ role: 'system', text: note });
    chat.save();
  }

  async function sync() {
    try {
      const current = await window.api.get('/api/support/current'); // api.get trả thẳng data (null nếu không có phiên)
      if (current) attach(current);
      else detach(state().support ? 'Phiên hỗ trợ đã kết thúc. Bạn có thể tiếp tục hỏi trợ lý.' : null);
    } catch {
      /* lỗi mạng: giữ nguyên trạng thái */
    }
  }

  document.addEventListener('ss:support-requested', sync);
  if (socket) {
    socket.on('support:accepted', sync);
    socket.on('support:message', show);
    socket.on('support:closed', sync);
    socket.on('connect', () => {
      if (state().support) sync(); // kết nối lại: lấy tin bị lỡ
    });
  }
  sync();
})(window, document);
