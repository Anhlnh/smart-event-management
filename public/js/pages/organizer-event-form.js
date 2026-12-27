/* organizer-event-form.js — trang O02/O03 (P5.03): form sự kiện 4 bước, mỗi bước lưu riêng qua API. */
(function ($) {
  'use strict';
  const root = document.getElementById('eventForm');
  if (!root) return;
  const eventId = root.dataset.eventId;
  const step = root.dataset.step;
  const nextStep = root.dataset.nextStep;
  const editUrl = (id, s) => `/organizer/events/${id}/edit?step=${s}`;
  let saving = false;
  let savedUrl = '';

  // Khi bấm Quay lại, trình duyệt có thể khôi phục cả nút đang khoá và danh sách chưa có id mới.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted && savedUrl) window.location.replace(savedUrl);
  });

  // Các tab cùng trình duyệt chỉ cần báo cho nhau bước đã lưu, không gửi nội dung biểu mẫu.
  const conflict = document.getElementById('eventFormConflict');
  const changes = eventId && window.BroadcastChannel ? new window.BroadcastChannel(`sems-event-${eventId}`) : null;
  if (changes && conflict) {
    changes.onmessage = ({ data }) => {
      if (data === step || (data === 'sessions' && step === 'speakers') || (data === 'info' && step === 'sessions')) {
        conflict.hidden = false;
      }
    };
  }

  // ---- Lỗi theo field ----
  function clearErrors(form) {
    $(form).find('.is-invalid').removeClass('is-invalid');
    $(form).find('[data-error-for], [data-row-error]').text('');
  }
  function showErrors(form, err) {
    const details = Array.isArray(err.details) ? err.details : [];
    const messages = new Set([err.message]);
    details.forEach((d) => {
      // Lỗi dòng: sessions[1].title, tickets[0].quantity
      const m = /^(sessions|tickets|assignments)\[(\d+)\]\.?(\w*)/.exec(d.field || '');
      if (m) {
        const assignment = m[1] === 'assignments';
        const $row = $(form)
          .find(assignment ? '[data-session-id]' : '[data-row]')
          .eq(Number(m[2]));
        $row.find(`[data-f="${m[3]}"]`).addClass('is-invalid');
        let $e = $row.find('[data-row-error]');
        if (assignment && $row.length && !$e.length) {
          $e = $('<div class="small text-danger mt-1" data-row-error role="alert">').appendTo($row);
        }
        if ($e.length) $e.text($e.text() ? `${$e.text()} · ${d.message}` : d.message);
        else messages.add(d.message);
        return;
      }
      const $f = $(form).find(`[name="${d.field}"]`);
      $f.addClass('is-invalid');
      const $error = $(form).find(`[data-error-for="${d.field}"]`);
      if ($error.length) $error.text(d.message);
      else messages.add(d.message);
    });
    ui.toast([...messages].join(' · '), 'error');
  }

  /** Server đã dời giờ các phiên theo sự kiện? Dữ liệu cũ trên trang đọc không được thì coi như không, việc lưu đã xong. */
  function sessionsMoved(saved) {
    if (!Array.isArray(saved)) return false;
    try {
      const before = new Map(JSON.parse(root.dataset.sessions).map((s) => [s.id, s.start_at]));
      root.dataset.sessions = JSON.stringify(saved);
      return saved.some((s) => before.has(s.id) && before.get(s.id) !== s.start_at);
    } catch {
      return false;
    }
  }

  async function save(form, submitter, payload) {
    if (saving) return;
    if (conflict && !conflict.hidden) {
      ui.toast('Bước này đã thay đổi ở tab khác. Hãy tải lại trước khi lưu.', 'error');
      return;
    }
    saving = true;
    clearErrors(form);
    const destination = submitter?.dataset.then === 'next' ? nextStep : '';
    const $buttons = $(form).find('[type="submit"]');
    $buttons.prop('disabled', true);
    ui.setLoading(submitter, true);
    try {
      if (!eventId) {
        const res = await api.post('/api/organizer/events', payload);
        // Bỏ trang tạo mới khỏi lịch sử để nút Quay lại không mở lại form POST đã gửi.
        window.location.replace(editUrl(res.event.id, destination || 'info'));
        return;
      }
      const res = await api.put(`/api/organizer/events/${eventId}`, { step, ...payload });
      changes?.postMessage(step);
      const moved = step === 'info' && sessionsMoved(res.sessions);
      const movedText = 'Đã lưu. Các phiên trong lịch trình được dời theo giờ mới, hãy xem lại ở bước 2.';
      if (moved && destination) ui.toastNext(movedText, 'info');
      if (destination) {
        savedUrl = editUrl(eventId, step);
        window.location.href = editUrl(eventId, destination);
        return;
      }
      ui.toast(moved ? movedText : 'Đã lưu.', moved ? 'info' : 'success');
      if (step === 'sessions' || step === 'tickets') {
        window.location.reload();
        return;
      }
    } catch (err) {
      showErrors(form, err);
    }
    // Chỉ mở lại khi ở nguyên trang, tránh tạo thêm bản nháp trong lúc chuyển trang.
    ui.setLoading(submitter, false);
    $buttons.prop('disabled', false);
    saving = false;
  }

  // ---- Bước 1: thông tin chung ----
  const infoForm = document.getElementById('infoForm');
  if (infoForm) {
    const toggleMode = () => {
      const mode = infoForm.elements.mode.value;
      $(infoForm)
        .find('[data-mode-show]')
        .each(function () {
          this.classList.toggle('d-none', !this.dataset.modeShow.split(' ').includes(mode));
        });
    };
    $(infoForm.elements.mode).on('change', toggleMode);
    toggleMode();
    $(infoForm).on('submit', (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(infoForm).entries());
      return save(infoForm, e.originalEvent?.submitter, data);
    });
    $('#coverInput').on('change', async function () {
      const file = this.files[0];
      if (!file) return;
      const form = new FormData();
      form.append('cover', file);
      try {
        const res = await api.upload(`/api/organizer/events/${eventId}/cover`, form);
        $('#coverPreview').attr('src', res.cover_url);
        ui.toast('Đã cập nhật ảnh bìa.', 'success');
      } catch (err) {
        ui.toast(err.message, 'error');
      }
      this.value = '';
    });
  }

  // ---- Bước 2 & 4: danh sách dòng dựng từ <template> ----
  function rowList(formId, rowsId, tplId, addId, json, defaults, decorate) {
    const form = document.getElementById(formId);
    if (!form) return;
    // PUT thay toàn bộ danh sách. Không biến lỗi đọc dữ liệu thành yêu cầu xoá các dòng đã lưu.
    let items;
    try {
      items = JSON.parse(json);
    } catch {
      items = null;
    }
    if (!Array.isArray(items) || items.some((item) => !item?.id)) {
      $(form).on('submit', (e) => e.preventDefault());
      $(form).find('button').prop('disabled', true);
      $('<div class="alert alert-danger" role="alert">')
        .text('Không đọc được dữ liệu đã lưu. Hãy tải lại trang trước khi chỉnh sửa.')
        .prependTo(form);
      return;
    }
    const rows = document.getElementById(rowsId);
    const tpl = document.getElementById(tplId);
    const empty = document.getElementById('sessionEmpty');
    const refresh = () => empty && empty.classList.toggle('d-none', rows.children.length > 0);
    const add = (item) => {
      const node = tpl.content.firstElementChild.cloneNode(true);
      Object.entries(item).forEach(([k, v]) => {
        const f = node.querySelector(`[data-f="${k}"]`);
        if (f) f.value = v === null || v === undefined ? '' : v;
      });
      if (decorate) decorate(node, item);
      rows.appendChild(node);
      refresh();
    };
    items.forEach(add);
    refresh();
    $(`#${addId}`).on('click', () => add({ ...defaults }));
    $(rows).on('click', '[data-remove-row]', function () {
      $(this).closest('[data-row]').remove();
      refresh();
    });
    $(form).on('submit', (e) => {
      e.preventDefault();
      const list = $(rows)
        .find('[data-row]')
        .toArray()
        .map((row) => {
          const o = {};
          row.querySelectorAll('[data-f]').forEach((f) => {
            o[f.dataset.f] = f.value;
          });
          return o;
        });
      return save(form, e.originalEvent?.submitter, {
        [formId === 'sessionsForm' ? 'sessions' : 'tickets']: list,
      });
    });
  }

  rowList('sessionsForm', 'sessionRows', 'sessionTpl', 'addSession', root.dataset.sessions, {});
  rowList(
    'ticketsForm',
    'ticketRows',
    'ticketTpl',
    'addTicket',
    root.dataset.tickets,
    { price: 0, quantity: 100, max_per_user: 5 },
    (node, item) => {
      if (item.sold > 0) {
        node.querySelector('[data-sold]').textContent = `Đã bán ${item.sold} vé.`;
        node.querySelector('[data-f="price"]').readOnly = true;
        node.querySelector('[data-remove-row]').remove();
      }
    },
  );

  // ---- Bước 3: gắn diễn giả ----
  const speakersForm = document.getElementById('speakersForm');
  if (speakersForm) {
    $(speakersForm).on('submit', (e) => {
      e.preventDefault();
      const assignments = $(speakersForm)
        .find('[data-session-id]')
        .toArray()
        .map((fs) => ({
          session_id: Number(fs.dataset.sessionId),
          speaker_ids: $(fs)
            .find('input:checked')
            .toArray()
            .map((i) => Number(i.value)),
        }));
      return save(speakersForm, e.originalEvent?.submitter, { assignments });
    });
  }
})(jQuery);
