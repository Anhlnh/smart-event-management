/* C07 — chọn loại vé, số lượng; gửi POST /api/tickets/register. Server (procedure) mới là nơi kiểm tra cuối. */
$(function () {
  'use strict';
  const $form = $('#registerForm');
  if (!$form.length) return;
  const $qty = $('#quantity');
  const $total = $('#total');
  const $error = $('#registerError');
  const $btn = $('#registerBtn');
  const $choices = $('#ticketChoices');
  let submitting = false;
  const money = (n) => (Number(n) === 0 ? 'Miễn phí' : `${Number(n).toLocaleString('vi-VN')} ₫`);

  function selected() {
    return $form.find('input[name="ticket_type_id"]:checked');
  }

  function refresh() {
    if (submitting) return;
    const $t = selected();
    const max = Number($t.data('max')) || 0;
    const paid = Number($t.data('price')) > 0;
    const keep = Number($qty.val()) || 1;
    $qty.empty();
    for (let i = 1; i <= max; i += 1) $qty.append(`<option value="${i}">${i}</option>`);
    $qty.val(Math.min(keep, max) || 1).prop('disabled', max === 0);
    $('#holdNotice').toggleClass('d-none', !paid);
    $btn.text(paid ? 'Giữ chỗ 15 phút' : 'Đăng ký vé').prop('disabled', max === 0);
    $total.text(max ? money(Number($t.data('price')) * Number($qty.val())) : '—');
  }

  $form.on('change', 'input[name="ticket_type_id"]', refresh);
  $qty.on('change', refresh);
  refresh();

  $form.on('submit', async function (e) {
    e.preventDefault();
    if (submitting) return;
    $error.addClass('d-none');
    const $t = selected();
    if (!$t.length) return;
    submitting = true;
    $choices.prop('disabled', true);
    $qty.prop('disabled', true);
    ui.setLoading($btn[0], true);
    try {
      const res = await api.post('/api/tickets/register', {
        ticket_type_id: Number($t.val()),
        quantity: Number($qty.val()),
      });
      if (res.status === 'pending') {
        window.location.href = '/me/tickets';
        return;
      }
      ui.toastNext('Đăng ký thành công. Mã QR luôn có trong mục Vé của tôi.', 'success');
      window.location.href = res.ticket_ids.length === 1 ? `/me/tickets/${res.ticket_ids[0]}` : '/me/tickets';
    } catch (err) {
      submitting = false;
      $choices.prop('disabled', false);
      $qty.prop('disabled', false);
      $error.text(err.message).removeClass('d-none');
      ui.setLoading($btn[0], false);
    }
  });
});
