// Dịch vụ gửi mail dùng chung (việc P4.02). Mọi module chỉ gọi sendMail(), không tự tạo transporter.
//   await mailer.sendMail({ to, subject, template: 'reset-password', data: { name, link }, attachments })
// template = tên file trong views/emails (không có .ejs); nội dung được bọc trong views/emails/layout.ejs.
// Chưa cấu hình SMTP_HOST (máy dev): không gửi thật, in nội dung tóm tắt ra console để thử luồng.
const path = require('path');
const ejs = require('ejs');
const nodemailer = require('nodemailer');
const env = require('../config/env');
const { formatters } = require('../middlewares/locals');

const EMAIL_VIEWS = path.join(__dirname, '..', '..', 'views', 'emails');
let transporter = null;
const sentInDev = []; // chỉ dùng khi chưa có SMTP: kiểm thử đọc lại thư vừa "gửi"
// Ứng dụng thư không đọc được biến CSS: chép lại đúng màu trong public/css/tokens.css cho email.
const EMAIL_COLORS = {
  primary: '#1b2a4a',
  secondary: '#3d5a80',
  bg: '#f7f5ef',
  surface: '#ffffff',
  text: '#1f2633',
  muted: '#5b6475',
  border: '#dde3ec',
};

function getTransporter() {
  if (transporter) return transporter;
  transporter = env.mail.host
    ? nodemailer.createTransport({
        host: env.mail.host,
        port: env.mail.port,
        secure: env.mail.port === 465,
        auth: env.mail.user ? { user: env.mail.user, pass: env.mail.password } : undefined,
      })
    : nodemailer.createTransport({ jsonTransport: true });
  return transporter;
}

async function render(template, data) {
  if (!/^[a-z0-9-]+$/.test(template)) throw new Error(`Tên template email không hợp lệ: ${template}`);
  const locals = { ...formatters, appUrl: env.appUrl, c: EMAIL_COLORS, ...data, template };
  return ejs.renderFile(path.join(EMAIL_VIEWS, 'layout.ejs'), locals);
}

/**
 * Gửi một thư. attachments theo định dạng nodemailer: [{ filename, content, contentType, cid? }].
 * Trả { messageId, preview? } (preview chỉ có khi chưa cấu hình SMTP). Lỗi SMTP ném ra để nơi gọi quyết định.
 */
async function sendMail({ to, subject, template, data = {}, attachments = [], text }) {
  const html = await render(template, { subject, ...data });
  const info = await getTransporter().sendMail({ from: env.mail.from, to, subject, html, text, attachments });
  if (!env.mail.host) {
    const preview = { to, subject, template, attachments: attachments.map((a) => a.filename), html };
    sentInDev.push(preview);
    if (sentInDev.length > 20) sentInDev.shift();
    console.info(`[mailer] (chưa cấu hình SMTP, không gửi thật) → ${to}: ${subject}`);
    return { messageId: info.messageId, preview };
  }
  return { messageId: info.messageId };
}

module.exports = { sendMail, render, sentInDev };
