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
  let syncVersion = 0;
  let pendingMessages = null;

  function show(m) {
    const st = state();
    if (!st.support || m.support_session_id !== st.support.id || m.id <= st.support.last_id) return;
    st.support.last_id = m.id;
    const role = m.sender === 'user' ? 'user' : m.sender === 'system' ? 'system' : 'bot';
    chat.push({ role, text: m.content });
  }

  function flushMessages() {
    const pending = pendingMessages;
    pendingMessages = null;
    pending?.forEach(show);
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

  function detach() {
    flushMessages();
    const st = state();
    const previous = st.support;
    st.support = null;
    chat.setSupportSender(null);
    if (!previous) return;
    chat.setStatus(IDLE_STATUS);
    chat.push({ role: 'system', text: 'Phiên hỗ trợ đã kết thúc. Bạn có thể tiếp tục hỏi trợ lý.' });
  }

  async function sync() {
    const version = ++syncVersion;
    // Đọc lịch sử trước để tin trực tiếp không đẩy last_id vượt qua các tin chưa hiển thị.
    pendingMessages ??= [];
    let timer;
    try {
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Quá thời gian tải phiên hỗ trợ')), 8000);
      });
      const current = await Promise.race([window.api.get('/api/support/current'), timeout]);
      if (version !== syncVersion) return;
      if (current && current.status !== 'closed') attach(current);
      else detach();
    } catch {
      if (version !== syncVersion) return;
      // Nếu còn mã phiên trong bộ nhớ, chỉ gửi tới nhân viên. Máy chủ kiểm tra lại quyền và trạng thái.
      chat.setSupportSender(state().support ? sendToStaff : null);
      if (state().support) chat.setStatus('Chưa đồng bộ được tin nhắn hỗ trợ');
    } finally {
      clearTimeout(timer);
      if (version === syncVersion) flushMessages();
    }
  }

  document.addEventListener('ss:support-requested', ({ detail }) => {
    // POST đã xác nhận mã phiên. Chuyển người nhận ngay, không chờ tải lịch sử mới chuyển.
    if (detail?.support_session_id) {
      attach({ id: detail.support_session_id, status: detail.status, messages: [] });
    }
    sync();
  });
  if (socket) {
    socket.on('support:accepted', sync);
    socket.on('support:message', (message) => {
      if (pendingMessages) pendingMessages.push(message);
      else show(message);
    });
    socket.on('support:closed', ({ support_session_id: id }) => {
      if (!state().support) return sync();
      if (state().support.id !== id) return;
      syncVersion++; // Bỏ phản hồi GET đang chờ để không nối lại phiên đã đóng.
      detach();
    });
    socket.on('connect', () => {
      if (state().support) sync(); // kết nối lại: lấy tin bị lỡ
    });
  }
  sync();
})(window, document);
