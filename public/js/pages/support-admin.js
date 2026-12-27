/* support-admin.js — A07 (P6.05): nhận yêu cầu hỗ trợ real-time, nhận phiên, nhắn tin, đóng phiên.
   Dùng socket chung window.ssNotifySocket (notify-socket.js). Chữ từ người dùng chèn bằng textContent. */
(function ($, window, document) {
  'use strict';
  const root = document.querySelector('[data-support-admin]');
  const socket = window.ssNotifySocket;
  if (!root) return;
  const me = Number(root.dataset.me);
  const STATUS = {
    waiting: ['Đang chờ', 'ss-badge-warning'],
    connected: ['Đang hỗ trợ', 'ss-badge-success'],
    closed: ['Đã đóng', 'ss-badge-dark'],
  };
  const $list = $('[data-support-list]');
  const log = root.querySelector('[data-chat-log]');
  const $form = $('[data-chat-form]');
  const input = document.getElementById('supInput');
  let current = null; // phiên đang mở: { id, status, staff_id, staff_name, user, messages }
  let loading = null;
  const drafts = new Map();
  const shown = new Set();

  function el(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function time(s) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  }
  function bubble(m, target) {
    if (!target && m.id) {
      // Lịch sử HTTP và tin Socket.IO có thể cùng chứa một tin, theo cả hai thứ tự.
      if (shown.has(m.id)) return;
      shown.add(m.id);
    }
    const role = m.sender === 'system' ? 'system' : m.sender === 'staff' || m.sender === 'agent' ? 'user' : 'bot';
    const row = el('div', `ss-chat-msg ss-chat-msg-${role}`);
    if (role === 'system') row.append(el('span', 'ss-chat-note', m.content));
    else {
      row.append(el('div', 'ss-chat-bubble', m.content));
      row.append(
        el('span', 'small text-secondary', `${m.sender === 'agent' ? 'Trợ lý AI · ' : ''}${time(m.created_at)}`),
      );
    }
    (target || log).append(row);
    if (!target) log.scrollTop = log.scrollHeight;
  }

  function emit(event, payload) {
    return new Promise((resolve, reject) => {
      if (!socket || !socket.connected) return reject(new Error('Mất kết nối real-time, hãy tải lại trang.'));
      socket.timeout(8000).emit(event, payload, (err, res) => {
        if (err) return reject(new Error('Máy chủ không phản hồi, thử lại.'));
        if (!res || !res.ok) return reject(new Error((res && res.error && res.error.message) || 'Có lỗi xảy ra'));
        resolve(res.data);
      });
    });
  }

  function setItemStatus(id, status, staffName) {
    const $item = $list.find(`[data-session-id="${id}"]`);
    const [label, badge] = STATUS[status] || STATUS.waiting;
    $item.find('[data-session-status]').attr('class', `ss-badge ${badge}`).text(label);
    if (staffName) $item.find('.small').last().text(`vừa xong · ${staffName}`);
  }

  function renderControls() {
    const s = current;
    const mine = s && s.status === 'connected' && s.staff_id === me;
    $('[data-chat-accept]').prop('hidden', !s || s.status !== 'waiting');
    $('[data-chat-close]').prop('hidden', !s || s.status === 'closed');
    $form.prop('hidden', !mine);
    const [label] = s ? STATUS[s.status] : [''];
    $('[data-chat-sub]').text(s ? `${s.user.email} · ${label}${s.staff_name ? ` · ${s.staff_name}` : ''}` : '');
  }

  async function open(id) {
    // Mỗi lần chọn tạo một yêu cầu riêng, kể cả khi quay lại cùng người trong lúc tải.
    const request = { id, messages: [], status: null };
    loading = request;
    if (current && input.value) drafts.set(current.id, input.value);
    input.value = '';
    current = null;
    renderControls();
    $('[data-chat-title]').text('Hỗ trợ');
    root.querySelector('[data-chat-history]').hidden = true;
    $list.find('.ss-support-item').removeClass('active');
    $list.find(`[data-session-id="${id}"]`).addClass('active');
    log.replaceChildren(el('p', 'small text-secondary', 'Đang tải…'));
    try {
      const s = await api.get(`/api/support/sessions/${id}`);
      if (loading !== request) return;
      if (request.status === 'connected' && s.status === 'waiting') return open(id);
      if (request.status === 'closed') s.status = 'closed';
      current = s;
      if (s.status === 'connected' && s.staff_id === me) input.value = drafts.get(id) || '';
      drafts.delete(id);
      $('[data-chat-title]').text(s.user.full_name);
      log.replaceChildren();
      shown.clear();
      s.messages.forEach((m) => bubble(m));
      request.messages.forEach((m) => bubble(m));
      const hist = root.querySelector('[data-chat-history-log]');
      hist.replaceChildren();
      s.agent_history.forEach((m) => bubble(m, hist));
      root.querySelector('[data-chat-history]').hidden = !s.agent_history.length;
      renderControls();
    } catch (err) {
      if (loading !== request) return;
      log.replaceChildren(el('p', 'text-danger small', err.message));
    } finally {
      if (loading === request) loading = null;
    }
  }

  $list.on('click', '[data-session-id]', function () {
    open(Number(this.dataset.sessionId));
  });

  $('[data-chat-accept]').on('click', async function () {
    if (!current) return;
    const target = current;
    ui.setLoading(this, true);
    try {
      await emit('support:accept', { support_session_id: target.id });
      if (current === target && target.status === 'waiting') await open(target.id);
    } catch (err) {
      ui.toast(err.message, 'error');
    } finally {
      ui.setLoading(this, false);
    }
  });

  $('[data-chat-close]').on('click', async function () {
    if (!current) return;
    const target = current;
    const ok = await ui.confirm('Đóng phiên hỗ trợ này?', { title: 'Đóng phiên', okText: 'Đóng phiên', danger: true });
    if (!ok || current !== target || target.status === 'closed') return;
    try {
      await emit('support:close', { support_session_id: target.id });
    } catch (err) {
      ui.toast(err.message, 'error');
    }
  });

  $form.on('submit', async (e) => {
    e.preventDefault();
    const content = input.value.trim();
    if (!content || !current || current.status !== 'connected' || current.staff_id !== me) return;
    const id = current.id;
    input.value = '';
    try {
      await emit('support:message', { support_session_id: id, content });
    } catch (err) {
      if (current?.id === id) {
        if (!input.value && current.status === 'connected') input.value = content;
      } else if (!drafts.has(id)) drafts.set(id, content);
      ui.toast(err.message, 'error');
    }
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      $form.trigger('submit');
    }
  });

  if (!socket) {
    ui.toast('Không kết nối được real-time, hãy tải lại trang.', 'error');
    return;
  }

  socket.on('connect', () => {
    const id = current?.id || loading?.id;
    if (id) open(id);
  });

  socket.on('support:requested', (p) => {
    $('[data-support-empty]').prop('hidden', true);
    const btn = el('button', 'ss-support-item');
    btn.type = 'button';
    btn.dataset.sessionId = p.support_session_id;
    const head = el('span', 'd-flex justify-content-between gap-2 mb-1');
    const badge = el('span', 'ss-badge ss-badge-warning', 'Đang chờ');
    badge.dataset.sessionStatus = '';
    head.append(el('span', 'fw-semibold text-truncate', p.user.full_name), badge);
    const last = el('span', 'd-block small text-secondary text-truncate', 'Yêu cầu gặp nhân viên');
    last.dataset.sessionLast = '';
    btn.append(head, last, el('span', 'd-block small text-secondary', 'vừa xong'));
    $list.prepend(btn);
    ui.toast(`${p.user.full_name} cần hỗ trợ`, 'info');
  });

  socket.on('support:updated', (p) => {
    setItemStatus(p.support_session_id, p.status, p.staff_name);
    if (loading?.id === p.support_session_id) loading.status = p.status;
    if (current && current.id === p.support_session_id && p.status !== current.status) open(current.id);
  });

  socket.on('support:message', (m) => {
    $list.find(`[data-session-id="${m.support_session_id}"] [data-session-last]`).text(m.content);
    if (loading?.id === m.support_session_id) loading.messages.push(m);
    if (current && current.id === m.support_session_id) bubble(m);
  });

  socket.on('support:closed', (p) => {
    setItemStatus(p.support_session_id, 'closed');
    if (loading?.id === p.support_session_id) loading.status = 'closed';
    drafts.delete(p.support_session_id);
    if (current && current.id === p.support_session_id) {
      input.value = '';
      current.status = 'closed';
      bubble({ sender: 'system', content: 'Phiên hỗ trợ đã đóng.' });
      renderControls();
    }
  });
})(jQuery, window, document);
