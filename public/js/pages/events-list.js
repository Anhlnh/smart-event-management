/* JS trang C02 (mẫu cho JS riêng từng trang): tự gửi form lọc khi đổi lựa chọn.
   Quy ước: mỗi trang một file public/js/pages/<module>-<trang>.js, nạp qua partial scripts. */
$(function () {
  'use strict';
  const $form = $('#eventFilters');
  // Radio trong cột lọc và ô sắp xếp (nằm ngoài form, gắn bằng thuộc tính form=). Bỏ ô trống để URL gọn.
  $form.on('submit', function () {
    $($form[0].elements)
      .filter(function () {
        return this.name && !this.value;
      })
      .prop('disabled', true);
  });
  $form
    .find('[type="radio"]')
    .add('#fSort')
    .on('change', function () {
      $form.trigger('submit');
    });
  // Quay lại bằng nút Back: trang lấy từ bộ nhớ đệm còn giữ các ô đã bị khoá lúc gửi.
  $(window).on('pageshow', function () {
    $($form[0].elements).prop('disabled', false);
  });

  // Chuyển lưới / danh sách, nhớ lựa chọn trên máy người dùng.
  const $grid = $('[data-event-grid]');
  const $views = $('[data-view]');
  function setView(view) {
    $grid.toggleClass('is-list', view === 'list');
    $views.each(function () {
      this.setAttribute('aria-pressed', String(this.dataset.view === view));
    });
  }
  try {
    if (window.localStorage.getItem('sems-event-view') === 'list') setView('list');
  } catch {
    // Trình duyệt chặn localStorage: dùng dạng lưới.
  }
  $views.on('click', function () {
    setView(this.dataset.view);
    try {
      window.localStorage.setItem('sems-event-view', this.dataset.view);
    } catch {
      // Không lưu được thì chỉ áp dụng cho trang hiện tại.
    }
  });

  // "Đến ngày" không được chọn sớm hơn "Từ ngày" (server vẫn kiểm tra lại).
  const $to = $('#fTo');
  $('#fFrom').on('change', function () {
    $to.attr('min', this.value);
    if (this.value && $to.val() && $to.val() < this.value) $to.val(this.value);
  });
});
