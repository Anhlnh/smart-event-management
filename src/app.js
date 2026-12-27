// Cấu hình Express. Thêm route mới ở src/routes/index.js, KHÔNG ở đây.
const path = require('path');
const express = require('express');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const helmet = require('helmet');

const env = require('./config/env');
const db = require('./config/db');
const csrf = require('./middlewares/csrf');
const locals = require('./middlewares/locals');
const { responseHelpers } = require('./utils/response');
const { notFound, errorHandler } = require('./middlewares/error');
const routes = require('./routes');

const app = express();
app.set('trust proxy', 1); // chạy sau proxy của Render/Railway
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));

// CSP: chỉ cho phép script/style từ chính site và các CDN đã thống nhất. KHÔNG thêm 'unsafe-inline' cho script.
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", 'https://cdn.jsdelivr.net', 'https://upload-widget.cloudinary.com'],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net', 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'https://cdn.jsdelivr.net'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https://res.cloudinary.com'],
        mediaSrc: ["'self'", 'blob:', 'https://res.cloudinary.com'],
        connectSrc: ["'self'", 'https://res.cloudinary.com', 'https://api.cloudinary.com'],
        frameSrc: [
          "'self'",
          'https://www.google.com',
          'https://upload-widget.cloudinary.com',
          'https://www.youtube.com',
        ],
      },
    },
  }),
);

app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: env.isDev ? 0 : '7d' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
// Ảnh poster AI04 gửi lại dạng data URL (~1–4 MB): chỉ route chọn poster được nhận body lớn hơn.
app.use('/api/organizer/ai/posters/choose', express.json({ limit: '6mb' }));
app.use(express.json({ limit: '1mb' }));

const sessionStore = new MySQLStore({ createDatabaseTable: true, clearExpired: true }, db.pool);
app.set('sessionStore', sessionStore);
const sessionMiddleware = session({
  name: 'ss.sid',
  secret: env.sessionSecret,
  store: sessionStore,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: !env.isDev, maxAge: 7 * 24 * 60 * 60 * 1000 },
});
app.use(sessionMiddleware);
app.set('sessionMiddleware', sessionMiddleware); // Socket.IO dùng lại (src/sockets)

app.use(responseHelpers);
app.locals.asset = locals.asset; // cả trang lỗi render trước middleware locals cũng dùng được
app.locals.appUrl = env.appUrl; // partial head: đường dẫn tuyệt đối cho ảnh xem trước khi chia sẻ link
app.use(locals);
app.use(csrf);

app.use(routes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
