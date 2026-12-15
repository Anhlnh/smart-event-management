/* C17 — gửi phản hồi: POST /api/events/:id/feedback { rating, comment } → Feedback (đã có nhãn cảm xúc AI05). */
$(function () {
  'use strict';
  const $form = $('[data-feedback-form]');
  if (!$form.length) return;
  const SENTIMENT = {
    positive: ['Tích cực', 'text-bg-success'],
    neutral: ['Trung lập', 'text-bg-secondary'],
    negative: ['Tiêu cực', 'text-bg-danger'],
  };
  const pad = (n) => String(n).padStart(2, '0');
  const fmt = (v) => {
    const d = new Date(v);
    return Number.isNaN(d.getTime())
      ? ''
      : `${pad(d.getHours())}:${pad(d.getMinutes())} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  };

  function showResult(fb) {
    const $box = $('[data-feedback-result]');
    const $stars = $box.find('[data-result-stars]').empty().attr('aria-label', `${fb.rating} trên 5 sao`);
    for (let i = 1; i <= 5; i += 1) {
      $('<i aria-hidden="true">')
        .addClass(i <= fb.rating ? 'bi bi-star-fill text-warning' : 'bi bi-star text-secondary')
        .appendTo($stars);
    }
    $box.find('[data-result-comment]').text(fb.comment || '');
    $box.find('[data-result-time]').text(fmt(fb.created_at));
    const $s = $box.find('[data-result-sentiment]').empty();
    if (fb.sentiment && SENTIMENT[fb.sentiment]) {
      $s.append(document.createTextNode('· Cảm xúc: '));
      $('<span class="badge">').addClass(SENTIMENT[fb.sentiment][1]).text(SENTIMENT[fb.sentiment][0]).appendTo($s);
    }
    $box.removeClass('d-none');
  }

  $form.on('change', 'input[name="rating"]', () => $('[data-rating-error]').addClass('d-none'));

  $form.on('submit', async function (e) {
    e.preventDefault();
    const rating = Number($form.find('input[name="rating"]:checked').val());
    if (!rating) {
      $('[data-rating-error]').removeClass('d-none');
      return;
    }
    const $btn = $form.find('button[type="submit"]');
    ui.setLoading($btn[0], true);
    try {
      const fb = await api.post(`/api/events/${$form.data('event-id')}/feedback`, {
        rating,
        comment: $form.find('[name="comment"]').val(),
      });
      $form.remove();
      showResult(fb);
      ui.toast('Đã gửi phản hồi, cảm ơn bạn!', 'success');
    } catch (err) {
      ui.toast(err.message, 'error');
      ui.setLoading($btn[0], false);
    }
  });
});
