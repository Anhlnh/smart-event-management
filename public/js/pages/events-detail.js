/* events-detail.js — trang C04 (P3.04). Ô "Hỏi trợ lý về sự kiện" gọi POST /api/events/:id/ask (AI03, P1.09)
   → { answer, citations: [{ document_id, title, page }], found }. Chữ chèn bằng textContent.
   API chưa có (404) hoặc AI tạm nghỉ (503) thì báo thân thiện, trang không lỗi. */
(function (window, document) {
  'use strict';

  // Ảnh kỷ niệm: bấm ảnh nhỏ → mở modal ở đúng ảnh đó (carousel của Bootstrap).
  document.addEventListener('click', function (e) {
    const thumb = e.target.closest('[data-photo-index]');
    if (!thumb || !window.bootstrap) return;
    const el = document.getElementById('photoCarousel');
    if (el) window.bootstrap.Carousel.getOrCreateInstance(el, { interval: false }).to(Number(thumb.dataset.photoIndex));
  });

  const page = document.querySelector('[data-event-detail]');
  if (!page) return;

  // Thanh mục trong trang: tô mục đang đọc.
  const tabs = [...page.querySelectorAll('.ss-page-tabs a')];
  if (tabs.length && window.IntersectionObserver) {
    const watcher = new IntersectionObserver(
      (entries) => {
        const hit = entries.find((en) => en.isIntersecting);
        if (!hit) return;
        tabs.forEach((a) => a.classList.toggle('active', a.hash === `#${hit.target.id}`));
      },
      { rootMargin: '-25% 0px -65% 0px' },
    );
    tabs.forEach((a) => {
      const target = document.getElementById(a.hash.slice(1));
      if (target) watcher.observe(target);
    });
  }

  if (!window.api) return;
  const form = page.querySelector('[data-ask-form]');
  if (!form) return;

  const eventId = page.dataset.eventId;
  const input = form.querySelector('textarea');
  const button = form.querySelector('[type="submit"]');
  const box = page.querySelector('[data-ask-answer]');

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function showMessage(text, icon) {
    box.replaceChildren(el('p', 'mb-0', ''));
    const p = box.firstChild;
    if (icon) {
      const i = el('i', `bi ${icon} me-1`);
      i.setAttribute('aria-hidden', 'true');
      p.append(i);
    }
    p.append(text);
    box.hidden = false;
  }

  function showAnswer(data) {
    const nodes = [el('p', 'mb-0', data.answer || '')];
    if (!data.found) {
      nodes.push(el('p', 'small text-secondary mt-2 mb-0', 'Bạn có thể liên hệ ban tổ chức để hỏi thêm.'));
    }
    const cites = Array.isArray(data.citations) ? data.citations : [];
    if (cites.length) {
      const list = el('ul', 'ss-citations');
      list.setAttribute('aria-label', 'Nguồn trích dẫn');
      cites.forEach((c) => list.append(el('li', '', c.page ? `${c.title}, trang ${c.page}` : c.title)));
      nodes.push(list);
    }
    box.replaceChildren(...nodes);
    box.hidden = false;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const question = input.value.trim();
    if (!question || question.length > 500) {
      input.classList.add('is-invalid');
      input.focus();
      return;
    }
    input.classList.remove('is-invalid');
    window.ui.setLoading(button, true);
    showMessage('Trợ lý đang đọc tài liệu…', 'bi-hourglass-split');
    try {
      showAnswer(await window.api.post(`/api/events/${encodeURIComponent(eventId)}/ask`, { question }));
    } catch (err) {
      if (err.status === 404 && err.code === 'NOT_FOUND') {
        showMessage(
          'Trợ lý tài liệu chưa sẵn sàng cho sự kiện này. Bạn thử khung "Hỏi trợ lý" ở góc màn hình nhé.',
          'bi-info-circle',
        );
      } else if (err.code === 'AI_UNAVAILABLE') {
        showMessage('Trợ lý đang tạm nghỉ, bạn thử lại sau ít phút nhé.', 'bi-cloud-slash');
      } else if (err.code === 'UNAUTHORIZED') {
        showMessage('Bạn cần đăng nhập để hỏi trợ lý.', 'bi-person-lock');
      } else {
        showMessage(err.message || 'Chưa hỏi được, thử lại sau nhé.', 'bi-exclamation-triangle');
      }
    } finally {
      window.ui.setLoading(button, false);
    }
  });

  input.addEventListener('input', () => input.classList.remove('is-invalid'));
})(window, document);
