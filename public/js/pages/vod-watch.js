/* vod-watch.js — trình xem video C13 (P3.07, F17).
   1. GET /api/videos/:id/stream → { hls_url, chapters, resume_seconds } (server đã kiểm tra quyền).
   2. Safari phát HLS gốc (canPlayType); trình duyệt khác dùng hls.js nếu Hls.isSupported().
   3. Nút chương (data-seek) tua tới giây tương ứng; chương đang phát được tô đậm.
   4. Đã đăng nhập: lưu vị trí mỗi 15 giây khi đang phát và khi dừng (PUT /api/videos/:id/progress);
      có vị trí cũ thì hiện nút "Xem tiếp từ mm:ss". */
(function (window, document) {
  'use strict';

  const page = document.querySelector('[data-watch]');
  if (!page || !window.api) return;
  const video = page.querySelector('[data-player]');
  const videoId = page.dataset.videoId;
  const loggedIn = page.dataset.loggedIn === '1';
  const chapterButtons = Array.from(page.querySelectorAll('[data-seek]'));

  // Khoá: không có <video>, chỉ có khung thông báo do server render.
  if (!video) return;

  const loadingEl = page.querySelector('[data-player-loading]');
  const errorEl = page.querySelector('[data-player-error]');
  const errorText = page.querySelector('[data-player-error-text]');
  const resumeBtn = page.querySelector('[data-resume]');
  const resumeText = page.querySelector('[data-resume-text]');
  const SAVE_EVERY_MS = 15000;

  let hls = null;
  let resumeAt = 0;
  let lastSaved = -1;
  let saveTimer = null;

  function fmtTime(total) {
    const s = Math.max(0, Math.floor(total));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
  }

  function showError(message) {
    loadingEl.hidden = true;
    errorText.textContent = message;
    errorEl.hidden = false;
  }

  // ------------------------------------------------------------------ phát
  function attach(url) {
    if (hls) {
      hls.destroy();
      hls = null;
    }
    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = url; // Safari / iOS: HLS gốc
      return;
    }
    if (window.Hls && window.Hls.isSupported()) {
      hls = new window.Hls();
      hls.on(window.Hls.Events.ERROR, (_e, data) => {
        if (data.fatal) showError('Không tải được video. Kiểm tra mạng rồi thử lại.');
      });
      hls.loadSource(url);
      hls.attachMedia(video);
      return;
    }
    showError('Trình duyệt này chưa hỗ trợ phát video HLS. Bạn thử Chrome, Edge, Firefox hoặc Safari mới nhé.');
  }

  async function load() {
    errorEl.hidden = true;
    loadingEl.hidden = false;
    try {
      const data = await window.api.get(`/api/videos/${encodeURIComponent(videoId)}/stream`);
      resumeAt = Number(data.resume_seconds) || 0;
      if (resumeAt > 5) {
        resumeText.textContent = `Xem tiếp từ ${fmtTime(resumeAt)}`;
        resumeBtn.hidden = false;
      }
      attach(data.hls_url);
    } catch (err) {
      showError(err.message || 'Không phát được video lúc này.');
    }
  }

  function seek(seconds) {
    if (!Number.isFinite(seconds)) return;
    const go = () => {
      video.currentTime = seconds;
      video.play().catch(() => {});
    };
    if (video.readyState >= 1) go();
    else video.addEventListener('loadedmetadata', go, { once: true });
  }

  // ------------------------------------------------------------------ chương
  function markChapter() {
    if (!chapterButtons.length) return;
    const t = video.currentTime;
    let current = null;
    chapterButtons.forEach((b) => {
      if (Number(b.dataset.seek) <= t + 0.5) current = b;
    });
    chapterButtons.forEach((b) => {
      const on = b === current;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    });
  }

  chapterButtons.forEach((b) => b.addEventListener('click', () => seek(Number(b.dataset.seek))));

  // ------------------------------------------------------------------ lưu vị trí
  async function saveProgress() {
    if (!loggedIn) return;
    const pos = Math.floor(video.currentTime || 0);
    if (pos === lastSaved) return;
    lastSaved = pos;
    try {
      await window.api.put(`/api/videos/${encodeURIComponent(videoId)}/progress`, { position_seconds: pos });
    } catch {
      // Lưu vị trí là phụ: lỗi mạng tạm thời không làm phiền người xem.
    }
  }

  video.addEventListener('playing', () => {
    loadingEl.hidden = true;
    resumeBtn.hidden = true;
    if (loggedIn && !saveTimer) saveTimer = window.setInterval(saveProgress, SAVE_EVERY_MS);
  });
  video.addEventListener('loadedmetadata', () => {
    loadingEl.hidden = true;
  });
  video.addEventListener('waiting', () => {
    loadingEl.hidden = false;
  });
  video.addEventListener('canplay', () => {
    loadingEl.hidden = true;
  });
  ['pause', 'ended'].forEach((ev) =>
    video.addEventListener(ev, () => {
      window.clearInterval(saveTimer);
      saveTimer = null;
      saveProgress();
    }),
  );
  video.addEventListener('timeupdate', markChapter);
  video.addEventListener('error', () => {
    if (!hls) showError('Không phát được video lúc này.');
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveProgress();
  });

  resumeBtn.addEventListener('click', () => {
    resumeBtn.hidden = true;
    seek(resumeAt);
  });
  errorEl.querySelector('[data-action="retry"]').addEventListener('click', load);

  load();
})(window, document);
