/* organizer-event-form.js — trang O02/O03 (P5.03): form sự kiện 4 bước, mỗi bước lưu riêng qua API. */
(function ($) {
  'use strict';
  const root = document.getElementById('eventForm');
  if (!root) return;
  const eventId = root.dataset.eventId;
  const step = root.dataset.step;
  const nextStep = root.dataset.nextStep;
  const parse = (v) => {
    try {
      return JSON.parse(v || '[]');
    } catch {
      return [];
    }
  };
  const editUrl = (id, s) => `/organizer/events/${id}/edit?step=${s}`;

  // ---- Lỗi theo field ----
  function clearErrors(form) {
    $(form).find('.is-invalid').removeClass('is-invalid');
    $(form).find('[data-error-for], [data-row-error]').text('');
  }
  function showErrors(form, err) {
    const details = err.details || [];
    let shown = false;
    details.forEach((d) => {
      // Lỗi dòng: sessions[1].title, tickets[0].quantity
      const m = /^(sessions|tickets|assignments)\[(\d+)\]\.?(\w*)/.exec(d.field || '');
      if (m) {
        const $row = $(form).find('[data-row]').eq(Number(m[2]));
        $row.find(`[data-f="${m[3]}"]`).addClass('is-invalid');
        const $e = $row.find('[data-row-error]');
        $e.text($e.text() ? `${$e.text()}; ${d.message}` : d.message);
        shown = true;
        return;
      }
      const $f = $(form).find(`[name="${d.field}"]`);
      if ($f.length) {
        $f.addClass('is-invalid');
        $(form).find(`[data-error-for="${d.field}"]`).text(d.message);
        shown = true;
      }
    });
    const extra = details.filter((d) => !/^(sessions|tickets|assignments)\[/.test(d.field || '')).map((d) => d.message);
    ui.toast(shown && !extra.length ? err.message : [err.message].concat(extra).join(': '), 'error');
  }

  async function save(form, submitter, payload) {
    clearErrors(form);
    const then = submitter && submitter.dataset.then;
    ui.setLoading(submitter, true);
    try {
      if (!eventId) {
        const res = await api.post('/api/organizer/events', payload);
        window.location.href = editUrl(res.data.event.id, 'sessions');
        return;
      }
      await api.put(`/api/organizer/events/${eventId}`, { step, ...payload });
      if (then === 'next' && nextStep) {
        window.location.href = editUrl(eventId, nextStep);
        return;
      }
      ui.toast('Đã lưu.', 'success');
      if (step === 'sessions' || step === 'tickets') window.location.reload();
    } catch (err) {
      showErrors(form, err);
    } finally {
      ui.setLoading(submitter, false);
    }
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
      save(infoForm, e.originalEvent && e.originalEvent.submitter, data);
    });
    $('#coverInput').on('change', async function () {
      const file = this.files[0];
      if (!file) return;
      const form = new FormData();
      form.append('cover', file);
      try {
        const res = await api.upload(`/api/organizer/events/${eventId}/cover`, form);
        $('#coverPreview').attr('src', res.data.cover_url);
        ui.toast('Đã cập nhật ảnh bìa.', 'success');
      } catch (err) {
        ui.toast(err.message, 'error');
      }
      this.value = '';
    });
  }

  // ---- Bước 2 & 4: danh sách dòng dựng từ <template> ----
  function rowList(formId, rowsId, tplId, addId, items, defaults, decorate) {
    const form = document.getElementById(formId);
    if (!form) return;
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
      save(form, e.originalEvent && e.originalEvent.submitter, {
        [formId === 'sessionsForm' ? 'sessions' : 'tickets']: list,
      });
    });
  }

  rowList('sessionsForm', 'sessionRows', 'sessionTpl', 'addSession', parse(root.dataset.sessions), {});
  rowList(
    'ticketsForm',
    'ticketRows',
    'ticketTpl',
    'addTicket',
    parse(root.dataset.tickets),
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
      save(speakersForm, e.originalEvent && e.originalEvent.submitter, { assignments });
    });
  }
})(jQuery);
