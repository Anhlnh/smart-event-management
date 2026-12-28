#!/usr/bin/env node
// P6.02, P6.10 — thử từ phía người dùng, không cần .env, tài khoản hoặc quyền quản trị Render.
const usage = 'Cách dùng: npm run deploy:check -- <URL gốc> <SHA 8 hoặc 40 ký tự, bỏ qua được khi thử local>';

async function checkSite(address, commit, request = fetch) {
  if (!URL.canParse(address)) throw new Error(usage);
  const url = new URL(address);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.href !== url.origin + '/') throw new Error(usage);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw new Error('Website cần HTTPS.');
  if ((!local || commit !== undefined) && !/^[0-9a-f]{8}(?:[0-9a-f]{32})?$/i.test(commit || '')) throw new Error(usage);

  async function read(path, json = false) {
    try {
      const res = await request(new URL(path, url), {
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(75000),
      });
      if (res.status !== 200) throw new Error('HTTP ' + res.status);
      return json ? await res.json() : await res.text();
    } catch (err) {
      // Không ghi nội dung trang, cookie hoặc thông tin kết nối ra log.
      const reason = /^HTTP \d{3}$/.test(err.message) ? err.message : err.cause?.code || err.name;
      throw new Error(`${path} — ${reason}`, { cause: err });
    }
  }

  const health = await read('/healthz', true);
  if (health?.ok !== true || health.data?.status !== 'up') throw new Error('/healthz không báo SEMS đang chạy.');
  const events = await read('/api/events?limit=1', true);
  const total = events?.meta?.total;
  if (
    events?.ok !== true ||
    !Number.isSafeInteger(total) ||
    total < 0 ||
    !Array.isArray(events.data) ||
    events.data.length !== Math.min(1, total) ||
    events.data.some(
      (event) =>
        !Number.isSafeInteger(event?.id) || event.id <= 0 || typeof event.title !== 'string' || !event.title.trim(),
    )
  ) {
    throw new Error('API sự kiện trả dữ liệu không hợp lệ.');
  }

  // env.assetVersion trên Render lấy 8 ký tự đầu của RENDER_GIT_COMMIT.
  const expected = commit?.slice(0, 8).toLowerCase();
  let version;
  for (const path of ['/', '/login']) {
    const html = await read(path);
    const css = html.match(/href="\/css\/app\.css\?v=([\w-]+)"/)?.[1];
    const js = html.match(/src="\/js\/api\.js\?v=([\w-]+)"/)?.[1];
    if (!css || css !== js || (version && version !== css)) {
      throw new Error(`${path} — thiếu hoặc không khớp phiên bản CSS và JS.`);
    }
    version = css;
  }
  if (expected && version !== expected)
    throw new Error(`Đang chạy ${version}, cần ${expected}. Kiểm tra deploy trên Render.`);
  return { total, version };
}

if (require.main === module) {
  checkSite(process.argv[2], process.argv[3])
    .then(({ total, version }) => {
      console.info(`✔ SEMS — /healthz, API (${total} sự kiện), trang chủ và đăng nhập. Phiên bản ${version}.`);
      if (!process.argv[3]) console.info('Kiểm tra local, chưa đối chiếu commit.');
    })
    .catch((err) => {
      console.error('✘ deploy:check —', err.message);
      process.exitCode = 1;
    });
}

module.exports = { checkSite };
