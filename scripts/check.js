#!/usr/bin/env node
// npm run check — bắt các vi phạm luật AGENTS.md mà ESLint không bắt được.
// Chạy trước khi mở PR; GitHub Actions cũng chạy. Thoát mã 1 nếu có lỗi.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const errors = [];
const warnings = [];

function walk(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, exts, out);
    else if (exts.includes(path.extname(entry.name))) out.push(full);
  }
  return out;
}

const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/');

function scan(files, rules) {
  for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      for (const rule of rules) {
        if (rule.skip && rule.skip(rel(file))) continue;
        if (rule.pattern.test(line) && !/check-ignore/.test(line)) {
          (rule.level === 'warn' ? warnings : errors).push(
            `${rel(file)}:${i + 1}  ${rule.message}\n    ${line.trim()}`,
          );
        }
      }
    });
  }
}

const srcJs = walk(path.join(ROOT, 'src'), ['.js']);
const publicJs = walk(path.join(ROOT, 'public', 'js'), ['.js']);
const views = walk(path.join(ROOT, 'views'), ['.ejs']);
const css = walk(path.join(ROOT, 'public', 'css'), ['.css']);

// 1. Backend
scan(srcJs, [
  {
    pattern: /\b(query|execute|one)\s*\(\s*`[^`]*\$\{/,
    message: 'SQL dùng template string có ${…}: phải dùng tham số ?',
    skip: (f) => f === 'src/config/db.js',
  },
  { pattern: /\b(query|execute)\s*\(\s*(['"])(?:(?!\2).)*\2\s*\+/, message: 'SQL nối chuỗi: phải dùng tham số ?' },
  { pattern: /console\.log\(/, message: 'Còn console.log trong src/ (dùng console.error cho lỗi thật hoặc xoá đi)' },
  {
    pattern: /process\.env\./,
    message: 'Đọc process.env trực tiếp: dùng src/config/env.js',
    skip: (f) => f === 'src/config/env.js',
  },
  {
    pattern: /new GoogleGenAI\(/,
    message: 'Tạo client Gemini mới: dùng src/ai/gemini.js',
    skip: (f) => f === 'src/ai/gemini.js',
  },
  { pattern: /model:\s*['"]gemini-/, message: 'Hard-code tên model Gemini: đọc từ .env qua gemini.js' },
  {
    pattern: /env\.aiService\./,
    message: 'Gọi ai-service trực tiếp: dùng src/services/aiService.js',
    skip: (f) => f === 'src/services/aiService.js',
  },
  { pattern: /INSERT\s+INTO\s+tickets\b/i, message: 'Ghi thẳng bảng tickets: phải qua stored procedure' },
  {
    pattern:
      /require\(['"](sequelize|prisma|@prisma\/client|typeorm|knex|mongoose|axios|moment|openai|langchain)['"]\)/,
    message: 'Dùng thư viện ngoài stack đã chốt (xem AGENTS.md mục 1)',
  },
  { pattern: /^\s*import\s.+from\s+['"]/, message: 'Dùng ESM import: dự án dùng CommonJS require' },
]);

// 2. View EJS
scan(views, [
  {
    pattern: /<script(?![^>]*\bsrc=)[^>]*>/i,
    message: 'Script inline trong view: chuyển sang public/js/pages/*.js (CSP sẽ chặn)',
  },
  {
    pattern: /\son[a-z]+\s*=\s*["']/i,
    message: 'Thuộc tính sự kiện inline (onclick=…): gắn bằng JS trong public/js/pages',
  },
  { pattern: /<%-(?!\s*include\b)/, message: '<%- %> chỉ dùng cho include; in dữ liệu bằng <%= %>' },
  {
    pattern: /#[0-9a-fA-F]{3,8}\b(?![^<]*%>)/,
    message: 'Mã màu hex trong view: dùng biến trong tokens.css',
    level: 'warn',
  },
  { pattern: /cdn\.jsdelivr\.net\/npm\/jquery@4/, message: 'jQuery 4: dự án ghim jQuery 3.7.1' },
]);

// 3. Frontend JS
scan(publicJs, [
  {
    pattern: /\$\.(ajax|get|post|getJSON)\(/,
    message: 'Gọi API bằng $.ajax: dùng api.get/post/put/del trong public/js/api.js',
    skip: (f) => f === 'public/js/api.js',
  },
  {
    pattern: /\bfetch\(/,
    message: 'Gọi fetch trực tiếp: dùng public/js/api.js (tự gắn CSRF, xử lý lỗi chuẩn)',
    skip: (f) => f === 'public/js/api.js',
  },
  { pattern: /generativelanguage\.googleapis|GEMINI_API_KEY/, message: 'Gọi Gemini từ trình duyệt: chỉ gọi từ server' },
  { pattern: /AI_SERVICE_|ai-service|:8000\//, message: 'Gọi ai-service từ trình duyệt: chỉ server Node được gọi' },
  { pattern: /console\.log\(/, message: 'Còn console.log trong public/js', level: 'warn' },
]);

// 4. CSS
scan(css, [
  {
    pattern: /#[0-9a-fA-F]{3,8}\b/,
    message: 'Mã màu hex ngoài tokens.css: thêm token vào tokens.css rồi dùng var(--ss-…)',
    skip: (f) => f === 'public/css/tokens.css',
  },
]);

// 5. File bí mật
if (fs.existsSync(path.join(ROOT, '.env'))) {
  const gitignore = fs.existsSync(path.join(ROOT, '.gitignore'))
    ? fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8')
    : '';
  if (!/^\.env$/m.test(gitignore)) errors.push('.env tồn tại nhưng chưa có trong .gitignore');
}

// 6. Cấu trúc module: mỗi thư mục trong src/modules có đủ routes + controller (+ service nếu có SQL)
const modulesDir = path.join(ROOT, 'src', 'modules');
if (fs.existsSync(modulesDir)) {
  for (const name of fs.readdirSync(modulesDir)) {
    const dir = path.join(modulesDir, name);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const part of ['routes', 'controller']) {
      if (!fs.existsSync(path.join(dir, `${name}.${part}.js`))) {
        errors.push(`src/modules/${name}/ thiếu file ${name}.${part}.js (quy ước module trong AGENTS.md mục 2)`);
      }
    }
    for (const file of fs.readdirSync(dir)) {
      if (!file.startsWith(`${name}.`))
        errors.push(`src/modules/${name}/${file}: tên file phải bắt đầu bằng "${name}."`);
    }
  }
}

if (warnings.length) console.warn(`\n⚠  ${warnings.length} cảnh báo:\n\n${warnings.join('\n')}\n`);
if (errors.length) {
  console.error(`\n✖  ${errors.length} lỗi vi phạm luật dự án:\n\n${errors.join('\n')}\n`);
  console.error('Sửa các lỗi trên (hoặc thêm chú thích "check-ignore" kèm lý do nếu thật sự cần) rồi chạy lại.\n');
  process.exit(1);
}
console.info('✔  npm run check: không có vi phạm luật dự án.');
