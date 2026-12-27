/* JS trang C02: lọc, sắp xếp và chuyển trang ngay tại chỗ.
   Lấy HTML của đúng URL mới (server render như cũ) rồi thay phần tiêu đề, bộ lọc đang chọn và kết quả; không tải lại cả trang,
   không cuộn về đầu, không đóng bộ lọc trên điện thoại. Lỗi mạng hoặc trình duyệt cũ thì chuyển trang bình thường.
   Sự kiện gắn vào document vì nội dung được thay mỗi lần lọc. */
$(function () {
  'use strict';
  const VIEW_KEY = 'sems-event-view';
  const main = document.getElementById('main');
  const form = document.getElementById('eventFilters');
  if (!main || !form) return;
  const results = () => main.querySelector('[data-results]');
  let running = null;

  /* ---- Dạng lưới / danh sách, nhớ trên máy người dùng ---- */
  function savedView() {
    try {
      return window.localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid';
    } catch {
      return 'grid'; // trình duyệt chặn localStorage
    }
  }
  let view = savedView();
  function applyView() {
    $('[data-event-grid]').toggleClass('is-list', view === 'list');
    $('[data-view]').each(function () {
      this.setAttribute('aria-pressed', String(this.dataset.view === view));
    });
  }
  applyView();
  $(document).on('click', '[data-view]', function () {
    view = this.dataset.view;
    applyView();
    try {
      window.localStorage.setItem(VIEW_KEY, view);
    } catch {
      // Không lưu được thì chỉ áp dụng cho trang hiện tại.
    }
  });

  /* ---- Điện thoại: nút dính cuối bộ lọc cho biết số kết quả, bấm thì đóng bộ lọc và xem ---- */
  const narrow = window.matchMedia('(max-width: 991.98px)');
  function labelApply() {
    const total = main.querySelector('[data-list-head]').dataset.total;
    $(form)
      .find('[data-apply]')
      .text(narrow.matches && total ? `Xem ${total} sự kiện` : 'Áp dụng');
  }
  narrow.addEventListener('change', labelApply);
  labelApply();

  /* ---- Tải kết quả tại chỗ ---- */
  function formUrl() {
    const params = new URLSearchParams();
    new FormData(form).forEach((value, key) => {
      if (value) params.set(key, value);
    });
    if (params.get('sort') === 'upcoming') params.delete('sort'); // mặc định, bỏ cho URL gọn
    const query = params.toString();
    return query ? `/events?${query}` : '/events';
  }

  /** Đưa các ô của form về đúng trạng thái server trả (khi bấm chip bỏ lọc, nút Back…), giữ nguyên ô đang focus. */
  function syncForm(next) {
    const checked = (el) => next.querySelector(`[name="${el.name}"][value="${el.value}"]`)?.checked || false;
    [...form.elements].forEach((el) => {
      if (el.type === 'radio') el.checked = checked(el);
      else if (el.type === 'date') el.value = next.querySelector(`#${el.id}`)?.value || '';
    });
  }

  async function load(url, { push = true, toTop = false } = {}) {
    if (running) running.abort();
    const request = new AbortController();
    running = request;
    results().setAttribute('aria-busy', 'true');
    try {
      const res = await fetch(url, { signal: request.signal }); // check-ignore: GET HTML của trang này, api.js chỉ cho JSON
      if (!res.ok) throw new Error(String(res.status));
      const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      const parts = ['[data-list-head]', '[data-active-filters]', '[data-results]'];
      const fresh = parts.map((sel) => doc.querySelector(sel));
      if (fresh.some((el) => !el)) throw new Error('Trang trả về không đúng mẫu');
      const focusId = document.activeElement?.id;
      parts.forEach((sel, i) => main.querySelector(sel).replaceWith(fresh[i]));
      syncForm(doc.getElementById('eventFilters'));
      if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
      applyView();
      labelApply();
      document.title = doc.title;
      if (push) window.history.pushState({ list: true }, '', url);
      if (toTop) main.scrollIntoView({ block: 'start' });
      const toggle = main.querySelector('[data-bs-target="#eventFilters"]');
      if (toggle) toggle.setAttribute('aria-expanded', String(form.classList.contains('show')));
    } catch (err) {
      if (err.name === 'AbortError') return; // người dùng vừa chọn bộ lọc khác
      window.location.href = url;
    } finally {
      if (running === request) running = null;
    }
  }

  $(form).on('submit', function (e) {
    e.preventDefault();
    const closing = narrow.matches && form.classList.contains('show');
    if (closing) window.bootstrap.Collapse.getOrCreateInstance(form).hide();
    load(formUrl(), { toTop: closing });
  });
  $(form).on('change', '[type="radio"]', () => load(formUrl()));
  $(document).on('change', '#fSort', () => load(formUrl()));

  // Chip bỏ lọc, "Xoá tất cả" và phân trang. Ctrl/Cmd + bấm vẫn mở tab mới như thường.
  $(main).on('click', '[data-active-filters] a, .pagination a, .ss-state a[href^="/events"]', function (e) {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    const url = new URL(this.href);
    if (url.pathname !== '/events') return;
    e.preventDefault();
    load(url.pathname + url.search, { toTop: Boolean(this.closest('.pagination')) });
  });
  window.addEventListener('popstate', () => load(window.location.pathname + window.location.search, { push: false }));

  // "Đến ngày" không được chọn sớm hơn "Từ ngày" (server vẫn kiểm tra lại).
  const $to = $('#fTo');
  $('#fFrom').on('change', function () {
    $to.attr('min', this.value);
    if (this.value && $to.val() && $to.val() < this.value) $to.val(this.value);
  });
});
