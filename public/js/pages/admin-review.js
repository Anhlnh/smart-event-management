/* admin-review.js — A02/A03 (P6.08): duyệt hoặc từ chối (kèm lý do) sự kiện / yêu cầu ban tổ chức. */
(function ($) {
  'use strict';
  const cfg = document.querySelector('[data-review-config]');
  if (!cfg) return;
  const endpoint = (id) => cfg.dataset.endpoint.replace(':id', id);
  const modalEl = document.getElementById('rejectModal');
  const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
  const $reason = $('#rejectReason');
  let current = null;

  function done($item, approved, reason) {
    $item
      .find('[data-status-badge]')
      .attr('class', `ss-badge ${approved ? 'ss-badge-success' : 'ss-badge-danger'}`)
      .text(approved ? cfg.dataset.approvedLabel : 'Bị từ chối');
    $item.find('[data-review]').remove();
    if (!approved)
      $('<p class="small text-danger mb-0 mt-1"></p>')
        .text(`Lý do từ chối: ${reason}`)
        .appendTo($item.find('.ss-upcoming-text'));
  }

  async function send($item, decision, reason, btn) {
    ui.setLoading(btn, true);
    try {
      await api.post(endpoint($item.data('reviewItem')), reason ? { decision, reason } : { decision });
      done($item, decision === 'approve', reason);
      ui.toast(decision === 'approve' ? 'Đã duyệt.' : 'Đã từ chối và gửi lý do.', 'success');
      return true;
    } catch (err) {
      ui.toast(err.message, 'error');
      return false;
    } finally {
      ui.setLoading(btn, false);
    }
  }

  $(document).on('click', '[data-review="approve"]', async function () {
    const $item = $(this).closest('[data-review-item]');
    const ok = await ui.confirm(cfg.dataset.approveConfirm, { title: 'Duyệt', okText: 'Duyệt' });
    if (ok) await send($item, 'approve', null, this);
  });

  $(document).on('click', '[data-review="reject"]', function () {
    current = $(this).closest('[data-review-item]');
    $('[data-reject-target]').text(current.data('reviewName'));
    $reason.val('').removeClass('is-invalid');
    modal.show();
  });
  modalEl.addEventListener('shown.bs.modal', () => $reason.trigger('focus'));

  $('#rejectForm').on('submit', async function (e) {
    e.preventDefault();
    const reason = String($reason.val() || '').trim();
    if (!reason) {
      $reason.addClass('is-invalid').trigger('focus');
      return;
    }
    const ok = await send(current, 'reject', reason, $(this).find('[type=submit]')[0]);
    if (ok) modal.hide();
  });
})(jQuery);
