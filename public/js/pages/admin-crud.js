/* admin-crud.js — A05 danh mục, A08 kho tri thức (P6.09): thêm/sửa trong hộp thoại, xoá có xác nhận.
   Trang khai báo: [data-crud][data-endpoint], hộp thoại #crudModal chứa form #crudForm (ô theo name),
   nút [data-crud-new], mỗi dòng [data-crud-row][data-item='{json}'] có nút [data-crud-edit] / [data-crud-delete]. */
(function ($) {
  'use strict';
  const cfg = document.querySelector('[data-crud]');
  if (!cfg) return;
  const endpoint = cfg.dataset.endpoint;
  const modalEl = document.getElementById('crudModal');
  const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
  const form = document.getElementById('crudForm');
  const $title = $('#crudModalTitle');
  let editingId = null;

  function clearErrors() {
    $(form).find('.is-invalid').removeClass('is-invalid');
    $(form).find('[data-error-for]').text('');
  }

  function fill(item) {
    clearErrors();
    form.reset();
    Object.entries(item || {}).forEach(([k, v]) => {
      const el = form.elements[k];
      if (!el) return;
      if (el.type === 'checkbox') el.checked = Boolean(v);
      else el.value = v === null || v === undefined ? '' : v;
    });
  }

  function readForm() {
    const data = {};
    Array.from(form.elements).forEach((el) => {
      if (!el.name) return;
      if (el.type === 'checkbox') data[el.name] = el.checked;
      else if (el.type === 'number') data[el.name] = el.value === '' ? 0 : Number(el.value);
      else data[el.name] = el.value.trim();
    });
    return data;
  }

  $('[data-crud-new]').on('click', () => {
    editingId = null;
    fill(JSON.parse(cfg.dataset.defaults || '{}'));
    $title.text(cfg.dataset.newTitle);
    modal.show();
  });

  $(document).on('click', '[data-crud-edit]', function () {
    const item = $(this).closest('[data-crud-row]').data('item');
    editingId = item.id;
    fill(item);
    $title.text(cfg.dataset.editTitle);
    modal.show();
  });

  modalEl.addEventListener('shown.bs.modal', () => $(form).find('input,textarea').first().trigger('focus'));

  $(form).on('submit', async function (e) {
    e.preventDefault();
    clearErrors();
    const btn = $(form).find('[type=submit]')[0];
    ui.setLoading(btn, true);
    try {
      if (editingId) await api.put(`${endpoint}/${editingId}`, readForm());
      else await api.post(endpoint, readForm());
      window.location.reload();
    } catch (err) {
      ui.setLoading(btn, false);
      (err.details || []).forEach((d) => {
        $(form.elements[d.field]).addClass('is-invalid');
        $(form).find(`[data-error-for="${d.field}"]`).text(d.message);
      });
      ui.toast(err.message, 'error');
    }
  });

  $(document).on('click', '[data-crud-delete]', async function () {
    const btn = this;
    const item = $(btn).closest('[data-crud-row]').data('item');
    const ok = await ui.confirm(`Xoá "${item.name || item.title}"? Không hoàn tác được.`, {
      title: 'Xoá',
      okText: 'Xoá',
      danger: true,
    });
    if (!ok) return;
    ui.setLoading(btn, true);
    try {
      await api.del(`${endpoint}/${item.id}`);
      $(btn).closest('[data-crud-row]').remove();
      ui.toast('Đã xoá.', 'success');
    } catch (err) {
      ui.setLoading(btn, false);
      ui.toast(err.message, 'error');
    }
  });
})(jQuery);
