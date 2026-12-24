#!/usr/bin/env node
// P7.01 — kiểm tra nhãn AI01 trước khi chạy eval_search.py.
const assert = require('node:assert/strict');
const { parseArgs } = require('node:util');

const TYPES = ['event', 'video', 'speaker'];

function checkSearch(items, documents) {
  assert.ok(Array.isArray(items) && items.length === 100, 'search.json phải có đúng 100 truy vấn');
  const available = documents && new Set(documents.map((doc) => doc.id));
  const seen = new Map();
  const ids = new Set();
  let labels = 0;
  let multiple = 0;
  let mixed = 0;

  for (const [index, item] of items.entries()) {
    const at = `Câu ${index + 1}`;
    const { query, types = TYPES, relevant } = item ?? {};
    assert.ok(typeof query === 'string' && query.trim() && [...query].length <= 300, `${at} cần 1–300 ký tự`);
    const key = query.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
    assert.ok(!seen.has(key), `${at} trùng câu ${seen.get(key)}`);
    seen.set(key, index + 1);

    assert.ok(Array.isArray(types) && types.length > 0, `${at} có types rỗng hoặc sai định dạng`);
    assert.ok(
      types.every((t) => TYPES.includes(t)),
      `${at} có loại kết quả không hợp lệ`,
    );
    assert.equal(new Set(types).size, types.length, `${at} lặp loại kết quả`);
    assert.ok(Array.isArray(relevant) && relevant.length > 0, `${at} thiếu đáp án`);
    assert.equal(new Set(relevant).size, relevant.length, `${at} lặp ID trong relevant`);

    const kinds = new Set();
    for (const id of relevant) {
      assert.ok(typeof id === 'string' && /^[a-z]+:[1-9]\d*$/.test(id), `${at} có ID sai định dạng`);
      const [type] = id.split(':');
      assert.ok(types.includes(type), `${at} có ${id} nằm ngoài types`);
      if (available) assert.ok(available.has(id), `${at} thiếu ${id} trong kho tìm kiếm`);
      kinds.add(type);
      ids.add(id);
    }
    labels += relevant.length;
    if (relevant.length > 1) multiple++;
    if (kinds.size > 1) mixed++;
  }
  return { queries: seen.size, labels, unique: ids.size, multiple, mixed };
}

// Chỉ tải cấu hình và đọc MySQL khi cần. Không xây lại chỉ mục trên ai-service.
async function readDocuments() {
  const db = require('../../src/config/db');
  try {
    const { buildDocuments } = require('../../src/modules/events/events.search');
    return await buildDocuments();
  } catch (err) {
    throw new Error(`Không đọc được kho tìm kiếm (${err.code || 'kiểm tra cấu hình MySQL'})`, { cause: err });
  } finally {
    await db.pool.end();
  }
}

async function main() {
  const { values } = parseArgs({ options: { offline: { type: 'boolean' } } });
  const items = require('./datasets/search.json');
  const documents = values.offline ? undefined : await readDocuments();
  const { queries, labels, unique, multiple, mixed } = checkSearch(items, documents);
  console.info(`${queries} truy vấn, ${labels} lượt gắn nhãn, ${unique} ID riêng biệt.`);
  console.info(`${multiple} câu có nhiều đáp án, trong đó ${mixed} câu có nhiều loại kết quả.`);
  console.info(
    documents
      ? `Mọi ID đều có trong kho ${documents.length} tài liệu của SEMS.`
      : 'Kiểm tra ngoại tuyến, chưa đối chiếu ID với MySQL.',
  );
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}

module.exports = { checkSearch };
