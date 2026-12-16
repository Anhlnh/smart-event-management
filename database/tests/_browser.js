// Trình duyệt giả cho kiểm thử: giữ cookie, lấy CSRF token từ <meta name="csrf-token">, gửi form hoặc JSON.
//   const b = new Browser(base); await b.login('organizer@sems.local'); await b.api('POST', '/api/x', { a: 1 });
class Browser {
  constructor(base) {
    this.base = base;
    this.cookies = new Map();
    this.token = null;
  }

  async req(path, { method = 'GET', form, json, headers = {}, body: rawBody } = {}) {
    const h = { ...headers, cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') };
    let body = rawBody;
    if (form) {
      h['content-type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(form).toString();
    }
    if (json !== undefined) {
      h['content-type'] = 'application/json';
      body = JSON.stringify(json);
    }
    const res = await fetch(this.base + path, { method, headers: h, body, redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      this.cookies.set(pair.slice(0, i), pair.slice(i + 1));
    }
    const text = await res.text();
    let data = null;
    if ((res.headers.get('content-type') || '').includes('json')) data = JSON.parse(text);
    return { status: res.status, location: res.headers.get('location'), headers: res.headers, html: text, data };
  }

  async csrf(path = '/') {
    const page = await this.req(path);
    const m = page.html.match(/name="csrf-token" content="([a-f0-9]+)"/);
    this.token = m ? m[1] : null;
    return this.token;
  }

  async post(path, form) {
    const _csrf = await this.csrf(path);
    return this.req(path, { method: 'POST', form: { ...form, _csrf } });
  }

  /** Gọi API JSON có header X-CSRF-Token (giống public/js/api.js). */
  async api(method, path, json) {
    if (!this.token) await this.csrf('/');
    return this.req(path, { method, json, headers: method === 'GET' ? {} : { 'X-CSRF-Token': this.token } });
  }

  async login(email, password = 'Demo@123') {
    const r = await this.post('/login', { email, password });
    if (r.status !== 302) throw new Error(`Đăng nhập ${email} thất bại (${r.status})`);
    await this.csrf('/');
    return r;
  }
}

/** Chạy app trong tiến trình ở cổng ngẫu nhiên. Trả { base, close }. */
function startApp() {
  const app = require('../../src/app');
  const server = app.listen(0);
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

module.exports = { Browser, startApp };
