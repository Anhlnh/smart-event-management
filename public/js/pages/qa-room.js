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
  const form = document.querySelector('[data-qa-form]');
  const nameInput = document.getElementById('qaName');
  const content = document.getElementById('qaContent');
  const STATUS_LABEL = { pinned: 'Đang ghim', answered: 'Đã trả lời' };
  let qaId = null;
  let voted = new Set();
  let loaded = false;

  const socket =
    window.ssNotifySocket ||
    (typeof window.io === 'function' ? window.io({ transports: ['websocket', 'polling'] }) : null);
  if (!socket) {
    $('[data-qa-loading]').prop('hidden', true);
    $('[data-qa-error]').prop('hidden', false);
    return;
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
    $('[data-qa-error]').prop('hidden', true);
    $('[data-qa-empty]').prop('hidden', questions.length > 0);
    $('[data-qa-total]').text(questions.length ? `(${questions.length})` : '');
    const items = questions.map((q) => {
      const li = el(
        'li',
        `ss-panel ss-qa-item mb-2${q.status === 'pinned' ? ' is-pinned' : ''}${q.status === 'answered' ? ' is-answered' : ''}`,
      );
      const btn = el('button', `btn btn-sm ss-qa-vote ${voted.has(q.id) ? 'btn-primary' : 'btn-outline-primary'}`);
      btn.type = 'button';
      btn.dataset.vote = q.id;
      btn.disabled = voted.has(q.id);
      btn.setAttribute('aria-label', `Thích câu hỏi, hiện có ${q.vote_count} lượt`);
      const icon = el('i', 'bi bi-hand-thumbs-up');
      icon.setAttribute('aria-hidden', 'true');
      btn.append(icon, el('span', 'd-block', String(q.vote_count)));
      const body = el('div', 'flex-grow-1 min-w-0');
      if (STATUS_LABEL[q.status]) {
        body.append(
          el(
            'span',
            `ss-badge ${q.status === 'pinned' ? 'ss-badge-warning' : 'ss-badge-success'} mb-1`,
            STATUS_LABEL[q.status],
          ),
        );
      }
      body.append(el('p', 'mb-1 ss-qa-text', q.content), el('span', 'small text-secondary', q.display_name));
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
    try {
      const res = await emit('qa:join', { code });
      qaId = res.qa_session_id;
      voted = new Set(res.voted || []);
      setOpen(res.status === 'open');
      $('[data-qa-conn]').text('Trực tiếp');
    } catch (err) {
      $('[data-qa-loading]').prop('hidden', true);
      $('[data-qa-error]').prop('hidden', false).find('p').text(err.message);
    }
  }

  function setOpen(open) {
    $('[data-qa-closed]').prop('hidden', open);
    $(form).prop('hidden', !open);
  }

  socket.on('connect', join);
  if (socket.connected) join();
  socket.on('disconnect', () => $('[data-qa-conn]').text('Mất kết nối, đang thử lại…'));
  socket.on('qa:questions', (p) => render(p.questions || []));
  socket.on('qa:status', (p) => {
    setOpen(p.status === 'open');
    if (p.status !== 'open') ui.toast('Phiên hỏi đáp đã đóng.', 'info');
  });

  if (nameInput) nameInput.value = window.localStorage.getItem(NAME_KEY) || '';
  $(content).on('input', () => $('[data-qa-count]').text(content.value.length));

  $(form).on('submit', async (e) => {
    e.preventDefault();
    $(form).find('.is-invalid').removeClass('is-invalid');
    const payload = { qa_session_id: qaId, content: content.value.trim() };
    if (nameInput) payload.display_name = nameInput.value.trim();
    const btn = form.querySelector('[type=submit]');
    ui.setLoading(btn, true);
    try {
      await emit('qa:ask', payload);
      if (nameInput) window.localStorage.setItem(NAME_KEY, payload.display_name);
      content.value = '';
      $('[data-qa-count]').text('0');
      ui.toast('Đã gửi câu hỏi.', 'success');
    } catch (err) {
      (err.details || []).forEach((d) => {
        $(form).find(`[name="${d.field}"]`).addClass('is-invalid');
        $(form).find(`[data-error-for="${d.field}"]`).text(d.message);
      });
      ui.toast(err.message, 'error');
    } finally {
      ui.setLoading(btn, false);
    }
  });

  $list.on('click', '[data-vote]', async function () {
    const id = Number(this.dataset.vote);
    this.disabled = true;
    try {
      await emit('qa:vote', { question_id: id });
      voted.add(id);
    } catch (err) {
      this.disabled = false;
      ui.toast(err.message, 'error');
    }
  });

  setTimeout(() => {
    if (!loaded) $('[data-qa-conn]').text('Kết nối chậm…');
  }, 5000);
})(jQuery, window, document);
