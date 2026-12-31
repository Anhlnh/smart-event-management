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
  let pendingSeek = null;
  let hasPlayed = false;
  let lastSaved = -1;
  let pendingSave = null;
  let saving = false;
  let saveTimer = null;

  function fmtTime(total) {
    const s = Math.max(0, Math.floor(total));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
  }

  function showError(message) {
    stopTimer();
    hasPlayed = false;
    resumeBtn.hidden = true;
    loadingEl.hidden = true;
    errorText.textContent = message;
    errorEl.hidden = false;
  }

  // ------------------------------------------------------------------ phát
  function attach(url) {
    // Chrome cũng có thể trả "maybe" nhưng không phát được một số luồng Cloudinary.
    const native = video.canPlayType('application/vnd.apple.mpegurl');
    const supported = window.Hls?.isSupported();
    if (native && (window.navigator.vendor?.startsWith('Apple') || !supported)) {
      video.src = url;
      return;
    }
    if (supported) {
      // CSP của SEMS không cho khởi tạo worker từ blob.
      hls = new window.Hls({ enableWorker: false });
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
    hls?.destroy();
    hls = null;
    pendingSeek = null;
    resumeBtn.hidden = true;
    errorEl.hidden = true;
    loadingEl.hidden = false;
    try {
      const data = await window.api.get(`/api/videos/${encodeURIComponent(videoId)}/stream`);
      resumeAt = Number(data.resume_seconds) || 0;
      if (resumeAt > 0) {
        resumeText.textContent = `Xem tiếp từ ${fmtTime(resumeAt)}`;
        resumeBtn.hidden = false;
      }
      attach(data.hls_url);
    } catch (err) {
      showError(err.message || 'Không phát được video lúc này.');
    }
  }

  function seek(seconds) {
    if (!Number.isFinite(seconds) || !errorEl.hidden) return;
    if (video.readyState < 1) {
      pendingSeek = seconds;
      return;
    }
    pendingSeek = null;
    video.currentTime = seconds;
    video.play().catch(() => {});
    const rect = video.getBoundingClientRect();
    if (rect.top < 0 || rect.bottom > window.innerHeight) video.scrollIntoView({ block: 'center' });
  }

  // ------------------------------------------------------------------ chương
  function markChapter() {
    if (!chapterButtons.length) return;
    const t = video.currentTime;
    let current = null;
    chapterButtons.forEach((b) => {
      if (Number(b.dataset.seek) <= t) current = b;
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
  function stopTimer() {
    window.clearInterval(saveTimer);
    saveTimer = null;
  }

  async function saveProgress() {
    // Đổi tab trước lần phát đầu tiên không được ghi đè vị trí cũ bằng 0.
    if (!loggedIn || !hasPlayed || !Number.isFinite(video.currentTime)) return;
    pendingSave = Math.floor(video.currentTime);
    if (saving) return;
    saving = true;
    // Chỉ gửi một yêu cầu mỗi lúc. Nếu người xem tua trong lúc chờ, giữ mốc mới nhất.
    while (pendingSave !== null) {
      const pos = pendingSave;
      pendingSave = null;
      if (pos === lastSaved) continue;
      try {
        await window.api.put(`/api/videos/${encodeURIComponent(videoId)}/progress`, { position_seconds: pos });
        lastSaved = pos;
      } catch {
        // Mốc chưa lưu được sẽ có thể gửi lại khi dừng hoặc ở chu kỳ sau.
      }
    }
    saving = false;
  }

  video.addEventListener('playing', () => {
    hasPlayed = true;
    loadingEl.hidden = true;
    resumeBtn.hidden = true;
    if (loggedIn && !saveTimer) saveTimer = window.setInterval(saveProgress, SAVE_EVERY_MS);
  });
  video.addEventListener('loadedmetadata', () => {
    loadingEl.hidden = true;
    if (pendingSeek !== null) seek(pendingSeek);
    markChapter();
  });
  video.addEventListener('waiting', () => {
    if (errorEl.hidden) loadingEl.hidden = false;
  });
  video.addEventListener('canplay', () => {
    loadingEl.hidden = true;
  });
  ['pause', 'ended'].forEach((ev) =>
    video.addEventListener(ev, () => {
      stopTimer();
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
