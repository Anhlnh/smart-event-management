const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');

// Giữ luồng truy hồi và chấm điểm thật. Thay DB và các mô hình bằng dữ liệu giả.
Object.assign(process.env, {
  SESSION_SECRET: randomUUID(),
  DB_HOST: '127.0.0.1',
  DB_USER: 'offline',
  DB_NAME: 'offline',
  GEMINI_API_KEY: '',
  AI_SERVICE_URL: '',
  RAG_MIN_SCORE: '0.6',
});
const db = require('../../src/config/db');
const aiService = require('../../src/services/aiService');
const gemini = require('../../src/ai/gemini');
const { answerQuestion } = require('../../src/ai/rag/answer');
const { ensureDocuments, evaluateItem, mergeResults, planRag, runSignature, summarize } = require('./eval-rag');
const { calibrate, chooseThreshold } = require('./calibrate-rag');
const items = require('./datasets/rag.json');
const item = (id) => items.find((q) => q.id === id);
const docIds = { 'the-le-hackathon.pdf': 12, 'lich-trinh-hackathon.docx': 34 };

test('Chọn ngưỡng dựa trên điểm đúng nguồn, đủ câu từ chối và ưu tiên ngưỡng cao hơn nếu hòa', () => {
  const positive = { src: 0.45, max: 0.95 };
  const negative = { src: null, max: 0.39 };
  assert.equal(chooseThreshold([positive, negative]).picked.threshold, 0.4);
  assert.equal(chooseThreshold([positive, { ...negative, max: 0.6 }]).picked, null);
  assert.throws(() => chooseThreshold([positive]), /ngoài tài liệu/);
  const outside = [...Array(4).fill(negative), { src: null, max: 0.95 }];
  assert.deepEqual(chooseThreshold([positive, ...outside]).picked, { threshold: 0.4, hits: 1, reject: 4 });
});

test('Bộ hiệu chỉnh chỉ dùng từng sự kiện 7 và 8, tách khỏi 41 câu Hackathon', async (t) => {
  const questions = require('./datasets/rag_dev.json');
  assert.equal(new Set(questions.map(([, , q]) => q)).size, 24);
  const rerank = t.mock.method(aiService, 'rerank', async (q, texts) => {
    const [event, ext] = questions.find((row) => row[2] === q);
    assert.ok(!items.some((it) => it.event_id === event || it.question === q));
    assert.ok(!texts.some((text) => text.includes(event === 7 ? 'SỰ KIỆN 08' : 'SỰ KIỆN 07')));
    return texts.map((_, i) => (ext && i === 0 ? 0.25 : 0.04));
  });
  const { samples, picked } = await calibrate(questions);
  assert.equal(rerank.mock.callCount(), 24);
  assert.equal(samples.filter((s) => s.src === null).length, 10);
  assert.deepEqual(picked, { threshold: 0.2, hits: 8, reject: 10 });
});

test('Bộ đo không xóa hoặc thay tài liệu ngoài bộ thử, kể cả khi trùng tên', async (t) => {
  t.mock.method(db, 'one', async () => ({ user_id: 1 }));
  const queries = t.mock.method(db, 'query', async () => [
    { id: 8, title: 'the-le-hackathon.pdf', file_url: 'https://example.org/organizer', mime_type: 'application/pdf' },
  ]);
  await assert.rejects(ensureDocuments(), /DB thử riêng/);
  assert.equal(queries.mock.callCount(), 1);
  assert.match(queries.mock.calls[0].arguments[0], /^SELECT /);
});

test('Giữ điểm cũ và chỉ bổ sung cặp câu, chế độ chưa chạy', () => {
  const cases = [item('r01'), item('r36')];
  const modes = ['cosine', 'rerank'];
  const health = { embed_model: 'embed-a', rerank_model: 'rerank-a' };
  const signature = runSignature(cases, health);
  const good = {
    id: 'r01',
    question: cases[0].question,
    mode: 'cosine',
    expected_found: '1',
    run_signature: signature,
  };
  const failed = { ...good, mode: 'rerank', error: 'AI_UNAVAILABLE' };
  const old = [good, failed];
  const pending = planRag(cases, modes, old, { resume: true, signature });
  assert.deepEqual(
    pending,
    modes.map((mode) => ({ item: cases[1], mode })),
  );
  assert.deepEqual(planRag(cases, modes, old, { retryErrors: true, signature }), [{ item: cases[0], mode: 'rerank' }]);
  assert.deepEqual(planRag(cases, ['cosine'], old, { retryErrors: true, signature }), []);
  const added = { id: 'r36', mode: 'cosine', got_found: 0, refuse_ok: 1 };
  const merged = mergeResults(old, [added]);
  assert.equal(merged.length, 3);
  assert.deepEqual(merged[0], good);
  assert.deepEqual(merged[2], added);
  const different = runSignature(cases, { ...health, rerank_model: 'rerank-b' });
  assert.notEqual(signature, different);
  for (const previous of [
    [good, good],
    [{ ...good, question: 'Câu khác' }],
    [{ ...good, id: 'r36', question: item('r36').question, expected_found: '' }],
    [{ ...good, run_signature: different }],
  ]) {
    assert.throws(() => planRag(cases, modes, previous, { resume: true, signature }), /không cùng/);
  }
});

function setup(t) {
  t.mock.method(db, 'one', async () => ({ id: 6, title: 'Hackathon' }));
  const chunks = [
    { document_id: 12, page_number: 1, content: '5 người', title: 'Thể lệ', embedding: [1, 0] },
    { document_id: 12, page_number: 2, content: '08:00', title: 'Thể lệ', embedding: [0, 1] },
    { document_id: 34, page_number: null, content: '00:00', title: 'Lịch trình', embedding: [0, 1] },
  ];
  const query = t.mock.method(db, 'query', async () => chunks);
  const embed = t.mock.method(aiService, 'embed', async () => [[1, 0]]);
  const rerank = t.mock.method(aiService, 'rerank', async () => [1, 0, 0]);
  const generate = t.mock.method(gemini, 'generateJson', async () => ({
    found: true,
    citations: [1],
    answer: 'Tối đa 5 người.',
  }));
  return { query, embed, rerank, generate };
}

test('41 câu lỗi ở cả hai chế độ đều được 0 điểm, kể cả 6 câu ngoài tài liệu', async (t) => {
  const { embed, generate } = setup(t);
  embed.mock.mockImplementation(async () => {
    throw new Error('Lỗi truy hồi');
  });
  const rows = [];
  for (const q of items) {
    for (const mode of ['rerank', 'cosine']) rows.push(await evaluateItem(q, mode, docIds));
  }
  assert.equal(rows.length, 82);
  assert.ok(rows.every((r) => r.error && r.got_found === '' && r.retrieval_hit === ''));
  assert.equal(generate.mock.callCount(), 0);
  const { modes } = summarize(rows);
  for (const mode of ['rerank', 'cosine']) {
    assert.deepEqual(modes[mode], {
      answerable: 35,
      unanswerable: 6,
      answer_accuracy: '0.0%',
      citation_accuracy: '0.0%',
      retrieval_hit: '0.0%',
      refuse_accuracy: '0.0%',
      errors: 41,
    });
  }
});

test('mỗi lượt chỉ truy hồi một lần và đánh giá đúng ngữ cảnh gửi Gemini', async (t) => {
  const { query, embed, rerank, generate } = setup(t);
  const good = await evaluateItem(item('r01'), 'rerank', docIds);
  assert.equal(good.answer_ok, 1);
  assert.equal(good.retrieval_hit, 1);
  assert.equal(good.citations[0].page, 1);
  const wrongPage = await evaluateItem(item('r11'), 'rerank', docIds);
  assert.equal(wrongPage.retrieval_hit, 0);
  assert.equal(wrongPage.source_ok, 0);
  assert.equal(wrongPage.answer_ok, 0);
  const cosine = await evaluateItem(item('r11'), 'cosine', docIds);
  assert.equal(cosine.retrieval_hit, 1);
  assert.equal(cosine.source_ok, 0);
  assert.equal(query.mock.callCount(), 3);
  assert.equal(embed.mock.callCount(), 3);
  assert.equal(rerank.mock.callCount(), 2);
  assert.equal(generate.mock.callCount(), 3);
});

test('không tính nhầm 15 người là 5, nhận giờ 08:00 và nguồn DOCX không có số trang', async (t) => {
  const { generate } = setup(t);
  const cases = [
    ['r01', 'Tối đa 15 người.', 1, 0],
    ['r11', 'Khai mạc lúc 18:00.', 2, 0],
    ['r11', 'Khai mạc lúc 08:00.', 2, 1],
    ['r28', 'Ăn khuya lúc 00:00.', 3, 1],
  ];
  for (const [id, answer, citation, expected] of cases) {
    generate.mock.mockImplementation(async () => ({ answer, citations: [citation], found: true }));
    const row = await evaluateItem(item(id), 'cosine', docIds);
    assert.equal(row.source_ok, 1);
    assert.equal(row.answer_ok, expected, answer);
  }
});

test('lỗi tạo câu trả lời giữ kết quả truy hồi, không được tính là từ chối', async (t) => {
  const { generate } = setup(t);
  generate.mock.mockImplementation(async () => {
    throw new Error('Lỗi tạo câu trả lời');
  });
  const pos = await evaluateItem(item('r01'), 'rerank', docIds);
  assert.equal(pos.retrieval_hit, 1);
  assert.equal(pos.answer_ok, 0);
  const neg = await evaluateItem(item('r36'), 'rerank', docIds);
  assert.equal(neg.got_found, '');
  assert.equal(neg.refuse_ok, 0);
  assert.match(neg.error, /Lỗi tạo/);
});

test('Câu trả lời thiếu trích dẫn không mang lại điểm từ chối đúng cho câu ngoài tài liệu', async (t) => {
  const { generate } = setup(t);
  t.mock.method(globalThis, 'setTimeout', (fn) => fn());
  generate.mock.mockImplementation(async () => ({ found: true, citations: [77], answer: 'Không có nguồn' }));
  const row = await evaluateItem(item('r36'), 'cosine', docIds);
  assert.equal(row.refuse_ok, 0);
  assert.equal(row.got_found, '');
  assert.match(row.error, /AI_UNAVAILABLE/);
});

test('không đoạn nào đạt ngưỡng là từ chối hợp lệ, không gọi Gemini', async (t) => {
  const { rerank, generate } = setup(t);
  rerank.mock.mockImplementation(async () => [0, 0, 0]);
  const row = await evaluateItem(item('r36'), 'rerank', docIds);
  assert.equal(row.error, '');
  assert.equal(row.got_found, 0);
  assert.equal(row.refuse_ok, 1);
  assert.equal(generate.mock.callCount(), 0);
});

test('khi tự thử lại, chỉ dùng kết quả truy hồi của lượt cuối', async (t) => {
  const { embed, generate } = setup(t);
  t.mock.method(globalThis, 'setTimeout', (fn) => fn());
  generate.mock.mockImplementation(async () => {
    throw Object.assign(new Error('Tạm thời quá tải'), { code: 'AI_UNAVAILABLE' });
  });
  embed.mock.mockImplementationOnce(async () => {
    throw new Error('Lỗi truy hồi lần cuối');
  }, 1);
  const row = await evaluateItem(item('r01'), 'rerank', docIds);
  assert.equal(embed.mock.callCount(), 2);
  assert.equal(generate.mock.callCount(), 1);
  assert.match(row.error, /Lỗi truy hồi lần cuối/);
  assert.equal(row.retrieval_hit, '');
  assert.equal(row.answer_ok, 0);
});

test('chạy lại chỉ thay đúng cặp câu và chế độ, bỏ điểm từ chối nhầm ở CSV cũ', async (t) => {
  const { generate } = setup(t);
  const old = ['cosine', 'rerank'].map((mode) => ({
    id: 'r36',
    mode,
    expected_found: '0',
    got_found: '0',
    refuse_ok: '1',
    error: 'AI_UNAVAILABLE',
  }));
  const kept = { id: 'r37', mode: 'rerank', expected_found: '0', got_found: '0', refuse_ok: '1', error: '' };
  generate.mock.mockImplementation(async () => ({ found: false, citations: [], answer: '' }));
  const fresh = await evaluateItem(item('r36'), 'cosine', docIds);
  const rows = mergeResults([...old, kept], [fresh]);
  assert.deepEqual(rows[0], fresh);
  assert.equal(rows[1].got_found, '');
  assert.equal(rows[1].refuse_ok, 0);
  assert.deepEqual(rows[2], kept);
  const { modes } = summarize(rows);
  assert.equal(modes.cosine.refuse_accuracy, '100.0%');
  assert.equal(modes.rerank.refuse_accuracy, '50.0%');
  assert.equal(modes.rerank.errors, 1);
});

test('kết quả trả cho web không chứa các đoạn tài liệu nội bộ', async (t) => {
  setup(t);
  const result = await answerQuestion(6, item('r01').question);
  assert.deepEqual(Object.keys(result).sort(), ['answer', 'citations', 'found']);
  assert.deepEqual(result.citations, [{ document_id: 12, title: 'Thể lệ', page: 1 }]);
});
