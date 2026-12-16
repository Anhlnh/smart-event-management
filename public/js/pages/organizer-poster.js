/* organizer-poster.js — P5.04 (AI04): modal "Sinh poster bằng AI" ở bước 1 form sự kiện (O03).
   POST /api/organizer/ai/posters → { prompt, images: [{ index, data_url }] }; bấm một ảnh → /posters/choose → { cover_url }.
   Tên và ngày giờ sự kiện chồng lên ảnh khi xem trước (mô hình không vẽ chữ). */
(function ($) {
  'use strict';
  const modal = document.getElementById('posterModal');
  if (!modal) return;
  const eventId = Number(modal.dataset.eventId);
  const $form = $(modal).find('[data-poster-form]');
  const $status = $(modal).find('[data-poster-status]');
  const $grid = $(modal).find('[data-poster-grid]');
  const $desc = $('#posterDesc');
  let busy = false;
  let timer = null;

  const currentTitle = () => ($('#f-title').val() || modal.dataset.eventTitle || '').trim();
  const currentStart = () => {
    const v = $('#f-start').val() || modal.dataset.eventStart || '';
    const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(v);
    return m ? `${m[4]}:${m[5]} · ${m[3]}/${m[2]}/${m[1]}` : '';
  };

  function status(icon, text, cls = 'text-secondary') {
    $status.empty().append(
      $('<p class="mb-0">')
        .addClass(cls)
        .append($(`<i class="bi ${icon} me-1" aria-hidden="true">`), document.createTextNode(text)),
    );
  }

  function stopTimer() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  function renderImages(images) {
    $grid.empty();
    const title = currentTitle();
    const when = currentStart();
    images.forEach((img) => {
      const $btn = $('<button type="button" class="ss-poster">')
        .attr('aria-label', `Chọn ảnh ${img.index + 1} làm ảnh bìa`)
        .data('url', img.data_url);
      $('<img>')
        .attr({ src: img.data_url, alt: `Poster gợi ý ${img.index + 1}` })
        .appendTo($btn);
      const $text = $('<span class="ss-poster-text">').appendTo($btn);
      $('<strong>').text(title).appendTo($text);
      if (when) $('<span class="small">').text(when).appendTo($text);
      $('<div class="col-12 col-md-6">').append($btn).appendTo($grid);
    });
  }

  $form.on('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const description = String($desc.val() || '').trim();
    if (description.length < 10) {
      $desc.addClass('is-invalid').trigger('focus');
      return;
    }
    $desc.removeClass('is-invalid');
    busy = true;
    const $btn = $form.find('button[type="submit"]');
    ui.setLoading($btn[0], true);
    $grid.empty();
    let seconds = 0;
    status('bi-hourglass-split', 'Đang tạo 4 ảnh, thường mất khoảng 20–60 giây…');
    timer = setInterval(() => {
      seconds += 1;
      status('bi-hourglass-split', `Đang tạo 4 ảnh… ${seconds} giây`);
    }, 1000);
    try {
      const res = await api.post('/api/organizer/ai/posters', {
        event_id: eventId,
        title: currentTitle(),
        description,
        style: $('#posterStyle').val(),
        color: $('#posterColor').val(),
      });
      stopTimer();
      renderImages(res.images || []);
      status('bi-hand-index', 'Bấm vào ảnh bạn thích để đặt làm ảnh bìa.');
    } catch (err) {
      stopTimer();
      status(
        'bi-exclamation-triangle',
        err.code === 'AI_UNAVAILABLE'
          ? 'Máy sinh ảnh đang tắt hoặc bận. Bạn thử lại sau, hoặc tải ảnh bìa lên như bình thường.'
          : err.message || 'Chưa tạo được ảnh, thử lại nhé.',
        'text-danger',
      );
    } finally {
      busy = false;
      ui.setLoading($btn[0], false);
    }
  });

  $grid.on('click', '.ss-poster', async function () {
    if (busy) return;
    busy = true;
    const $all = $grid.find('.ss-poster').prop('disabled', true);
    status('bi-cloud-arrow-up', 'Đang lưu ảnh bìa…');
    try {
      const res = await api.post('/api/organizer/ai/posters/choose', {
        event_id: eventId,
        data_url: $(this).data('url'),
      });
      $('#coverPreview').attr('src', res.cover_url);
      ui.toast('Đã đặt poster AI làm ảnh bìa.', 'success');
      if (window.bootstrap) window.bootstrap.Modal.getOrCreateInstance(modal).hide();
      $grid.empty();
      $status.empty();
    } catch (err) {
      status('bi-exclamation-triangle', err.message || 'Chưa lưu được ảnh bìa.', 'text-danger');
      $all.prop('disabled', false);
    } finally {
      busy = false;
    }
  });

  modal.addEventListener('hidden.bs.modal', stopTimer);
})(window.jQuery);
