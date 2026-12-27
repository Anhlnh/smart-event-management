// Gemini giả và ai-service giả để kiểm thử AI02/AI03/AI04 mà không cần khoá API hay GPU.
// Chỉ dùng trong database/tests. Hai server HTTP chạy trong cùng tiến trình test.
const http = require('node:http');
const { crc32, deflateSync } = require('node:zlib');

const DIM = 64;
const words = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFC')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1);

/** Vector "túi từ" băm vào 64 chiều, chuẩn hoá L2: câu chung nhiều từ thì cosine cao. */
function hashVector(text) {
  const v = new Array(DIM).fill(0);
  for (const w of words(text)) {
    let h = 0;
    for (const ch of w) h = (h * 31 + ch.codePointAt(0)) >>> 0;
    v[h % DIM] += 1;
  }
  const n = Math.sqrt(v.reduce((a, b) => a + b * b, 0)) || 1;
  return v.map((x) => x / n);
}

/** Điểm rerank giả: tỉ lệ từ của câu hỏi có trong đoạn (0..1). */
function overlap(query, passage) {
  const q = [...new Set(words(query))];
  if (!q.length) return 0;
  const p = new Set(words(passage));
  return q.filter((w) => p.has(w)).length / q.length;
}

function listen(handler) {
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let body;
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch {
      body = {};
    }
    const out = await handler(req, body);
    res.writeHead(out.status || 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(out.json));
  });
  server.listen(0);
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** PNG thang xám một màu, đúng kích thước để kiểm thử trọn luồng tạo và chọn ảnh bìa. */
function posterFixture(width = 1024, height = 576, shade = 0) {
  function chunk(name, bytes) {
    const part = Buffer.alloc(12 + bytes.length);
    part.writeUInt32BE(bytes.length);
    part.write(name, 4);
    bytes.copy(part, 8);
    part.writeUInt32BE(crc32(part.subarray(4, -4)), part.length - 4);
    return part;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  const pixels = Buffer.alloc((width + 1) * height, shade);
  for (let i = 0; i < pixels.length; i += width + 1) pixels[i] = 0;
  const png = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  return { data_url: `data:image/png;base64,${png.toString('base64')}` };
}

/** ai-service giả. opts.down = true: mọi route trả 500. calls: đếm theo route. */
function startFakeAiService() {
  const state = { down: false, calls: {}, posterPrompts: [] };
  const srv = listen((req, body) => {
    const path = req.url.split('?')[0];
    state.calls[path] = (state.calls[path] || 0) + 1;
    if (state.down || path === '/search' || path === '/search/index') return { status: 500, json: { detail: 'down' } };
    if (path === '/embed') return { json: { model: 'hash-fake', vectors: body.texts.map(hashVector) } };
    if (path === '/rerank') {
      return { json: { model: 'overlap-fake', scores: body.passages.map((p) => overlap(body.query, p)) } };
    }
    if (path === '/generate/poster') {
      state.posterPrompts.push({ prompt: body.prompt, negative: body.negative_prompt, n: body.n });
      const images =
        state.posterImages ?? Array.from({ length: body.n }, (_, i) => posterFixture(body.width, body.height, i * 60));
      return { json: { model: 'sdxl-fake', images } };
    }
    if (path === '/sentiment')
      return { json: { model: 'fake', results: body.texts.map(() => ({ label: 'neutral', score: 0.5 })) } };
    return { status: 404, json: { detail: 'not found' } };
  });
  return { ...srv, state };
}

const textOf = (content) => (content && content.parts ? content.parts.map((p) => p.text || '').join('') : '');

/**
 * Gemini giả, trả lời theo luật đơn giản để kiểm vòng lặp function calling:
 * - Có responseJsonSchema (AI03): trích đoạn [1] làm câu trả lời, citations [1].
 * - Lượt cuối là functionResponse: trả chữ tóm tắt kết quả tool.
 * - Lượt cuối là chữ của người dùng: chọn tool theo từ khoá ("tìm", "vé của tôi", "thể lệ #id", "chính sách",
 *   "nhân viên", "lặp"); không khớp thì từ chối.
 */
function startFakeGemini() {
  const state = { down: false, requests: [] };
  const srv = listen((req, body) => {
    state.requests.push(body);
    if (state.down) return { status: 500, json: { error: { code: 500, message: 'fake down', status: 'INTERNAL' } } };
    const reply = (parts) => ({ json: { candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }] } });
    const contents = body.contents || [];
    const last = contents[contents.length - 1] || {};
    const gen = body.generationConfig || {};

    if (gen.responseMimeType === 'application/json') {
      const props = (gen.responseJsonSchema && gen.responseJsonSchema.properties) || {};
      if (props.scene) {
        return reply([
          { text: JSON.stringify({ scene: 'students coding together, glowing neural network, "TEXT" logo' }) },
        ]);
      }
      const prompt = textOf(last);
      const m = prompt.match(/\[1\][^\n]*\n([^\n]+)/);
      const json = m
        ? { answer: `Theo tài liệu: ${m[1].slice(0, 120)}`, citations: [1, 1, 99], found: true }
        : { answer: '', citations: [], found: false };
      return reply([{ text: JSON.stringify(json) }]);
    }

    const fnResp = (last.parts || []).find((p) => p.functionResponse);
    const toolsOn = Array.isArray(body.tools) && body.tools.length > 0;
    const userText = textOf(contents.filter((c) => c.role === 'user' && textOf(c)).pop()).toLowerCase();

    if (fnResp) {
      if (userText.includes('lặp')) {
        return toolsOn
          ? reply([{ functionCall: { name: 'search_events', args: { query: 'workshop' } } }])
          : reply([{ text: 'Mình dừng tra cứu ở đây nhé.' }]);
      }
      const r = fnResp.functionResponse.response.result || {};
      return reply([{ text: `Kết quả ${fnResp.functionResponse.name}: ${JSON.stringify(r).slice(0, 4000)}` }]);
    }
    if (!toolsOn) return reply([{ text: 'Mình dừng tra cứu ở đây nhé.' }]);
    const call = (name, args) => reply([{ functionCall: { name, args } }]);
    if (userText.includes('lặp')) return call('search_events', { query: 'workshop' });
    if (userText.includes('vé của tôi')) return call('get_my_tickets', { scope: 'all' });
    const doc = userText.match(/thể lệ #(\d+)/);
    if (doc) return call('ask_event_docs', { event_id: Number(doc[1]), question: 'Tiêu chí chấm điểm và giải thưởng' });
    if (userText.includes('chính sách')) return call('search_faq', { question: userText });
    if (userText.includes('nhân viên')) return call('handoff_to_staff', { reason: 'người dùng yêu cầu' });
    const detail = userText.match(/chi tiết #(\d+)/);
    if (detail) return call('get_event_detail', { event_id: Number(detail[1]) });
    const find = userText.match(/tìm (.+)/);
    if (find) return call('search_events', { query: find[1], limit: 3 });
    return reply([{ text: 'Xin lỗi, mình chỉ hỗ trợ các câu hỏi về sự kiện trên SEMS.' }]);
  });
  return { ...srv, state };
}

module.exports = { startFakeAiService, startFakeGemini, hashVector, overlap, posterFixture };
