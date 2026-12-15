// Khởi tạo Socket.IO dùng chung session với Express. Tên sự kiện và phòng: docs/API_CONTRACT.md mục 6.
// Mỗi module đăng ký handler riêng trong src/sockets/<module>.socket.js rồi thêm vào mảng HANDLERS.
const { Server } = require('socket.io');

let io = null;

// Thêm handler module mới vào mảng dưới đây.
const HANDLERS = [require('./support.socket'), require('./qa.socket')]; // P6.05, P6.07

function initSockets(httpServer, sessionMiddleware) {
  io = new Server(httpServer);
  io.engine.use(sessionMiddleware);

  io.on('connection', (socket) => {
    const user = socket.request.session?.user || null;
    socket.data.user = user;
    if (user) socket.join(`user:${user.id}`);
    if (user?.role === 'admin') socket.join('admins');

    for (const register of HANDLERS) register(io, socket);
  });

  return io;
}

/** Lấy io ở service: require('../../sockets').getIo().to(`user:${id}`).emit('notification:new', n) */
function getIo() {
  if (!io) throw new Error('Socket.IO chưa khởi tạo');
  return io;
}

module.exports = { initSockets, getIo };
