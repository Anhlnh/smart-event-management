/* JS trang /dev/components (P2.03): thử ui.toast, ui.confirm và nút "Thử lại" của error-state. */
$(function () {
  'use strict';
  $('[data-demo="toast"]').on('click', function () {
    ui.toast('Đã lưu thay đổi', 'success');
  });
  $('[data-demo="confirm"]').on('click', async function () {
    const ok = await ui.confirm('Gửi sự kiện này cho quản trị viên duyệt?', { okText: 'Gửi duyệt' });
    ui.toast(ok ? 'Đã gửi duyệt' : 'Đã huỷ thao tác', ok ? 'success' : 'info');
  });
  $('[data-action="retry"]').on('click', function () {
    ui.toast('Đang tải lại…', 'info');
  });
});
