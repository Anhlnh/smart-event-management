/* JS trang C02 (mẫu cho JS riêng từng trang): tự gửi form lọc khi đổi lựa chọn.
   Quy ước: mỗi trang một file public/js/pages/<module>-<trang>.js, nạp qua partial scripts. */
$(function () {
  'use strict';
  const $form = $('#eventFilters');
  $form.find('select').on('change', function () {
    $form.trigger('submit');
  });
});
