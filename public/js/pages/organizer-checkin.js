/* organizer-checkin.js — trang O06 (P5.07): quét QR (html5-qrcode) hoặc nhập mã tay → POST /api/organizer/checkin. */
(function ($) {
  'use strict';
  const page = document.getElementById('checkinPage');
  if (!page) return;
  const eventId = Number(page.dataset.eventId);
  const $result = $('#ciResult');
  const $submit = $('#manualForm [type="submit"]');
  let scanner = null;
  let mode = 'idle';
  let busy = false;

  function show(state, title, detail) {
    $result.attr('data-state', state);
    $result
      .find('.bi')
      .attr(
        'class',
        `bi ${state === 'ok' ? 'bi-check-circle-fill' : state === 'error' ? 'bi-x-circle-fill' : 'bi-qr-code'}`,
      );
    $('#ciTitle').text(title);
    $('#ciDetail').text(detail);
  }

  function log(ok, text) {
    const $log = $('#ciLog');
    $log.find('[data-empty]').remove();
    const time = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    $('<li class="py-1 border-bottom">')
      .append($('<i aria-hidden="true">').addClass(`bi me-1 ${ok ? 'bi-check2 text-success' : 'bi-x text-danger'}`))
      .append(document.createTextNode(`${time} · ${text}`))
      .prependTo($log);
    $log.children().slice(10).remove();
  }

  async function checkin(token, method) {
    if (busy) return false;
    busy = true;
    $submit.prop('disabled', true);
    $('#scanImage').prop('disabled', true);
    try {
      const d = await api.post('/api/organizer/checkin', { event_id: eventId, qr_token: token, method });
      show(
        'ok',
        `Hợp lệ: ${d.attendee_name}`,
        `${d.ticket_type} · check-in lúc ${String(d.checked_in_at).slice(11, 16)}`,
      );
      $('#ciCount').text(d.checked_in_count);
      $('#ciTotal').text(d.total);
      log(true, `${d.attendee_name} (${d.ticket_type})`);
      return true;
    } catch (err) {
      show('error', 'Từ chối', err.message);
      log(false, err.message);
      return false;
    } finally {
      busy = false;
      $submit.prop('disabled', false);
      $('#scanImage').prop('disabled', mode !== 'idle');
    }
  }

  $('#manualForm').on('submit', async function (e) {
    e.preventDefault();
    if (busy || mode === 'image') return;
    const input = this.elements.qr_token;
    const code = input.value.trim();
    if (!/^[0-9a-fA-F]{8,64}$/.test(code)) {
      show('error', 'Mã không hợp lệ', 'Mã vé gồm chữ số và chữ a–f, ít nhất 8 ký tự.');
      return;
    }
    const accepted = await checkin(code, 'manual');
    if (accepted && input.value.trim() === code) input.value = '';
    input.focus();
  });

  function setMode(next, hint) {
    mode = next;
    const camera = mode === 'starting' || mode === 'live' || mode === 'stopping';
    $('#scanStart')
      .toggleClass('d-none', camera)
      .prop('disabled', mode !== 'idle');
    $('#scanStop')
      .toggleClass('d-none', !camera)
      .prop('disabled', mode === 'stopping');
    $('#scanImage').prop('disabled', busy || mode !== 'idle');
    $('#scanHint').text(hint);
  }

  function canRead() {
    if (mode !== 'idle') return false;
    if (typeof window.Html5Qrcode === 'function') return true;
    setMode('idle', 'Không tải được thư viện đọc QR. Hãy nhập mã trên vé bằng tay.');
    return false;
  }

  function readCode(token) {
    if (busy || document.hidden) return;
    if (!/^[0-9a-f]{64}$/.test(token)) {
      show('error', 'Mã QR không hợp lệ', 'Hãy quét mã QR trên vé SEMS hoặc nhập mã tay.');
      return;
    }
    return checkin(token, 'qr');
  }

  function releaseVideo() {
    const video = document.querySelector('#qrReader video');
    video?.srcObject?.getTracks().forEach((track) => track.stop());
  }

  async function stopCamera() {
    if (mode === 'starting') {
      // Trình duyệt vẫn đang hỏi quyền. Dừng ngay sau khi có luồng, bỏ qua mọi mã trong lúc chờ.
      setMode('stopping', 'Đang chờ trình duyệt đóng camera…');
      return;
    }
    if (mode !== 'live') return;
    setMode('stopping', 'Đang tắt camera…');
    try {
      await scanner.stop();
    } catch {
      // Nếu thư viện dừng lỗi khi rời trang, vẫn phải trả camera cho thiết bị.
      releaseVideo();
    } finally {
      scanner = null;
      setMode('idle', 'Đã tắt camera. Bạn có thể chọn ảnh QR hoặc nhập mã tay.');
    }
  }

  $('#scanStart').on('click', async () => {
    if (!canRead()) return;
    if (!window.isSecureContext || !window.navigator.mediaDevices?.getUserMedia) {
      setMode('idle', 'Camera cần HTTPS và trình duyệt hỗ trợ quét. Hãy chọn ảnh QR hoặc nhập mã tay.');
      return;
    }
    setMode('starting', 'Hãy cho phép trình duyệt dùng camera.');
    try {
      const reader = new window.Html5Qrcode('qrReader');
      scanner = reader;
      let lastToken = '';
      let lastSeen = 0;
      await reader.start(
        { facingMode: 'environment' },
        {
          fps: 10,
          qrbox(width, height) {
            const size = Math.min(240, Math.floor(Math.min(width, height) * 0.8));
            return { width: size, height: size };
          },
        },
        (text) => {
          if (mode !== 'live' || scanner !== reader || document.hidden) return;
          const token = String(text).trim().toLowerCase();
          const now = Date.now();
          // Đếm từ khung hình gần nhất nhìn thấy vé, kể cả khi đang chờ phản hồi.
          if (token === lastToken && now - lastSeen < 3000) {
            lastSeen = now;
            return;
          }
          if (busy) return;
          lastToken = token;
          lastSeen = now;
          return readCode(token);
        },
        () => {},
      );
      const cancelled = mode === 'stopping' || document.hidden;
      setMode('live', 'Đưa mã QR trên vé vào khung. Tắt camera để chọn ảnh có sẵn.');
      if (cancelled) {
        await stopCamera();
      } else if (window.matchMedia('(max-width: 991.98px)').matches) {
        document.getElementById('ciResult').scrollIntoView({ block: 'start', behavior: 'instant' });
      }
    } catch {
      releaseVideo();
      scanner = null;
      setMode('idle', 'Không mở được camera. Kiểm tra quyền truy cập, chọn ảnh QR hoặc nhập mã tay.');
    }
  });

  $('#scanStop').on('click', stopCamera);
  window.addEventListener('pagehide', stopCamera);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopCamera();
  });

  $('#scanImage').on('click', () => {
    if (!busy && canRead()) document.getElementById('scanFile').click();
  });
  $('#scanFile').on('change', async function () {
    const file = this.files[0];
    this.value = '';
    if (!file || busy || !canRead()) return;
    setMode('image', 'Đang đọc mã QR trên thiết bị…');
    try {
      const reader = new window.Html5Qrcode('qrReader');
      const text = await reader.scanFile(file, false);
      await readCode(String(text).trim().toLowerCase());
    } catch {
      show('error', 'Không đọc được ảnh QR', 'Chọn ảnh rõ nét có một mã QR hoặc nhập mã trên vé.');
    } finally {
      setMode('idle', 'Ảnh QR được đọc ngay trên thiết bị. Bạn có thể chọn ảnh khác.');
    }
  });
})(jQuery);
