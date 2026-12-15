// Socket Q&A (P6.07). Sự kiện: docs/API_CONTRACT.md mục 6. Khách chưa đăng nhập cũng dùng được.
// voter_key: 'u:<user_id>' hoặc 's:<id session express>' (trang /qa/:code đã lưu session cho khách).
const qaService = require('../modules/qa/qa.service');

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
          code: err.code || 'INTERNAL',
          message: err.status ? err.message : 'Có lỗi xảy ra',
          details: err.details,
        },
      });
    }
  };
}

module.exports = function registerQa(io, socket) {
  const actor = () => ({ user: socket.data.user, voterKey: voterKey(socket) });

  socket.on(
    'qa:join',
    wrap(async ({ code }) => {
      const s = await qaService.getByCode(code);
      socket.join(qaService.room(s.id));
      socket.emit('qa:questions', { questions: await qaService.listQuestions(s.id) });
      return {
        qa_session_id: s.id,
        title: s.title,
        status: s.status,
        voted: await qaService.votedIds(s.id, voterKey(socket)),
      };
    }),
  );

  socket.on(
    'qa:ask',
    wrap(async (p) => {
      await qaService.ask(actor(), { ...p, qa_session_id: Number(p.qa_session_id) });
      return { ok: true };
    }),
  );

  socket.on(
    'qa:vote',
    wrap(async ({ question_id: id }) => ({ ok: true, ...(await qaService.vote(actor(), Number(id))) })),
  );
};
