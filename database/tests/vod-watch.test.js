// P3.07 — chạy đúng JS của trang C13 với sự kiện video và đồng hồ điều khiển được.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { setImmediate: flush } = require('node:timers/promises');
const vm = require('node:vm');

const script = new vm.Script(readFileSync(path.join(__dirname, '../../public/js/pages/vod-watch.js'), 'utf8'));

function element(props = {}) {
  return Object.assign(new EventTarget(), props, {
    emit(name) {
      this.dispatchEvent(new Event(name));
    },
  });
}

async function player({ apple = false, loggedIn = true, resume = 0, put = async () => {} } = {}) {
  const video = element({
    readyState: 0,
    currentTime: 0,
    canPlayType: () => 'maybe',
    play: async () => video.emit('playing'),
    getBoundingClientRect: () => ({ top: 10, bottom: 190 }),
  });
  const chapters = [0, 4, 8].map((start) =>
    element({
      dataset: { seek: String(start) },
      classList: { toggle() {} },
      setAttribute(name, value) {
        this[name] = value;
      },
      removeAttribute(name) {
        delete this[name];
      },
    }),
  );
  const button = element();
  const label = {};
  const retry = element();
  const error = { querySelector: () => retry };
  const nodes = {
    '[data-player]': video,
    '[data-player-error]': error,
    '[data-player-error-text]': {},
    '[data-player-loading]': {},
    '[data-resume]': button,
    '[data-resume-text]': label,
  };
  const page = {
    dataset: { videoId: '1', loggedIn: loggedIn ? '1' : '0' },
    querySelector: (selector) => nodes[selector],
    querySelectorAll: () => chapters,
  };
  const document = element({ querySelector: () => page, visibilityState: 'hidden' });
  const writes = [];
  const timers = new Map();
  const window = {
    navigator: { vendor: apple ? 'Apple Computer, Inc.' : 'Google Inc.' },
    innerHeight: 640,
    api: {
      get: async () => ({ hls_url: 'test.m3u8', resume_seconds: resume }),
      put: async (url, body) => {
        writes.push([url, body.position_seconds]);
        await put();
      },
    },
    Hls: class {
      static isSupported = () => true;
      static Events = { ERROR: 'error' };
      on(event, handler) {
        this[event] = handler;
      }
      loadSource(url) {
        this.url = url;
      }
      attachMedia(media) {
        media.hls = this;
      }
      destroy() {
        this.destroyed = true;
      }
    },
    setInterval(fn, ms) {
      timers.set(fn, ms);
      return fn;
    },
    clearInterval: (fn) => timers.delete(fn),
  };
  script.runInNewContext({ window, document });
  await flush();
  return { video, document, chapters, button, label, retry, error, writes, timers };
}

test('Safari dùng HLS gốc, Chrome dùng hls.js dù cả hai đều báo maybe', async () => {
  const safari = await player({ apple: true });
  assert.equal(safari.video.src, 'test.m3u8');
  assert.equal(safari.video.hls, undefined);
  const { video, retry, error } = await player();
  const first = video.hls;
  assert.equal(first.url, 'test.m3u8');
  first.error('error', { fatal: true });
  assert.equal(error.hidden, false);
  retry.emit('click');
  await flush();
  assert.equal(first.destroyed, true);
  assert.notEqual(video.hls, first);
  assert.equal(error.hidden, true);
});

test('Khách chọn chương lúc đang tải chỉ nhảy tới chương cuối đã chọn và không ghi lịch sử', async () => {
  const { video, chapters, timers, writes } = await player({ loggedIn: false });
  chapters[1].emit('click');
  chapters[2].emit('click');
  video.readyState = 1;
  video.emit('loadedmetadata');
  assert.equal(video.currentTime, 8);
  assert.equal(chapters[2]['aria-current'], 'true');
  video.currentTime = 7.9;
  video.emit('timeupdate');
  assert.equal(chapters[1]['aria-current'], 'true');
  assert.equal(chapters[2]['aria-current'], undefined);
  assert.equal(timers.size, 0);
  video.emit('pause');
  assert.deepEqual(writes, []);
});

test('Ẩn trang trước lần phát đầu tiên không làm mất mốc xem tiếp, kể cả dưới 5 giây', async () => {
  const { video, document, button, label, timers, writes } = await player({ resume: 3 });
  video.readyState = 1;
  video.emit('loadedmetadata');
  document.emit('visibilitychange');
  video.emit('pause');
  assert.deepEqual(writes, []);
  assert.equal(button.hidden, false);
  assert.equal(label.textContent, 'Xem tiếp từ 0:03');
  button.emit('click');
  assert.equal(video.currentTime, 3);
  assert.equal(button.hidden, true);
  video.emit('playing');
  assert.deepEqual([...timers.values()], [15000]);
  video.currentTime = 5.8;
  video.emit('ended');
  assert.equal(timers.size, 0);
  assert.deepEqual(writes, [['/api/videos/1/progress', 5]]);
});

test('Chờ lần lưu trước và gửi mốc mới nhất, kể cả khi tua ngược', async () => {
  const pending = Promise.withResolvers();
  const { video, document, timers, writes } = await player({ put: () => pending.promise });
  video.emit('playing');
  video.currentTime = 15;
  const [tick] = timers.keys();
  const save = tick();
  video.currentTime = 18;
  document.emit('visibilitychange');
  video.currentTime = 6;
  video.emit('pause');
  assert.equal(writes.length, 1);
  pending.resolve();
  await save;
  document.emit('visibilitychange');
  assert.deepEqual(
    writes.map(([, pos]) => pos),
    [15, 6],
  );
});

test('Sau lỗi mạng vẫn gửi lại được cùng vị trí khi dừng', async () => {
  let fail = true;
  const { video, timers, writes } = await player({
    put: async () => {
      if (fail) throw new Error('Mất mạng');
    },
  });
  video.emit('playing');
  video.currentTime = 15.2;
  const [tick] = timers.keys();
  await tick();
  fail = false;
  video.emit('pause');
  await flush();
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1], writes[0]);
});
