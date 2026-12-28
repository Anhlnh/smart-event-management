// Tiện ích chung cho các script đánh giá AI (P1.12). Kết quả ghi vào scripts/evaluation/results/ (không commit).
const fs = require('fs');
const path = require('path');
const db = require('../../src/config/db');

const HERE = __dirname;
const RESULTS = path.join(HERE, 'results');
fs.mkdirSync(RESULTS, { recursive: true });

const readJson = (name) => JSON.parse(fs.readFileSync(path.join(HERE, 'datasets', name), 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function csvCell(v) {
  const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Ghi mảng object ra results/<name>.csv (cột = hợp các khoá, theo thứ tự xuất hiện). */
function writeCsv(name, rows) {
  if (!rows.length) return;
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const lines = [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))];
  fs.writeFileSync(path.join(RESULTS, name), `\ufeff${lines.join('\n')}\n`);
}

/** Đọc CSV của Node hoặc Python, giữ nguyên xuống dòng trong ô có dấu ngoặc kép. */
function readCsv(name) {
  const file = path.join(RESULTS, name);
  if (!fs.existsSync(file)) return [];
  const text = fs.readFileSync(file, 'utf8').replace(/^\ufeff/, '');
  const records = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell);
      records.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (quoted) throw new Error('Tệp kết quả CSV bị ngắt giữa một ô. Kiểm tra bản lưu trước khi chạy tiếp.');
  if (cell || row.length) records.push([...row, cell]);
  const [cols, ...data] = records;
  return data.map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i] ?? ''])));
}

/** --retry-errors: chạy lại các dòng có lỗi dịch vụ trong file kết quả cũ, giữ nguyên các dòng đã chạy được. */
function mergeRetry(oldRows, newRows, key) {
  const fresh = new Map(newRows.map((r) => [key(r), r]));
  return oldRows.map((r) => fresh.get(key(r)) || r);
}

function writeJson(name, data) {
  fs.writeFileSync(path.join(RESULTS, name), JSON.stringify(data, null, 2));
}

/** Đối tượng giống req.session.user cho một email (dùng giả lập người đăng nhập). */
async function sessionUser(email) {
  const u = await db.one('SELECT id, email, full_name, role FROM users WHERE email = ?', [email]);
  if (!u) throw new Error(`Không có tài khoản ${email} — đã nạp seed chưa?`);
  const op = await db.one("SELECT id FROM organizer_profiles WHERE user_id = ? AND status = 'approved'", [u.id]);
  return { ...u, organizer_id: op ? op.id : null };
}

/** Chạy fn, lỗi AI_UNAVAILABLE / 429 thì chờ rồi thử lại (giới hạn tốc độ của gói Gemini miễn phí). */
async function withRetry(fn, { tries = 3, waitMs = 20000 } = {}) {
  for (let i = 1; ; i += 1) {
    try {
      return await fn();
    } catch (err) {
      const retriable = err.code === 'AI_UNAVAILABLE' || /429|quota|rate/i.test(String(err.message));
      if (!retriable || i >= tries) throw err;
      await sleep(waitMs * i);
    }
  }
}

const pct = (n, d) => (d ? `${((100 * n) / d).toFixed(1)}%` : '–');
const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : def;
};

module.exports = {
  HERE,
  RESULTS,
  db,
  readJson,
  readCsv,
  mergeRetry,
  sleep,
  writeCsv,
  writeJson,
  sessionUser,
  withRetry,
  pct,
  arg,
};
