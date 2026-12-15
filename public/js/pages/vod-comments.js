/* vod-comments.js — bình luận theo mốc thời gian ở trang xem video (P3.09, F18).
   GET /api/videos/:id/comments (20/trang, mới nhất trước), POST /api/videos/:id/comments { content, at_seconds },
   POST /api/comments/:id/report { reason }. Bấm mốc → tua video tới giây đó. Chữ chèn bằng textContent. */
(function (window, document) {
  'use strict';

  const page = document.querySelector('[data-watch]');
  const section = page && page.querySelector('[data-comments]');
  if (!section || !window.api) return;

  const videoId = page.dataset.videoId;
  const player = page.querySelector('[data-player]');
  const list = section.querySelector('[data-comment-list]');
  const loading = section.querySelector('[data-comment-loading]');
  const errorBox = section.querySelector('[data-comment-error]');
  const empty = section.querySelector('[data-comment-empty]');
  const more = section.querySelector('[data-comment-more]');
  const countEl = section.querySelector('[data-comment-count]');
  const form = section.querySelector('[data-comment-form]');
  const base = `/api/videos/${encodeURIComponent(videoId)}/comments`;

  let nextPage = 1;
  let total = 0;

  function fmtTime(total) {
    const s = Math.max(0, Math.floor(Number(total) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
  }
  function fmtDateTime(value) {
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(value || '');
    return m ? `${m[4]}:${m[5]} ${m[3]}/${m[2]}/${m[1]}` : '';
  }
  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function setCount(n) {
    total = n;
    countEl.textContent = n ? String(n) : '';
  }

  function seek(seconds) {
    if (!player) return;
    const go = () => {
      player.currentTime = seconds;
      player.play().catch(() => {});
      player.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    if (player.readyState >= 1) go();
    else player.addEventListener('loadedmetadata', go, { once: true });
  }

  function renderComment(c) {
    const li = el('li', 'ss-comment');
    li.dataset.commentId = c.id;
    const head = el('div', 'ss-comment-head');
    head.append(el('span', 'fw-semibold', c.user_name));
    if (c.at_seconds !== null && c.at_seconds !== undefined) {
      const stamp = el('button', 'ss-stamp', fmtTime(c.at_seconds));
      stamp.type = 'button';
      stamp.dataset.at = c.at_seconds;
      stamp.setAttribute('aria-label', `Tua tới ${fmtTime(c.at_seconds)}`);
      head.append(stamp);
    }
    head.append(el('span', 'small text-secondary', fmtDateTime(c.created_at)));
    li.append(head, el('p', 'ss-comment-body mb-0', c.content));
    if (!c.is_mine && form) {
      const report = el('button', 'ss-comment-report', 'Báo cáo');
      report.type = 'button';
      report.dataset.report = c.id;
      li.append(report);
    }
    return li;
  }

  async function load(reset) {
    if (reset) {
      nextPage = 1;
      list.replaceChildren();
    }
    errorBox.hidden = true;
    more.hidden = true;
    loading.hidden = false;
    try {
      const { data, meta } = await window.api.get(base, { page: nextPage, limit: 20 });
      list.append(...data.map(renderComment));
      setCount(meta.total);
      empty.hidden = meta.total > 0;
      more.hidden = meta.page >= meta.total_pages;
      nextPage = meta.page + 1;
    } catch {
      errorBox.hidden = false;
    } finally {
      loading.hidden = true;
    }
  }

  // ------------------------------------------------------------------ gửi bình luận
  if (form) {
    const input = form.querySelector('textarea');
    const atBox = form.querySelector('[data-comment-at]');
    const atText = form.querySelector('[data-comment-at-text]');
    const button = form.querySelector('[type="submit"]');
    if (player) player.addEventListener('timeupdate', () => (atText.textContent = fmtTime(player.currentTime)));

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const content = input.value.trim();
      if (!content || content.length > 1000) {
        input.classList.add('is-invalid');
        input.focus();
        return;
      }
      input.classList.remove('is-invalid');
      const body = { content };
      if (atBox.checked && player) body.at_seconds = Math.floor(player.currentTime || 0);
      window.ui.setLoading(button, true);
      try {
        const comment = await window.api.post(base, body);
        list.prepend(renderComment(comment));
        setCount(total + 1);
        empty.hidden = true;
        input.value = '';
        window.ui.toast('Đã gửi bình luận', 'success');
      } catch (err) {
        window.ui.toast(err.message, 'error');
      } finally {
        window.ui.setLoading(button, false);
      }
    });
    input.addEventListener('input', () => input.classList.remove('is-invalid'));
  }

  // ------------------------------------------------------------------ tua, báo cáo, xem thêm
  list.addEventListener('click', async (e) => {
    const stamp = e.target.closest('[data-at]');
    if (stamp) {
      seek(Number(stamp.dataset.at));
      return;
    }
    const report = e.target.closest('[data-report]');
    if (!report) return;
    const ok = await window.ui.confirm('Báo cáo bình luận này vì nội dung không phù hợp? Quản trị viên sẽ xem xét.', {
      title: 'Báo cáo bình luận',
      okText: 'Báo cáo',
      danger: true,
    });
    if (!ok) return;
    try {
      await window.api.post(`/api/comments/${encodeURIComponent(report.dataset.report)}/report`, {});
      report.textContent = 'Đã báo cáo';
      report.disabled = true;
      window.ui.toast('Đã gửi báo cáo, cảm ơn bạn', 'success');
    } catch (err) {
      window.ui.toast(err.message, 'error');
    }
  });
  more.addEventListener('click', () => load(false));
  errorBox.querySelector('[data-action="retry"]').addEventListener('click', () => load(nextPage === 1));

  load(true);
})(window, document);
