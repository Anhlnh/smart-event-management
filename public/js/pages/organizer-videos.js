/* organizer-videos.js — trang O08 (P5.08): tải video lên Cloudinary theo từng phần 20 MB bằng chữ ký server,
   lưu video, sửa quyền xem/ẩn hiện/chương. */
(function ($) {
  'use strict';
  const page = document.getElementById('videosPage');
  if (!page) return;
  const eventId = page.dataset.eventId;
  const MAX = 500 * 1024 * 1024;
  const CHUNK = 20 * 1024 * 1024;

  // ---- Tải lên ----
  const form = document.getElementById('uploadForm');
  const togglePrice = () => {
    $('[data-price-wrap]').toggleClass('d-none', form.elements.visibility.value !== 'paid');
  };
  $(form.elements.visibility).on('change', togglePrice);

  function setProgress(pct) {
    const $p = $('#vProgress').removeClass('d-none');
    $p.attr('aria-valuenow', pct);
    $p.find('.progress-bar').css('width', `${pct}%`).text(`${pct}%`);
  }

  async function uploadToCloudinary(file, sig) {
    const url = `https://api.cloudinary.com/v1_1/${sig.cloud_name}/video/upload`;
    const uploadId = `sems-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let result = null;
    for (let start = 0; start < file.size; start += CHUNK) {
      const end = Math.min(start + CHUNK, file.size);
      const fd = new FormData();
      fd.append('file', file.slice(start, end), file.name);
      fd.append('api_key', sig.api_key);
      fd.append('timestamp', sig.timestamp);
      fd.append('folder', sig.folder);
      fd.append('signature', sig.signature);
      const headers = { 'X-Unique-Upload-Id': uploadId, 'Content-Range': `bytes ${start}-${end - 1}/${file.size}` };
      const res = await fetch(url, { method: 'POST', body: fd, headers }); // check-ignore: lên Cloudinary, không phải API SEMS
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((json.error && json.error.message) || 'Cloudinary từ chối tệp');
      result = json;
      setProgress(Math.round((end / file.size) * 100));
    }
    return result;
  }

  $(form).on('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type="submit"]');
    if (btn.disabled) return;
    const file = document.getElementById('vFile').files[0];
    $(form).find('.is-invalid').removeClass('is-invalid');
    if (!file) return ui.toast('Chọn tệp video.', 'error');
    if (!file.size) return ui.toast('Tệp video trống. Hãy chọn tệp khác.', 'error');
    if (file.size > MAX) return ui.toast('Video vượt quá 500 MB.', 'error');
    const data = Object.fromEntries(new FormData(form).entries());
    if (data.visibility === 'paid') {
      const price = Number(data.price);
      if (!Number.isInteger(price) || price < 1000 || price > 10000000) {
        return ui.toast('Nhập giá từ 1.000 đến 10.000.000 ₫ trước khi tải video.', 'error');
      }
    }
    if (!data.title.trim()) data.title = file.name.replace(/\.[^.]+$/, '').slice(0, 200);
    ui.setLoading(btn, true);
    try {
      const sig = await api.post('/api/organizer/uploads/video-signature', { event_id: Number(eventId) });
      setProgress(0);
      const up = await uploadToCloudinary(file, sig);
      if (!up?.public_id || up.done === false) throw new Error('Cloudinary chưa xác nhận tải xong video.');
      await api.post(`/api/organizer/events/${eventId}/videos`, {
        title: data.title,
        session_id: data.session_id || undefined,
        visibility: data.visibility,
        price: data.visibility === 'paid' ? Number(data.price) : undefined,
        cloudinary_public_id: up.public_id,
        duration_seconds: Math.round(up.duration || 0),
      });
      ui.toastNext('Đã tải video lên.', 'success');
      window.location.reload();
    } catch (err) {
      (err.details || []).forEach((d) => {
        $(form).find(`[name="${d.field}"]`).addClass('is-invalid');
        $(form).find(`[data-error-for="${d.field}"]`).text(d.message);
      });
      ui.toast(err.message, 'error');
      ui.setLoading(btn, false);
    }
    return undefined;
  });

  // ---- Ẩn/hiện ----
  const videoOf = (el) => JSON.parse($(el).closest('[data-video]').attr('data-video'));
  $(document).on('click', '[data-video-toggle]', async function () {
    const v = videoOf(this);
    try {
      await api.put(`/api/organizer/videos/${v.id}`, { is_hidden: !v.is_hidden });
      window.location.reload();
    } catch (err) {
      ui.toast(err.message, 'error');
    }
  });

  // ---- Sửa + chương ----
  const modal = bootstrap.Modal.getOrCreateInstance(document.getElementById('videoModal'));
  const vform = document.getElementById('videoForm');
  const tpl = document.getElementById('chapterTpl');
  let current = null;
  const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const parseTime = (txt) => {
    const t = String(txt).trim();
    if (/^\d+$/.test(t)) return Number(t);
    const m = /^(?:(\d+):)?(\d+):(\d{1,2})$/.exec(t);
    if (!m || Number(m[3]) >= 60 || (m[1] && Number(m[2]) >= 60)) return NaN;
    return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  };
  const addChapter = (c) => {
    const node = tpl.content.firstElementChild.cloneNode(true);
    node.querySelector('[data-c="start"]').value = c ? fmt(c.start_seconds) : '';
    node.querySelector('[data-c="title"]').value = c ? c.title : '';
    document.getElementById('chapterRows').appendChild(node);
  };

  $(document).on('click', '[data-video-edit]', function () {
    current = videoOf(this);
    vform.elements.title.value = current.title;
    vform.elements.description.value = current.description;
    vform.elements.session_id.value = current.session_id;
    vform.elements.visibility.value = current.visibility;
    vform.elements.price.value = current.price || '';
    $('#chapterRows').empty();
    current.chapters.forEach(addChapter);
    $('#videoFormError').text('');
    modal.show();
  });
  $('#addChapter').on('click', () => addChapter(null));
  $('#chapterRows').on('click', '[data-remove-chapter]', function () {
    $(this).closest('[data-chapter]').remove();
  });

  $(vform).on('submit', async (e) => {
    e.preventDefault();
    const chapters = [];
    let bad = '';
    $('#chapterRows [data-chapter]').each(function () {
      const start = parseTime($(this).find('[data-c="start"]').val());
      const title = $(this).find('[data-c="title"]').val().trim();
      if (!Number.isSafeInteger(start) || !title) bad = 'Mỗi chương cần mốc thời gian hợp lệ và tên.';
      else if (current.duration_seconds > 0 && start >= current.duration_seconds)
        bad = 'Mốc chương phải trước khi video kết thúc.';
      else if (chapters.some((c) => c.start_seconds === start)) bad = 'Mỗi chương cần một mốc thời gian khác nhau.';
      else chapters.push({ start_seconds: start, title });
    });
    if (bad) return $('#videoFormError').text(bad);
    const f = vform.elements;
    const btn = vform.querySelector('[type="submit"]');
    if (btn.disabled) return;
    ui.setLoading(btn, true);
    try {
      await api.put(`/api/organizer/videos/${current.id}`, {
        title: f.title.value,
        description: f.description.value,
        session_id: f.session_id.value ? Number(f.session_id.value) : 0,
        visibility: f.visibility.value,
        price: Number(f.price.value) || 0,
        chapters,
      });
      window.location.reload();
    } catch (err) {
      $('#videoFormError').text([err.message].concat((err.details || []).map((d) => d.message)).join(' · '));
      ui.setLoading(btn, false);
    }
    return undefined;
  });
})(jQuery);
