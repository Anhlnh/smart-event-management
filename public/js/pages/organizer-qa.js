/* organizer-qa.js — P5.10: mở phiên Q&A (trang danh sách) và màn hình MC O10.
   MC dùng socket chung window.ssNotifySocket: qa:join theo mã để vào phòng, mỗi lần nhận qa:questions thì tải lại
   GET /api/organizer/qa-sessions/:id/questions (gồm câu đã ẩn). Chữ của khán giả chèn bằng textContent. */
(function ($, window, document) {
  'use strict';

  // ---------- Mở phiên mới ----------
  const createForm = document.querySelector('[data-qa-create]');
  if (createForm) {
    $(createForm).on('submit', async (e) => {
      e.preventDefault();
      $(createForm).find('.is-invalid').removeClass('is-invalid');
      const btn = createForm.querySelector('[type=submit]');
      ui.setLoading(btn, true);
      try {
        const res = await api.post('/api/organizer/qa-sessions', {
          event_id: Number(createForm.dataset.eventId),
          session_id: createForm.elements.session_id.value ? Number(createForm.elements.session_id.value) : null,
          title: createForm.elements.title.value.trim(),
        });
        window.location.href = `/organizer/qa/${res.data.id}`;
      } catch (err) {
        ui.setLoading(btn, false);
        (err.details || []).forEach((d) => {
          $(createForm.elements[d.field]).addClass('is-invalid');
          $(createForm).find(`[data-error-for="${d.field}"]`).text(d.message);
        });
        ui.toast(err.message, 'error');
      }
    });
  }

  // ---------- Màn hình MC ----------
  const root = document.querySelector('[data-qa-mc]');
  if (!root) return;
  const qaId = Number(root.dataset.qaId);
  const $list = $('[data-qa-mc-list]');
  const showHidden = document.querySelector('[data-qa-show-hidden]');
  const LABEL = { open: '', pinned: 'Đang ghim', answered: 'Đã trả lời', hidden: 'Đã ẩn' };
  const BADGE = { pinned: 'ss-badge-warning', answered: 'ss-badge-success', hidden: 'ss-badge-dark' };
  let questions = JSON.parse($list.attr('data-initial') || '[]');
  let closed = root.dataset.status !== 'open';

  function el(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function action(q, status, text, icon, cls) {
    const b = el('button', `btn btn-sm ${cls}`);
    b.type = 'button';
    b.dataset.setStatus = status;
    b.dataset.questionId = q.id;
    const i = el('i', `bi ${icon} me-1`);
    i.setAttribute('aria-hidden', 'true');
    b.append(i, text);
    return b;
  }

  function render() {
    const visible = questions.filter((q) => showHidden.checked || q.status !== 'hidden');
    $('[data-qa-total]').text(`(${questions.filter((q) => q.status !== 'hidden').length})`);
    $('[data-qa-empty]').prop('hidden', visible.length > 0);
    $list.empty().append(
      visible.map((q) => {
        const li = el(
          'li',
          `ss-panel ss-qa-item mb-2${q.status === 'pinned' ? ' is-pinned' : ''}${q.status === 'answered' || q.status === 'hidden' ? ' is-answered' : ''}`,
        );
        const votes = el('div', 'ss-qa-vote text-center fw-bold');
        votes.append(
          el('span', 'd-block fs-4', String(q.vote_count)),
          el('span', 'small text-secondary fw-normal', 'thích'),
        );
        const body = el('div', 'flex-grow-1 min-w-0');
        if (LABEL[q.status]) body.append(el('span', `ss-badge ${BADGE[q.status]} mb-1`, LABEL[q.status]));
        body.append(el('p', 'mb-1 fs-5 ss-qa-text', q.content), el('span', 'small text-secondary', q.display_name));
        const acts = el('div', 'd-flex flex-wrap gap-2 mt-2');
        if (q.status !== 'answered')
          acts.append(action(q, 'answered', 'Đã trả lời', 'bi-check2-circle', 'btn-outline-success'));
        acts.append(
          q.status === 'pinned'
            ? action(q, 'open', 'Bỏ ghim', 'bi-pin-angle', 'btn-outline-secondary')
            : action(q, 'pinned', 'Ghim', 'bi-pin-angle-fill', 'btn-outline-warning'),
        );
        acts.append(
          q.status === 'hidden'
            ? action(q, 'open', 'Hiện lại', 'bi-eye', 'btn-outline-secondary')
            : action(q, 'hidden', 'Ẩn', 'bi-eye-slash', 'btn-outline-danger'),
        );
        if (q.status === 'answered')
          acts.append(action(q, 'open', 'Mở lại', 'bi-arrow-counterclockwise', 'btn-outline-secondary'));
        body.append(acts);
        li.append(votes, body);
        return li;
      }),
    );
  }

  async function reload() {
    try {
      const res = await api.get(`/api/organizer/qa-sessions/${qaId}/questions`);
      questions = res.data;
      render();
    } catch (err) {
      ui.toast(err.message, 'error');
    }
  }

  $(showHidden).on('change', render);
  $list.on('click', '[data-set-status]', async function () {
    ui.setLoading(this, true);
    try {
      await api.put(`/api/organizer/qa-questions/${this.dataset.questionId}`, { status: this.dataset.setStatus });
      await reload();
    } catch (err) {
      ui.setLoading(this, false);
      ui.toast(err.message, 'error');
    }
  });

  $('[data-qa-close]').on('click', async function () {
    const ok = await ui.confirm('Đóng phiên hỏi đáp? Khán giả sẽ không gửi thêm câu hỏi được.', {
      title: 'Đóng phiên',
      okText: 'Đóng phiên',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.post(`/api/organizer/qa-sessions/${qaId}/close`);
      closed = true;
      $('[data-qa-status]').attr('class', 'ss-badge ss-badge-dark').text('Đã đóng');
      $(this).remove();
      ui.toast('Đã đóng phiên hỏi đáp.', 'success');
    } catch (err) {
      ui.toast(err.message, 'error');
    }
  });

  render();

  const socket = window.ssNotifySocket;
  if (!socket) {
    $('[data-qa-conn]').text('Không có kết nối real-time: tải lại trang để cập nhật.');
    return;
  }
  function join() {
    socket.emit('qa:join', { code: root.dataset.code }, () => {
      $('[data-qa-conn]').text(closed ? '' : 'Cập nhật trực tiếp');
    });
  }
  socket.on('connect', join);
  if (socket.connected) join();
  socket.on('disconnect', () => $('[data-qa-conn]').text('Mất kết nối, đang thử lại…'));
  socket.on('qa:questions', reload);
})(jQuery, window, document);
