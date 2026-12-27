/* agent-chat.js — khung chat agent nổi (P2.04). Markup: views/partials/components/agent-chat.ejs.
   - Gửi POST /api/agent/chat { session_id?, message } → AgentReply { session_id, reply, cards[] } (docs/API_CONTRACT.md mục 3).
   - Thẻ sự kiện có nút "Đặt vé" dẫn tới /events/:slug/register (agent không tự đặt vé).
   - "Gặp nhân viên" gọi POST /api/agent/handoff { session_id } → { support_session_id } (agent chưa có thì
     POST /api/support/request), rồi phát sự kiện DOM "ss:support-requested" (detail: { support_session_id }).
     public/js/support-chat.js (P6.05) nghe sự kiện đó, nối Socket.IO và gọi window.ssChat.setSupportSender():
     khi đang có phiên hỗ trợ, tin nhắn gửi cho nhân viên thay vì trợ lý.
   - API agent chưa có (404) thì chạy CHẾ ĐỘ THỬ: trả lời đúng dạng AgentReply, thẻ lấy từ GET /api/events.
   - Lịch sử hội thoại trong sessionStorage chỉ dùng lại khi chuyển trang trong cùng phiên.
   - Nút có data-chat-open ở bất kỳ đâu trên trang sẽ mở khung chat.
   Mọi chữ từ server/người dùng chèn bằng textContent (không innerHTML). */
(function (window, document) {
  'use strict';

  const root = document.querySelector('[data-agent-chat]');
  if (!root || !window.api) return;

  const STORE_KEY = 'ssAgentChat';
  const scope = root.dataset.chatScope;
  const panel = root.querySelector('.ss-chat-panel');
  const fab = root.querySelector('.ss-chat-fab');
  const log = root.querySelector('[data-chat-log]');
  const welcome = root.querySelector('[data-chat-welcome]');
  const typing = root.querySelector('[data-chat-typing]');
  const form = root.querySelector('[data-chat-form]');
  const input = form.querySelector('textarea');
  const sendBtn = form.querySelector('[type="submit"]');
  const resetBtn = root.querySelector('[data-chat-reset]');
  const handoffBtn = root.querySelector('[data-chat-handoff]');
  const statusEl = root.querySelector('[data-chat-status]');
  const loggedIn = root.dataset.loggedIn === '1';

  let state = load();
  let busy = false;
  let restoring = loggedIn; // support-chat.js xác nhận người nhận sau khi tải trang
  let supportSender = null; // hàm gửi tin cho nhân viên (support-chat.js gắn vào khi có phiên hỗ trợ)
  let draftRecipient; // undefined khi chưa soạn, null cho trợ lý, hoặc mã phiên nhân viên
  const recipient = () => state.support?.id ?? null;

  function readCache() {
    try {
      return window.sessionStorage.getItem(STORE_KEY);
    } catch {
      return null;
    }
  }

  function validItem(item) {
    return (
      ['user', 'bot', 'system'].includes(item?.role) &&
      typeof item.text === 'string' &&
      (!item.link || ['/login', '/faq'].includes(item.link.href)) &&
      (!item.cards || (Array.isArray(item.cards) && item.cards.every((card) => card?.type === 'event')))
    );
  }

  function load() {
    const raw = readCache();
    if (raw && scope) {
      try {
        const cached = JSON.parse(raw);
        if (cached?.scope === scope && Array.isArray(cached.items) && cached.items.every(validItem)) {
          return cached;
        }
      } catch {
        /* bản lưu hỏng */
      }
    }
    // Bỏ cả mã phiên trợ lý và phiên hỗ trợ cũ trước khi support-chat.js đồng bộ.
    try {
      if (raw !== null) window.sessionStorage.removeItem(STORE_KEY);
    } catch {
      /* trình duyệt chặn bộ nhớ */
    }
    return { session_id: null, items: [], open: false };
  }

  function save() {
    if (!scope || root.hidden) return;
    try {
      window.sessionStorage.setItem(STORE_KEY, JSON.stringify({ ...state, scope, items: state.items.slice(-40) }));
    } catch {
      /* hết chỗ lưu: bỏ qua */
    }
  }

  // Back/Forward có thể khôi phục nguyên DOM cũ. Giữ ẩn nếu phiên đã đổi hoặc trang sau đã cập nhật chat.
  let cacheAtHide;
  window.addEventListener('pagehide', () => {
    root.hidden = true;
    cacheAtHide = readCache();
  });
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    const unverified = !cacheAtHide && (state.items.length || state.support || input.value);
    if (unverified || cacheAtHide !== readCache()) {
      window.location.reload();
      return;
    }
    cacheAtHide = null;
    root.hidden = false;
  });

  // ---------- Định dạng ----------
  function fmtDateTime(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(s || ''));
    return m ? `${m[4]}:${m[5]} ${m[3]}/${m[2]}/${m[1]}` : '';
  }
  function fmtPrice(p) {
    if (p === null || p === undefined) return 'Chưa mở bán';
    if (Number(p) === 0) return 'Miễn phí';
    return `Từ ${Number(p).toLocaleString('vi-VN')} ₫`;
  }
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // ---------- Vẽ tin nhắn ----------
  function eventCard(c) {
    const card = el('article', 'ss-chat-card');
    const img = el('img');
    img.src = c.cover_url || '/img/event-placeholder.svg';
    img.alt = '';
    img.loading = 'lazy';
    const body = el('div', 'ss-chat-card-body');
    const title = el('a', 'ss-chat-card-title', c.title);
    title.href = `/events/${encodeURIComponent(c.slug)}`;
    body.append(title, el('span', 'ss-chat-card-meta', `${fmtDateTime(c.start_at)} · ${fmtPrice(c.price_from)}`));
    const book = el('a', 'btn btn-primary btn-sm', 'Đặt vé');
    book.href = `/events/${encodeURIComponent(c.slug)}/register`;
    body.append(book);
    card.append(img, body);
    return card;
  }

  function render(item) {
    if (welcome) welcome.hidden = true;
    const row = el('div', `ss-chat-msg ss-chat-msg-${item.role}`);
    if (item.role === 'system') {
      row.append(el('span', 'ss-chat-note', item.text));
      if (item.link) {
        const a = el('a', 'ms-1', item.link.text);
        a.href = item.link.href;
        row.firstChild.append(' ', a);
      }
    } else {
      const bubble = el('div', 'ss-chat-bubble', item.text);
      row.append(bubble);
      if (item.cards && item.cards.length) {
        const list = el('div', 'ss-chat-cards');
        item.cards.filter((c) => c.type === 'event').forEach((c) => list.append(eventCard(c)));
        row.append(list);
      }
    }
    log.append(row);
    log.scrollTop = log.scrollHeight;
  }

  function push(item) {
    state.items.push(item);
    save();
    render(item);
  }

  function updateControls() {
    sendBtn.disabled = busy || restoring;
    resetBtn.disabled = sendBtn.disabled || Boolean(supportSender);
    handoffBtn.disabled = resetBtn.disabled;
    input.placeholder = restoring
      ? 'Đang kiểm tra phiên hỗ trợ…'
      : supportSender
        ? 'Nhắn cho nhân viên hỗ trợ…'
        : 'Nhập câu hỏi…';
  }

  function setBusy(on) {
    busy = on;
    typing.hidden = !on;
    updateControls();
    if (on) log.scrollTop = log.scrollHeight;
  }

  // ---------- Gọi API ----------
  async function demoReply(message) {
    // Chế độ thử khi /api/agent/chat chưa có: dữ liệu thật từ danh sách sự kiện, đúng dạng AgentReply.
    let cards = [];
    try {
      const res = await window.api.get('/api/events', { limit: 3 });
      cards = (res.data || []).map((e) => ({
        type: 'event',
        id: e.id,
        slug: e.slug,
        title: e.title,
        start_at: e.start_at,
        cover_url: e.cover_url,
        price_from: e.price_from,
      }));
    } catch {
      /* không có thẻ cũng được */
    }
    return {
      session_id: null,
      reply: cards.length
        ? `(Chế độ thử: trợ lý AI chưa bật.) Bạn hỏi "${message.slice(0, 60)}". Đây là vài sự kiện sắp diễn ra:`
        : '(Chế độ thử: trợ lý AI chưa bật.) Hiện chưa có sự kiện nào sắp diễn ra.',
      cards,
      demo: true,
    };
  }

  async function ask(message) {
    try {
      return await window.api.post('/api/agent/chat', { session_id: state.session_id || undefined, message });
    } catch (err) {
      if (err.status === 404 || err.code === 'NOT_FOUND') return demoReply(message);
      throw err;
    }
  }

  async function send(text) {
    const message = text.trim();
    if (!message || sendBtn.disabled) return; // Enter và câu hỏi gợi ý cũng đi qua đây
    const target = recipient();
    if (draftRecipient !== undefined && draftRecipient !== target) {
      const name = target === null ? 'trợ lý AI' : 'nhân viên hỗ trợ';
      const confirmed = await window.ui.confirm(`Người nhận đã thay đổi. Gửi bản nháp này cho ${name}?`, {
        okText: 'Gửi',
      });
      if (!confirmed || sendBtn.disabled || recipient() !== target || input.value.trim() !== message) return;
    }
    draftRecipient = undefined;
    if (supportSender) {
      const session = state.support;
      input.value = '';
      autoSize();
      try {
        await supportSender(message); // tin của mình hiện khi server phát lại support:message
      } catch (err) {
        if (state.support !== session) return; // Không đưa tin riêng cho nhân viên vào phiên khác.
        if (!input.value) {
          input.value = message;
          draftRecipient = target;
          autoSize();
        }
        push({ role: 'system', text: err.message || 'Chưa gửi được tin nhắn.' });
      }
      return;
    }
    push({ role: 'user', text: message });
    input.value = '';
    autoSize();
    setBusy(true);
    try {
      const reply = await ask(message);
      if (reply.session_id) state.session_id = reply.session_id;
      statusEl.textContent = reply.demo ? 'Chế độ thử, trợ lý AI chưa bật' : 'Đang trực tuyến';
      push({ role: 'bot', text: reply.reply || 'Mình chưa có câu trả lời cho câu này.', cards: reply.cards || [] });
      // Agent đã tự chuyển sang nhân viên (tool handoff_to_staff): báo support-chat.js nối phiên hỗ trợ.
      if (reply.handoff && reply.handoff.support_session_id) {
        document.dispatchEvent(new CustomEvent('ss:support-requested', { detail: reply.handoff }));
      }
    } catch (err) {
      const msg =
        err.code === 'RATE_LIMITED'
          ? 'Bạn hỏi hơi nhanh, đợi một phút rồi thử lại nhé.'
          : err.code === 'AI_UNAVAILABLE'
            ? 'Trợ lý đang bận, bạn thử lại sau hoặc bấm "Gặp nhân viên".'
            : err.message || 'Chưa gửi được tin nhắn, thử lại nhé.';
      push({ role: 'system', text: msg });
    } finally {
      setBusy(false);
      input.focus();
    }
  }

  async function handoff() {
    if (handoffBtn.disabled) return;
    if (!loggedIn) {
      push({
        role: 'system',
        text: 'Đăng nhập để chat với nhân viên hỗ trợ.',
        link: { href: '/login', text: 'Đăng nhập' },
      });
      return;
    }
    setBusy(true);
    try {
      const body = { session_id: state.session_id || null };
      let res;
      try {
        res = await window.api.post('/api/agent/handoff', body);
      } catch (err) {
        if (err.status !== 404) throw err;
        res = await window.api.post('/api/support/request', body); // agent (P1.05) chưa bật
      }
      push({ role: 'system', text: 'Đã gửi yêu cầu. Nhân viên sẽ vào cuộc trò chuyện trong ít phút.' });
      document.dispatchEvent(new CustomEvent('ss:support-requested', { detail: res }));
    } catch (err) {
      push({
        role: 'system',
        text:
          err.status === 404
            ? 'Chat với nhân viên chưa mở. Bạn xem câu hỏi thường gặp trước nhé.'
            : err.message || 'Chưa kết nối được nhân viên.',
        link: err.status === 404 ? { href: '/faq', text: 'Xem FAQ' } : null,
      });
    } finally {
      setBusy(false);
    }
  }

  // ---------- Mở / đóng ----------
  function setOpen(open) {
    state.open = open;
    save();
    panel.hidden = !open;
    root.classList.toggle('is-open', open);
    fab.setAttribute('aria-expanded', String(open));
    if (open) {
      log.scrollTop = log.scrollHeight;
      input.focus();
    } else {
      fab.focus();
    }
  }

  function autoSize() {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
  }

  root.querySelectorAll('[data-chat-toggle]').forEach((b) => b.addEventListener('click', () => setOpen(panel.hidden)));
  handoffBtn.addEventListener('click', handoff);
  // Nút bất kỳ trên trang có data-chat-open sẽ mở khung chat (vd trang FAQ).
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-chat-open]')) setOpen(true);
  });
  resetBtn.addEventListener('click', () => {
    if (resetBtn.disabled) return;
    state = { session_id: null, items: [], open: true };
    save();
    log.querySelectorAll('.ss-chat-msg').forEach((n) => n.remove());
    if (welcome) welcome.hidden = false;
    statusEl.textContent = 'Hỏi về sự kiện, vé và lịch';
  });
  root.querySelectorAll('[data-chat-suggest]').forEach((b) => b.addEventListener('click', () => send(b.textContent)));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    send(input.value);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send(input.value);
    }
  });
  input.addEventListener('input', () => {
    if (!input.value.trim()) draftRecipient = undefined;
    else if (draftRecipient === undefined) draftRecipient = recipient();
    autoSize();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) setOpen(false);
  });

  updateControls();
  state.items.forEach(render);
  if (state.open) setOpen(true);

  // Cho support-chat.js (P6.05) dùng chung khung chat.
  window.ssChat = {
    push,
    open: () => setOpen(true),
    setStatus: (text) => {
      statusEl.textContent = text;
    },
    setSupportSender: (fn) => {
      restoring = false;
      supportSender = fn;
      updateControls();
    },
    getState: () => state,
    save,
  };
})(window, document);
