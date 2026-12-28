// Điểm khởi động: tạo HTTP server, gắn Socket.IO, lắng nghe cổng.
const http = require('http');
const env = require('./config/env');
const app = require('./app');
const { initSockets } = require('./sockets');

const server = http.createServer(app);
const io = initSockets(server, app.get('sessionMiddleware'));
app.set('io', io); // service lấy io qua req.app.get('io') hoặc require('./sockets').getIo()

function onListening() {
  console.info(`SEMS chạy tại ${env.appUrl} (môi trường: ${env.nodeEnv})`);
  require('./services/jobs').start(); // huỷ đơn quá hạn, kết thúc sự kiện đã qua, nhắc lịch 8:00 (P4.05, F22, P6.06)
  // AI01: nạp kho tìm kiếm vào ai-service. ai-service tắt thì /api/search tự tìm theo từ khoá, server vẫn chạy bình thường.
  require('./modules/events/events.search')
    .rebuildIndex()
    .then((n) => console.info(`[AI01] đã lập chỉ mục ${n} tài liệu`))
    .catch((err) => console.warn(`[AI01] chưa lập chỉ mục (${err.message}); tìm kiếm dùng từ khoá`));
}

// Lần khởi động đầu, bảng sessions được tạo bất đồng bộ. Chỉ báo sẵn sàng sau khi có thể lưu phiên.
app
  .get('sessionStore')
  .onReady()
  .then(() => server.listen(env.port, onListening))
  .catch((err) => {
    console.error('[SEMS] Không khởi tạo được kho phiên MySQL.', err.code || 'Kiểm tra kết nối và quyền tạo bảng.');
    process.exit(1);
  });
