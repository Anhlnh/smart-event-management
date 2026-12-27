// Socket Q&A (P6.07). Sự kiện: docs/API_CONTRACT.md mục 6. Khách chưa đăng nhập cũng dùng được.
// voter_key: 'u:<user_id>' hoặc 's:<id session express>' (trang /qa/:code đã lưu session cho khách).
const qaService = require('../modules/qa/qa.service');
const AppError = require('../utils/AppError');

function voterKey(socket) {
  const user = socket.data.user;
  return user ? `u:${user.id}` : `s:${socket.request.sessionID}`;
}

function wrap(fn) {
  return async (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    try {
      reply(await fn(payload || {}));
    } catch (err) {
      if (!err.status) console.error('[qa.socket]', err);
      reply({
        ok: false,
        error: {
          code: err.status ? err.code : 'INTERNAL',
          message: err.status ? err.message : 'Có lỗi xảy ra',
          details: err.details,
        },
      });
    }
  };
}

module.exports = function registerQa(io, socket) {
  const actor = () => ({ user: socket.data.user, voterKey: voterKey(socket) });
  let joinedId = null;
  let joinVersion = 0;
  let questionsVersion = 0;

  // Một bản cập nhật của phòng có thể tới máy khách trong lúc chờ dữ liệu ban đầu.
  socket.onAnyOutgoing((event) => {
    if (event === 'qa:questions') questionsVersion++;
  });

  socket.on(
    'qa:join',
    wrap(async ({ code }) => {
      if (typeof code !== 'string' || code.trim().length < 3 || code.trim().length > 12) {
        throw AppError.notFound('Không tìm thấy phiên hỏi đáp');
      }
      const version = ++joinVersion;
      const s = await qaService.getByCode(code);
      if (version !== joinVersion) throw AppError.conflict('Đã chuyển phiên hỏi đáp');
      if (joinedId && joinedId !== s.id) socket.leave(qaService.room(joinedId));
      joinedId = s.id;
      socket.join(qaService.room(s.id));
      const beforeRead = questionsVersion;
      const [questions, voted] = await Promise.all([
        qaService.listQuestions(s.id),
        qaService.votedIds(s.id, voterKey(socket)),
      ]);
      if (version !== joinVersion) throw AppError.conflict('Đã chuyển phiên hỏi đáp');
      if (questionsVersion === beforeRead) socket.emit('qa:questions', { questions });
      return {
        qa_session_id: s.id,
        title: s.title,
        status: s.status,
        voted,
      };
    }),
  );

  socket.on(
    'qa:ask',
    wrap(async (p) => {
      if (!joinedId || joinedId !== p.qa_session_id) throw AppError.forbidden('Hãy vào đúng phiên hỏi đáp');
      await qaService.ask(actor(), p);
      return { ok: true };
    }),
  );

  socket.on(
    'qa:vote',
    wrap(async ({ question_id: id }) => {
      if (!joinedId) throw AppError.forbidden('Hãy vào phiên hỏi đáp trước khi thích câu hỏi');
      return { ok: true, ...(await qaService.vote(actor(), joinedId, id)) };
    }),
  );
};
