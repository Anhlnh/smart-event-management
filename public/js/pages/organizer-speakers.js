/* organizer-speakers.js — trang O04 (P5.05): thêm/sửa/xoá diễn giả, ảnh diễn giả, gắn diễn giả vào phiên. */
(function ($) {
  'use strict';
  const page = document.getElementById('speakersPage');
  if (!page) return;
  const eventId = page.dataset.eventId;
  const modalEl = document.getElementById('speakerModal');
  const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
  const form = document.getElementById('speakerForm');

  function openForm(data) {
    form.reset();
    $(form).find('.is-invalid').removeClass('is-invalid');
    form.elements.id.value = data ? data.id : '';
    if (data) {
      form.elements.full_name.value = data.full_name;
      form.elements.title.value = data.title;
      form.elements.bio.value = data.bio;
    }
    $('#speakerModalTitle').text(data ? 'Sửa diễn giả' : 'Thêm diễn giả');
    modal.show();
  }

  $('[data-speaker-new]').on('click', () => openForm(null));
  $(document).on('click', '[data-speaker-edit]', function () {
    openForm(JSON.parse($(this).closest('[data-speaker]').attr('data-speaker')));
  });

  $(form).on('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type="submit"]');
    const data = Object.fromEntries(new FormData(form).entries());
    const id = data.id;
    delete data.id;
    $(form).find('.is-invalid').removeClass('is-invalid');
    ui.setLoading(btn, true);
    try {
      if (id) await api.put(`/api/organizer/speakers/${id}`, data);
      else await api.post('/api/organizer/speakers', data);
      window.location.reload();
    } catch (err) {
      (err.details || []).forEach((d) => {
        $(form).find(`[name="${d.field}"]`).addClass('is-invalid');
        $(form).find(`[data-error-for="${d.field}"]`).text(d.message);
      });
      ui.toast(err.message, 'error');
      ui.setLoading(btn, false);
    }
  });

  $(document).on('click', '[data-speaker-delete]', async function () {
    const ok = await ui.confirm('Xoá diễn giả này? Diễn giả sẽ bị gỡ khỏi mọi phiên đã gắn.', {
      title: 'Xoá diễn giả',
      okText: 'Xoá',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.del(`/api/organizer/speakers/${this.dataset.speakerDelete}`);
      window.location.reload();
    } catch (err) {
      ui.toast(err.message, 'error');
    }
  });

  $(document).on('change', '[data-speaker-avatar]', async function () {
    const file = this.files[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('avatar', file);
    try {
      const res = await api.upload(`/api/organizer/speakers/${this.dataset.speakerAvatar}/avatar`, fd);
      $(this).closest('[data-speaker]').find('.ss-speaker-avatar').attr('src', res.data.avatar_url);
      ui.toast('Đã cập nhật ảnh.', 'success');
    } catch (err) {
      ui.toast(err.message, 'error');
    }
    this.value = '';
  });

  $('#assignForm').on('submit', async function (e) {
    e.preventDefault();
    const btn = this.querySelector('[type="submit"]');
    const assignments = $(this)
      .find('[data-session-id]')
      .toArray()
      .map((fs) => ({
        session_id: Number(fs.dataset.sessionId),
        speaker_ids: $(fs)
          .find('input:checked')
          .toArray()
          .map((i) => Number(i.value)),
      }));
    ui.setLoading(btn, true);
    try {
      await api.put(`/api/organizer/events/${eventId}`, { step: 'speakers', assignments });
      ui.toast('Đã lưu.', 'success');
    } catch (err) {
      ui.toast(err.message, 'error');
    } finally {
      ui.setLoading(btn, false);
    }
  });
})(jQuery);
