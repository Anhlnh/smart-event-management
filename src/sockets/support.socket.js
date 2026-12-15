// Socket chat hỗ trợ (P6.05). Sự kiện: docs/API_CONTRACT.md mục 6. Nghiệp vụ ở src/modules/support/support.service.js.
// Client gửi support:accept / support:message / support:close kèm ack(cb) → { ok, data? , error? }.
const supportService = require('../modules/support/support.service');
const AppError = require('../utils/AppError');

function handle(socket, fn) {
  return async (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    const user = socket.data.user;
    if (!user) return reply({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Vui lòng đăng nhập' } });
    const id = Number(payload && payload.support_session_id);
    if (!Number.isInteger(id) || id < 1) {
      return reply({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Mã phiên không hợp lệ' } });
    }
    try {
      reply({ ok: true, data: await fn(user, id, payload) });
    } catch (err) {
      if (!err.code || !err.status) console.error('[support.socket]', err);
      reply({
        ok: false,
        error: { code: err.code || 'INTERNAL', message: err.status ? err.message : 'Có lỗi xảy ra' },
      });
    }
  };
}

const RATE_WINDOW_MS = 10000;
const RATE_MAX = 8; // tối đa 8 tin / 10 giây mỗi kết nối

module.exports = function registerSupport(io, socket) {
  const sent = [];
  const user = socket.data.user;
  if (!user) return;
  supportService
    .roomsFor(user)
    .then((rooms) => rooms.forEach((r) => socket.join(r)))
    .catch((err) => console.error('[support.socket] rooms', err.message));

  socket.on(
    'support:accept',
    handle(socket, (u, id) => {
      if (u.role !== 'admin') throw AppError.forbidden('Chỉ nhân viên mới nhận được phiên');
      return supportService.accept(u, id);
    }),
  );
  socket.on(
    'support:message',
    handle(socket, (u, id, p) => {
      const now = Date.now();
      while (sent.length && now - sent[0] > RATE_WINDOW_MS) sent.shift();
      if (sent.length >= RATE_MAX) throw new AppError('RATE_LIMITED', 'Bạn gửi hơi nhanh, đợi vài giây nhé', 429);
      sent.push(now);
      return supportService.sendMessage(u, id, p.content);
    }),
  );
  socket.on(
    'support:close',
    handle(socket, (u, id) => supportService.close(u, id)),
  );
};
