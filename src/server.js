// Điểm khởi động: tạo HTTP server, gắn Socket.IO, lắng nghe cổng.
const http = require('http');
const env = require('./config/env');
const app = require('./app');
const { initSockets } = require('./sockets');

const server = http.createServer(app);
const io = initSockets(server, app.get('sessionMiddleware'));
app.set('io', io); // service lấy io qua req.app.get('io') hoặc require('./sockets').getIo()

server.listen(env.port, () => {
  console.info(`SEMS chạy tại ${env.appUrl} (môi trường: ${env.nodeEnv})`);
});
