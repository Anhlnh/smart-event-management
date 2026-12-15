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
  // AI01: nạp kho tìm kiếm vào ai-service. ai-service tắt thì /api/search tự dùng FULLTEXT, server vẫn chạy bình thường.
  require('./modules/events/events.search')
    .rebuildIndex()
    .then((n) => console.info(`[AI01] đã lập chỉ mục ${n} tài liệu`))
    .catch((err) => console.warn(`[AI01] chưa lập chỉ mục (${err.message}); tìm kiếm dùng FULLTEXT`));
});
