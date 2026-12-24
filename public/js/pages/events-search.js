/* events-search.js — trang C03 (P3.03, F08). Gọi GET /api/search (AI01) rồi vẽ thẻ từ <template> trong view.
   - Hai tab Sự kiện / Video dùng chung một lần gọi API (không lọc type) để đếm được cả hai; tab chỉ đổi phần hiện.
   - Mức độ phù hợp: so với kết quả tốt nhất cùng loại, chỉ hiện bằng chữ (điểm không phải phần trăm đúng).
   - Dòng tóm tắt nói rõ máy đã hiểu gì: ý lọc đang dùng (applied), ý lọc đã bỏ (dropped), câu đã sửa (corrected).
   - Không có kết quả → gợi ý bỏ bộ lọc, sang tab kia hoặc hỏi trợ lý (data-chat-open).
   - Bộ lọc và tab giữ trên URL (history.replaceState) để chia sẻ link được. Chữ chèn bằng textContent. */
(function (window, document) {
  'use strict';

  const page = document.querySelector('[data-search-page]');
  if (!page || !window.api) return;

  const form = page.querySelector('[data-search-form]');
  const typeInput = form.querySelector('[data-type-input]');
  const summary = page.querySelector('[data-summary]');
  const otherTab = page.querySelector('[data-action="other-tab"]');
  const clearFilters = page.querySelector('[data-action="clear-filters"]');
  const FILTERS = ['category', 'time', 'price', 'from', 'to'];
  const NOUN = { event: 'sự kiện', video: 'video' };
  const states = {
    idle: page.querySelector('[data-state-idle]'),
    loading: page.querySelector('[data-state-loading]'),
    error: page.querySelector('[data-state-error]'),
    empty: page.querySelector('[data-state-empty]'),
  };
  const lists = { event: page.querySelector('[data-list="event"]'), video: page.querySelector('[data-list="video"]') };
  const tpl = {
    event: page.querySelector('template[data-tpl="event"]'),
    video: page.querySelector('template[data-tpl="video"]'),
  };
  const MONTHS = ['Th1', 'Th2', 'Th3', 'Th4', 'Th5', 'Th6', 'Th7', 'Th8', 'Th9', 'Th10', 'Th11', 'Th12'];
  const LOCK_TEXT = { attendees: 'Dành cho người có vé', paid: 'Video trả phí' };

  let result = null;
  let requestId = 0;

  // ---------------------------------------------------------------- định dạng (giống helper fmt* phía server)
  function parts(value) {
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(value || '');
    return m ? { y: m[1], mo: Number(m[2]), d: m[3], h: m[4], mi: m[5] } : null;
  }
  function fmtDateTime(value) {
    const p = parts(value);
    return p ? `${p.h}:${p.mi} ${p.d}/${String(p.mo).padStart(2, '0')}/${p.y}` : '';
  }
  function fmtMoney(n) {
    return `${Number(n).toLocaleString('vi-VN')} ₫`;
  }
  function fmtDuration(total) {
    const s = Math.max(0, Math.round(Number(total) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
  }
  function matchLabel(ratio) {
    if (ratio >= 0.75) return 'Rất phù hợp';
    if (ratio >= 0.45) return 'Phù hợp';
    return 'Có liên quan';
  }

  // ---------------------------------------------------------------- vẽ thẻ
  function fill(node, field, text) {
    const el = node.querySelector(`[data-f="${field}"]`);
    if (el) el.textContent = text;
    return el;
  }

  /** Mọi kết quả cùng điểm (chỉ liệt kê theo ngày) thì không có gì để so, bỏ thanh mức độ. */
  function setMatch(node, score, range) {
    const box = node.querySelector('[data-f="match"]');
    if (range.max <= 0 || (range.count > 1 && range.max === range.min)) {
      box.remove();
      return;
    }
    const ratio = Math.max(0, Math.min(1, score / range.max));
    node.querySelector('[data-f="bar"]').style.width = `${Math.max(Math.round(ratio * 100), 8)}%`;
    fill(node, 'matchText', matchLabel(ratio));
  }

  function eventCard(e, range) {
    const node = tpl.event.content.cloneNode(true);
    if (e.topic) node.querySelector('[data-f="card"]').classList.add(`ss-topic-${e.topic}`);
    if (!e.is_past) node.querySelector('[data-f="past"]').remove();
    const img = node.querySelector('[data-f="cover"]');
    if (e.cover_url) img.src = e.cover_url;
    img.alt = e.title;
    const p = parts(e.start_at);
    fill(node, 'day', p ? p.d : '');
    fill(node, 'month', p ? MONTHS[p.mo - 1] : '');
    const cat = fill(node, 'category', e.category || '');
    if (!e.category) cat.remove();
    const link = fill(node, 'link', e.title);
    link.href = `/events/${encodeURIComponent(e.slug)}`;
    fill(node, 'start', fmtDateTime(e.start_at));
    fill(node, 'venue', e.mode === 'online' ? 'Trực tuyến' : e.venue || 'Đang cập nhật địa điểm');
    fill(node, 'organizer', e.organizer_name || '');
    const free = e.price_from !== null && e.price_from !== undefined && Number(e.price_from) === 0;
    const price = fill(
      node,
      'price',
      e.price_from === null || e.price_from === undefined
        ? 'Chưa mở bán'
        : free
          ? 'Miễn phí'
          : `Từ ${fmtMoney(e.price_from)}`,
    );
    if (free) price.classList.add('ss-price-free');
    setMatch(node, e.score, range);
    return node;
  }

  function videoCard(v, range) {
    const node = tpl.video.content.cloneNode(true);
    const img = node.querySelector('[data-f="thumb"]');
    if (v.thumbnail_url) img.src = v.thumbnail_url;
    img.alt = v.title;
    const locked = !v.can_watch;
    node.querySelector('[data-f="playIcon"]').className = `bi ${locked ? 'bi-lock-fill' : 'bi-play-fill'}`;
    const dur = fill(node, 'duration', v.duration_seconds ? fmtDuration(v.duration_seconds) : '');
    if (!v.duration_seconds) dur.remove();
    const link = fill(node, 'link', v.title);
    link.href = `/videos/${encodeURIComponent(v.id)}`;
    fill(node, 'event', v.event_title || '');
    const badge = fill(node, 'access', locked ? LOCK_TEXT[v.visibility] || 'Chưa có quyền xem' : 'Xem ngay');
    badge.classList.add(locked ? 'ss-badge-warning' : 'ss-badge-success');
    setMatch(node, v.score, range);
    return node;
  }

  // ---------------------------------------------------------------- trạng thái
  function show(name) {
    Object.entries(states).forEach(([key, el]) => {
      el.hidden = key !== name;
    });
    if (name !== 'results') Object.values(lists).forEach((l) => (l.hidden = true));
  }

  function currentType() {
    return typeInput.value === 'video' ? 'video' : 'event';
  }

  function note(icon, text) {
    const el = document.createElement('span');
    const i = document.createElement('i');
    i.className = `bi ${icon}`;
    i.setAttribute('aria-hidden', 'true');
    el.append(i, ` ${text}`);
    return el;
  }

  function renderSummary(type, count) {
    summary.hidden = false;
    summary.querySelector('[data-summary-text]').textContent = count
      ? `${count} ${NOUN[type]} cho “${result.q}”`
      : `Chưa có ${NOUN[type]} nào cho “${result.q}”`;
    const notes = [];
    if (result.corrected) notes.push(note('bi-spellcheck', `Đã tìm theo “${result.corrected}”`));
    if (type === 'event' && result.applied.length)
      notes.push(note('bi-funnel', `Hiểu từ câu tìm: ${result.applied.join(', ')}`));
    if (type === 'event' && result.dropped.length && count)
      notes.push(
        note('bi-info-circle', `Không có kết quả cho “${result.dropped.join(', ')}”, đây là các sự kiện gần nhất`),
      );
    summary.querySelector('[data-summary-notes]').replaceChildren(...notes);
  }

  function render() {
    if (!result) return;
    const type = currentType();
    const other = type === 'video' ? 'event' : 'video';
    const items = result[`${type}s`];
    renderSummary(type, items.length);
    if (!items.length) {
      const n = result[`${other}s`].length;
      otherTab.hidden = !n;
      otherTab.textContent = `Xem ${n} ${NOUN[other]}`;
      otherTab.dataset.target = other;
      clearFilters.hidden = !FILTERS.some((k) => form.elements[k].value);
      show('empty');
      return;
    }
    show('results');
    Object.entries(lists).forEach(([key, el]) => {
      el.hidden = key !== type;
    });
    const scores = items.map((i) => Number(i.score) || 0);
    const range = { max: Math.max(...scores), min: Math.min(...scores), count: items.length };
    lists[type].replaceChildren(...items.map((i) => (type === 'video' ? videoCard(i, range) : eventCard(i, range))));
  }

  function setCounts() {
    ['event', 'video'].forEach((t) => {
      const el = page.querySelector(`[data-count="${t}"]`);
      const n = result ? (t === 'video' ? result.videos : result.events).length : null;
      el.textContent = n === null ? '' : String(n);
      el.hidden = n === null;
    });
  }

  function filtersFromForm() {
    const data = new FormData(form);
    const query = {};
    ['q', ...FILTERS].forEach((k) => {
      const v = String(data.get(k) || '').trim();
      if (v) query[k] = v;
    });
    return query;
  }

  function syncUrl(query) {
    const params = new URLSearchParams({ ...query, type: currentType() });
    window.history.replaceState(null, '', `/search?${params.toString()}`);
    document.title = query.q ? `Tìm: ${query.q} · SEMS` : 'Tìm kiếm · SEMS';
  }

  async function run() {
    const query = filtersFromForm();
    syncUrl(query);
    if (!query.q) {
      result = null;
      setCounts();
      summary.hidden = true;
      show('idle');
      return;
    }
    const id = ++requestId;
    summary.hidden = true;
    show('loading');
    try {
      // Không gửi type: lấy cả sự kiện và video trong một lần để đếm cho hai tab.
      const data = await window.api.get('/api/search', query);
      if (id !== requestId) return;
      result = {
        q: query.q,
        events: data.events || [],
        videos: data.videos || [],
        applied: data.applied || [],
        dropped: data.dropped || [],
        corrected: data.corrected,
      };
      setCounts();
      render();
    } catch (err) {
      if (id !== requestId) return;
      result = null;
      setCounts();
      summary.hidden = true;
      if (err.code === 'VALIDATION_ERROR' || err.code === 'RATE_LIMITED') window.ui.toast(err.message, 'error');
      show('error');
    }
  }

  // ---------------------------------------------------------------- sự kiện
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    run();
  });
  form.querySelectorAll('select, input[type="date"]').forEach((el) =>
    el.addEventListener('change', () => {
      if (el.name === 'from') form.querySelector('[name="to"]').min = el.value;
      if (form.querySelector('[name="q"]').value.trim()) run();
    }),
  );
  function selectTab(type) {
    typeInput.value = type;
    page.querySelectorAll('[data-tab]').forEach((t) => {
      const active = t.dataset.tab === type;
      t.classList.toggle('active', active);
      if (active) t.setAttribute('aria-current', 'page');
      else t.removeAttribute('aria-current');
    });
    syncUrl(filtersFromForm());
    render();
  }
  page.querySelectorAll('[data-tab]').forEach((tab) =>
    tab.addEventListener('click', (e) => {
      e.preventDefault();
      selectTab(tab.dataset.tab);
    }),
  );
  otherTab.addEventListener('click', () => selectTab(otherTab.dataset.target));
  clearFilters.addEventListener('click', () => {
    FILTERS.forEach((k) => {
      form.elements[k].value = '';
    });
    form.elements.to.min = '';
    run();
  });
  states.error.querySelector('[data-action="retry"]').addEventListener('click', run);

  if (!page.querySelector('.is-invalid') && form.querySelector('[name="q"]').value.trim()) run();
})(window, document);
