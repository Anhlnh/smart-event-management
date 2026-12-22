/* events-search.js — trang C03 (P3.03, F08). Gọi GET /api/search (AI01) rồi vẽ thẻ từ <template> trong view.
   - Hai tab Sự kiện / Video dùng chung một lần gọi API (không lọc type) để đếm được cả hai; tab chỉ đổi phần hiện.
   - Mức độ phù hợp: điểm chia cho điểm cao nhất cùng loại (điểm của semantic và FULLTEXT khác thang đo).
   - engine = "fulltext" → hiện ghi chú đang tìm theo từ khoá. Không có kết quả → gợi ý mở trợ lý (data-chat-open).
   - Bộ lọc và tab giữ trên URL (history.replaceState) để chia sẻ link được. Chữ chèn bằng textContent. */
(function (window, document) {
  'use strict';

  const page = document.querySelector('[data-search-page]');
  if (!page || !window.api) return;

  const form = page.querySelector('[data-search-form]');
  const typeInput = form.querySelector('[data-type-input]');
  const engineNote = page.querySelector('[data-engine-note]');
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
    if (ratio >= 0.8) return 'Rất phù hợp';
    if (ratio >= 0.5) return 'Phù hợp';
    return 'Có liên quan';
  }

  // ---------------------------------------------------------------- vẽ thẻ
  function fill(node, field, text) {
    const el = node.querySelector(`[data-f="${field}"]`);
    if (el) el.textContent = text;
    return el;
  }

  /** Chưa có ảnh bìa: thay ảnh mẫu bằng hình minh hoạ theo nội dung (public/js/poster-art.js). */
  function useArt(node, img, tone, title, category) {
    const art = document.createElement('span');
    art.className = 'ss-card-art';
    art.append(window.ssPosterArt.element(title, category));
    img.replaceWith(art);
    node.querySelector('[data-f="media"]').classList.add(`ss-tone-${tone}`);
  }

  function setMatch(node, score, maxScore) {
    const ratio = maxScore > 0 ? Math.max(0, Math.min(1, score / maxScore)) : 0;
    const pct = Math.round(ratio * 100);
    node.querySelector('[data-f="bar"]').style.width = `${Math.max(pct, 8)}%`;
    fill(node, 'matchText', `${matchLabel(ratio)} · ${pct}%`);
    node.querySelector('[data-f="match"]').setAttribute('aria-label', `Mức độ phù hợp ${pct}%`);
  }

  function eventCard(e, maxScore) {
    const node = tpl.event.content.cloneNode(true);
    const img = node.querySelector('[data-f="cover"]');
    if (e.cover_url) img.src = e.cover_url;
    else useArt(node, img, window.ssPosterArt.posterTone(e.id), e.title, e.category);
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
    setMatch(node, e.score, maxScore);
    return node;
  }

  function videoCard(v, maxScore) {
    const node = tpl.video.content.cloneNode(true);
    const img = node.querySelector('[data-f="thumb"]');
    if (v.thumbnail_url) img.src = v.thumbnail_url;
    else useArt(node, img, 3, v.event_title || v.title);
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
    setMatch(node, v.score, maxScore);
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

  function render() {
    if (!result) return;
    const type = currentType();
    const items = type === 'video' ? result.videos : result.events;
    engineNote.hidden = result.engine !== 'fulltext';
    if (!items.length) {
      show('empty');
      return;
    }
    show('results');
    Object.entries(lists).forEach(([key, el]) => {
      el.hidden = key !== type;
    });
    const list = lists[type];
    const maxScore = Math.max(...items.map((i) => Number(i.score) || 0));
    list.replaceChildren(...items.map((i) => (type === 'video' ? videoCard(i, maxScore) : eventCard(i, maxScore))));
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
    ['q', 'category', 'price', 'from', 'to'].forEach((k) => {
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
      engineNote.hidden = true;
      show('idle');
      return;
    }
    const id = ++requestId;
    show('loading');
    try {
      // Không gửi type: lấy cả sự kiện và video trong một lần để đếm cho hai tab.
      const data = await window.api.get('/api/search', query);
      if (id !== requestId) return;
      result = { events: data.events || [], videos: data.videos || [], engine: data.engine };
      setCounts();
      render();
    } catch (err) {
      if (id !== requestId) return;
      result = null;
      setCounts();
      engineNote.hidden = true;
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
  page.querySelectorAll('[data-tab]').forEach((tab) =>
    tab.addEventListener('click', (e) => {
      e.preventDefault();
      typeInput.value = tab.dataset.tab;
      page.querySelectorAll('[data-tab]').forEach((t) => {
        const active = t === tab;
        t.classList.toggle('active', active);
        if (active) t.setAttribute('aria-current', 'page');
        else t.removeAttribute('aria-current');
      });
      syncUrl(filtersFromForm());
      render();
    }),
  );
  states.error.querySelector('[data-action="retry"]').addEventListener('click', run);

  if (!page.querySelector('.is-invalid') && form.querySelector('[name="q"]').value.trim()) run();
})(window, document);
