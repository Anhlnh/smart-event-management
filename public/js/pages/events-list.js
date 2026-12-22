/* JS trang C02 (mẫu cho JS riêng từng trang): tự gửi form lọc khi đổi lựa chọn.
   Quy ước: mỗi trang một file public/js/pages/<module>-<trang>.js, nạp qua partial scripts. */
$(function () {
  'use strict';
  const $form = $('#eventFilters');
  $form.find('select').on('change', function () {
    $form.trigger('submit');
  });

  // "Đến ngày" không được chọn sớm hơn "Từ ngày" (server vẫn kiểm tra lại).
  const $to = $('#fTo');
  $('#fFrom').on('change', function () {
    $to.attr('min', this.value);
    if (this.value && $to.val() && $to.val() < this.value) $to.val(this.value);
  });
});

/* Tờ lịch (C02, views/pages/events/calendar.ejs): bấm một ngày thì hiện chi tiết của ngày đó ở khung bên cạnh. */
$(function () {
  'use strict';
  const calendar = document.querySelector('[data-calendar]');
  if (!calendar) return;
  const days = [...calendar.querySelectorAll('[data-cal-day]')];

  function show(date) {
    days.forEach((btn) => btn.setAttribute('aria-pressed', String(btn.dataset.calDay === date)));
    calendar.querySelectorAll('[data-cal-detail]').forEach((el) => {
      el.hidden = el.dataset.calDetail !== date;
    });
  }

  days.forEach((btn, i) => {
    btn.addEventListener('click', () => show(btn.dataset.calDay));
    // Mũi tên trái/phải nhảy giữa các ngày có sự kiện.
    btn.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      const next = step && days[i + step];
      if (!next) return;
      e.preventDefault();
      next.focus();
      show(next.dataset.calDay);
    });
  });
});
