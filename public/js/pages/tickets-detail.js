/* C11 — huỷ vé: hỏi lại rồi gọi POST /api/tickets/:id/cancel. */
$(function () {
  'use strict';
  const $btn = $('#cancelBtn');
  if (!$btn.length) return;
  $btn.on('click', async function () {
    const paid = $btn.data('paid') === 1 || $btn.data('paid') === '1';
    const ok = await ui.confirm(
      paid
        ? 'Huỷ vé này? Vé có phí sẽ được đánh dấu chờ hoàn tiền.'
        : 'Huỷ vé này? Chỗ sẽ được trả lại cho người khác.',
      { title: 'Huỷ vé', okText: 'Huỷ vé', cancelText: 'Giữ vé', danger: true },
    );
    if (!ok) return;
    ui.setLoading(this, true);
    try {
      const res = await api.post(`/api/tickets/${$btn.data('ticket-id')}/cancel`);
      ui.toast(res.status === 'refund_pending' ? 'Đã huỷ vé, đang chờ hoàn tiền' : 'Đã huỷ vé', 'success');
      setTimeout(() => window.location.reload(), 800);
    } catch (err) {
      ui.toast(err.message, 'error');
      ui.setLoading(this, false);
    }
  });
});
