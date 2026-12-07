/* api.js — gọi API theo format { ok, data, meta } / { ok:false, error }. Tự gắn CSRF token.
   Dùng: const events = await api.get('/api/events', { page: 2 });
         await api.post('/api/tickets/register', { ticket_type_id: 3, quantity: 1 });
         await api.upload('/api/organizer/events/5/documents', formData);
   Lỗi ném ra ApiError có .code, .details — bắt bằng try/catch rồi ui.toast(err.message, 'error'). */
(function (window) {
  'use strict';

  class ApiError extends Error {
    constructor(code, message, status, details) {
      super(message);
      this.code = code;
      this.status = status;
      this.details = details;
    }
  }

  function csrfToken() {
    const meta = document.querySelector('meta[name="csrf-token"]');
    return meta ? meta.getAttribute('content') : '';
  }

  async function request(method, url, { query, body, form } = {}) {
    let fullUrl = url;
    if (query) {
      const params = new URLSearchParams();
      Object.entries(query).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') params.set(k, v);
      });
      const qs = params.toString();
      if (qs) fullUrl += (url.includes('?') ? '&' : '?') + qs;
    }

    const headers = { Accept: 'application/json' };
    if (method !== 'GET') headers['X-CSRF-Token'] = csrfToken();
    let payload;
    if (form) {
      payload = form; // FormData: trình duyệt tự đặt Content-Type multipart
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }

    let res;
    try {
      res = await fetch(fullUrl, { method, headers, body: payload, credentials: 'same-origin' });
    } catch {
      throw new ApiError('NETWORK', 'Không kết nối được máy chủ, kiểm tra mạng và thử lại', 0);
    }

    let json;
    try {
      json = await res.json();
    } catch {
      throw new ApiError('INTERNAL', 'Máy chủ trả về dữ liệu không hợp lệ', res.status);
    }
    if (!json.ok) {
      const err = json.error || {};
      throw new ApiError(err.code || 'INTERNAL', err.message || 'Đã có lỗi xảy ra', res.status, err.details);
    }
    return json.meta ? { data: json.data, meta: json.meta } : json.data;
  }

  window.api = {
    ApiError,
    get: (url, query) => request('GET', url, { query }),
    post: (url, body) => request('POST', url, { body }),
    put: (url, body) => request('PUT', url, { body }),
    del: (url) => request('DELETE', url),
    upload: (url, formData) => request('POST', url, { form: formData }),
  };
})(window);
