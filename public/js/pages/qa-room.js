/* qa-room.js — C27 hỏi đáp trực tiếp (P6.07). Socket.IO: qa:join (ack), qa:ask (ack), qa:vote (ack),
   nhận qa:questions (toàn bộ danh sách) và qa:status. Khách: tên hiển thị nhớ trong localStorage.
   Chữ từ người dùng chèn bằng textContent. */
(function ($, window, document) {
  'use strict';
  const root = document.querySelector('[data-qa-room]');
  if (!root) return;
  const code = root.dataset.code;
  const NAME_KEY = 'ssQaName';
  const $list = $('[data-qa-list]');
  const $retry = $('[data-qa-error] [data-action="retry"]');
  const form = document.querySelector('[data-qa-form]');
  const nameInput = document.getElementById('qaName');
  const content = document.getElementById('qaContent');
  const STATUS_LABEL = { pinned: 'Đang ghim', answered: 'Đã trả lời' };
  const qaId = Number(root.dataset.qaId);
  const submit = form.querySelector('[type=submit]');
  const pendingVotes = new Set();
  const voted = new Set();
  let version = 0;
  let statusVersion = 0;
  let joining = false;
  let ready = false;
  let sending = false;
  let loaded = false;

  const socket =
    window.ssNotifySocket ||
    (typeof window.io === 'function' ? window.io({ transports: ['websocket', 'polling'] }) : null);
  if (!socket) {
    $('[data-qa-conn]').text('Không thể kết nối');
    $('[data-qa-loading]').prop('hidden', true);
    $('[data-qa-error]').prop('hidden', false);
    $retry.on('click', () => window.location.reload());
    return;
  }

  function canSend() {
    return ready && !form.hidden && socket.connected;
  }

  function updateVote(btn) {
    const id = Number(btn.dataset.vote);
    const liked = voted.has(id);
    btn.disabled = !canSend() || liked || pendingVotes.has(id);
    btn.classList.toggle('btn-primary', liked);
    btn.classList.toggle('btn-outline-primary', !liked);
    btn.setAttribute('aria-pressed', String(liked));
  }

  function updateControls() {
    submit.disabled = sending || !canSend();
    root.querySelectorAll('[data-vote]').forEach(updateVote);
  }

  function el(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function render(questions) {
    loaded = true;
    $('[data-qa-loading]').prop('hidden', true);
    $('[data-qa-empty]').prop('hidden', questions.length > 0);
    $('[data-qa-total]').text(questions.length ? `(${questions.length})` : '');
    const items = questions.map((q) => {
      const li = el(
        'li',
        `ss-panel ss-qa-item mb-2${q.status === 'pinned' ? ' is-pinned' : ''}${q.status === 'answered' ? ' is-answered' : ''}`,
      );
      const btn = el('button', 'btn btn-sm ss-qa-vote');
      btn.type = 'button';
      btn.dataset.vote = q.id;
      updateVote(btn);
      btn.setAttribute('aria-label', `Thích câu hỏi, hiện có ${q.vote_count} lượt`);
      const icon = el('i', 'bi bi-hand-thumbs-up');
      icon.setAttribute('aria-hidden', 'true');
      btn.append(icon, el('span', 'd-block', String(q.vote_count)));
      const body = el('div', 'flex-grow-1');
      if (STATUS_LABEL[q.status]) {
        body.append(
          el(
            'span',
            `ss-badge ${q.status === 'pinned' ? 'ss-badge-warning' : 'ss-badge-success'} mb-1`,
            STATUS_LABEL[q.status],
          ),
        );
      }
      body.append(el('p', 'mb-1 ss-qa-text', q.content), el('span', 'small text-secondary ss-qa-text', q.display_name));
      li.append(btn, body);
      return li;
    });
    $list.empty().append(items);
  }

  function emit(event, payload) {
    return new Promise((resolve, reject) => {
      socket.timeout(8000).emit(event, payload, (err, res) => {
        if (err) return reject(new Error('Máy chủ không phản hồi, thử lại.'));
        if (res && res.ok === false) return reject(Object.assign(new Error(res.error.message), res.error));
        resolve(res);
      });
    });
  }

  async function join() {
    if (joining) return;
    joining = true;
    const current = version;
    const previousStatus = statusVersion;
    ready = false;
    updateControls();
    $('[data-qa-error]').prop('hidden', true);
    $('[data-qa-conn]').text('Đang kết nối…');
    try {
      const res = await emit('qa:join', { code });
      if (version !== current) return;
      if (res?.qa_session_id !== qaId || !['open', 'closed'].includes(res.status)) {
        throw new Error('Không thể vào đúng phiên hỏi đáp. Hãy tải lại trang.');
      }
      // Cùng kết nối có thể đã xác nhận thêm lượt thích trong lúc chờ danh sách.
      for (const id of res.voted || []) voted.add(id);
      ready = true;
      // Trong lúc chờ xác nhận, phòng có thể đã nhận thông báo đóng của MC.
      if (statusVersion === previousStatus) setOpen(res.status === 'open');
      updateControls();
      $('[data-qa-conn]').text('Trực tiếp');
    } catch (err) {
      if (version !== current) return;
      $('[data-qa-conn]').text('Không thể vào phiên');
      $('[data-qa-loading]').prop('hidden', true);
      $('[data-qa-error]').prop('hidden', false).find('p.text-secondary').text(err.message);
    } finally {
      if (version === current) joining = false;
    }
  }

  function setOpen(open) {
    $('[data-qa-closed]').prop('hidden', open);
    $(form).prop('hidden', !open);
  }

  function disconnect() {
    version++;
    joining = false;
    ready = false;
    pendingVotes.clear();
    voted.clear();
    updateControls();
    $('[data-qa-conn]').text('Mất kết nối, đang thử lại…');
  }

  // Khi quay lại từ tab nền hoặc bộ nhớ đệm, socket có thể vẫn kết nối nhưng đã lỡ thông báo.
  function resume() {
    if (document.hidden) return;
    if (socket.connected) return join();
    socket.connect();
  }

  document.addEventListener('visibilitychange', resume);
  window.addEventListener('pageshow', (event) => event.persisted && resume());
  window.addEventListener('offline', disconnect);
  window.addEventListener('online', resume);
  $retry.on('click', resume);
  socket.on('connect', join);
  socket.on('disconnect', disconnect);
  socket.on('qa:questions', (p) => render(p.questions || []));
  socket.on('qa:status', (p) => {
    if (!['open', 'closed'].includes(p?.status)) return;
    statusVersion++;
    setOpen(p.status === 'open');
    updateControls();
    if (p.status !== 'open') ui.toast('Phiên hỏi đáp đã đóng.', 'info');
  });
  if (socket.connected) join();

  // Một số trình duyệt trên điện thoại chặn lưu trữ. Hỏi đáp vẫn hoạt động khi không nhớ được tên.
  function guestName(value) {
    if (!nameInput) return;
    try {
      if (value === undefined) nameInput.value = window.localStorage.getItem(NAME_KEY) || '';
      else window.localStorage.setItem(NAME_KEY, value);
    } catch {
      // Giữ tên người dùng đã nhập trong biểu mẫu hiện tại.
    }
  }
  guestName();
  $(content).on('input', () => $('[data-qa-count]').text(content.value.length));

  $(form).on('submit', async (e) => {
    e.preventDefault();
    if (!canSend() || sending) return;
    $(form).find('.is-invalid').removeClass('is-invalid');
    const current = version;
    const draft = content.value;
    const payload = { qa_session_id: qaId, content: draft.trim() };
    if (nameInput) payload.display_name = nameInput.value.trim();
    sending = true;
    ui.setLoading(submit, true);
    try {
      await emit('qa:ask', payload);
      if (current !== version) return;
      guestName(payload.display_name);
      if (content.value === draft) content.value = '';
      $('[data-qa-count]').text(content.value.length);
      ui.toast('Đã gửi câu hỏi.', 'success');
    } catch (err) {
      if (current !== version) return;
      (err.details || []).forEach((d) => {
        $(form).find(`[name="${d.field}"]`).addClass('is-invalid');
        $(form).find(`[data-error-for="${d.field}"]`).text(d.message);
      });
      ui.toast(err.message, 'error');
    } finally {
      sending = false;
      ui.setLoading(submit, false);
      updateControls();
    }
  });

  $list.on('click', '[data-vote]', async function () {
    const id = Number(this.dataset.vote);
    if (!canSend() || voted.has(id) || pendingVotes.has(id)) return;
    const current = version;
    pendingVotes.add(id);
    updateVote(this);
    try {
      await emit('qa:vote', { question_id: id });
      if (version === current) voted.add(id);
    } catch (err) {
      if (version === current) ui.toast(err.message, 'error');
    } finally {
      if (version === current) {
        pendingVotes.delete(id);
        updateControls();
      }
    }
  });

  setTimeout(() => {
    if (!loaded && socket.connected && !$('[data-qa-error]').is(':visible')) $('[data-qa-conn]').text('Kết nối chậm…');
  }, 5000);
})(jQuery, window, document);
