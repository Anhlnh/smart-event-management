/* organizer-checkin.js — trang O06 (P5.07): quét QR (html5-qrcode) hoặc nhập mã tay → POST /api/organizer/checkin. */
(function ($) {
  'use strict';
  const page = document.getElementById('checkinPage');
  if (!page) return;
  const eventId = Number(page.dataset.eventId);
  const $result = $('#ciResult');
  const $submit = $('#manualForm [type="submit"]');
  let scanner = null;
  let busy = false;
  let lastToken = '';
  let lastAt = 0;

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
    const now = Date.now();
    // Camera đọc liên tục: bỏ qua cùng một mã trong 3 giây và khi đang chờ server
    if (busy || (method === 'qr' && token === lastToken && now - lastAt < 3000)) return false;
    busy = true;
    $submit.prop('disabled', true);
    lastToken = token;
    lastAt = now;
    try {
      const res = await api.post('/api/organizer/checkin', { event_id: eventId, qr_token: token, method });
      const d = res;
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
    }
  }

  $('#manualForm').on('submit', async function (e) {
    e.preventDefault();
    if (busy) return;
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

  $('#scanStart').on('click', async () => {
    if (typeof window.Html5Qrcode === 'undefined') {
      ui.toast('Không tải được thư viện quét QR. Hãy dùng ô nhập mã tay.', 'error');
      return;
    }
    scanner = scanner || new window.Html5Qrcode('qrReader');
    try {
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 240, height: 240 } },
        (text) => checkin(String(text).trim(), 'qr'),
        () => {},
      );
      $('#scanStart').addClass('d-none');
      $('#scanStop').removeClass('d-none');
    } catch {
      ui.toast('Không mở được camera. Kiểm tra quyền camera của trình duyệt.', 'error');
    }
  });

  $('#scanStop').on('click', async () => {
    if (scanner) await scanner.stop().catch(() => {});
    $('#scanStop').addClass('d-none');
    $('#scanStart').removeClass('d-none');
  });
})(jQuery);
