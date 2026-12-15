// Controller Q&A (P6.07). Trang C27; hỏi và thích qua Socket.IO (src/sockets/qa.socket.js).
const qaService = require('./qa.service');
const AppError = require('../../utils/AppError');

/** GET /qa/:code — C27 */
async function roomPage(req, res) {
  if (req.validationErrors) throw AppError.notFound('Không tìm thấy phiên hỏi đáp');
  const qa = await qaService.getByCode(req.params.code);
  // Khách: lưu session để socket có id cố định làm voter_key (mỗi khách thích một lần).
  if (!req.session.user) req.session.qaGuest = true;
  res.render('pages/qa/room', { title: `Hỏi đáp: ${qa.title}`, qa });
}

module.exports = { roomPage };
