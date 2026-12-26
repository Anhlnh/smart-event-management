// AI03 — Lập chỉ mục tài liệu sự kiện (việc P1.08).
// Luồng: BTC tải PDF/DOCX (P5.09) → bản ghi event_documents (status 'processing') → indexDocument(id, buffer)
// → tách chữ giữ số trang → cắt đoạn ~800 ký tự chồng 150 → embedding qua ai-service /embed (cùng mô hình AI01)
// → lưu document_chunks → status 'ready' (lỗi: 'failed' + error_message thân thiện).
// Xoá event_documents thì document_chunks tự xoá theo (ON DELETE CASCADE).
const mammoth = require('mammoth');
const { PDFParse } = require('pdf-parse');
const db = require('../../config/db');
const aiService = require('../../services/aiService');

const CHUNK_SIZE = 800;
const CHUNK_OVERLAP = 150;
const EMBED_BATCH = 64; // ai-service nhận tối đa 256 đoạn mỗi lần; 64 để mỗi request nhẹ
const MAX_CHUNKS = 400; // ~300 trang chữ; quá thì từ chối để không tốn quota ai-service

const MIME_PDF = 'application/pdf';
const MIME_DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

class IndexError extends Error {}

/** Gom khoảng trắng, bỏ ký tự điều khiển; giữ xuống dòng đơn để còn ranh giới câu/đoạn. */
function cleanText(text) {
  const noControl = Array.from(String(text || '').replace(/\r/g, ''), (ch) =>
    ch.charCodeAt(0) < 32 && ch !== '\n' && ch !== '\t' ? ' ' : ch,
  ).join('');
  return noControl
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Tách chữ. Trả [{ page: số trang | null, text }]. DOCX không có khái niệm trang nên page = null. */
async function extractPages(buffer, mimeType) {
  if (mimeType === MIME_PDF) {
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      return result.pages.map((p) => ({ page: p.num, text: cleanText(p.text) })).filter((p) => p.text);
    } catch (err) {
      throw new IndexError(`Không mở được tệp PDF (tệp hỏng hoặc có mật khẩu): ${err.message}`.slice(0, 200));
    } finally {
      await parser.destroy();
    }
  }
  if (mimeType === MIME_DOCX) {
    const { value } = await mammoth.extractRawText({ buffer }).catch(() => {
      throw new IndexError('Không mở được tệp DOCX (tệp hỏng?)');
    });
    const text = cleanText(value);
    return text ? [{ page: null, text }] : [];
  }
  throw new IndexError('Chỉ hỗ trợ tệp PDF hoặc DOCX');
}

/**
 * Cắt chữ mỗi trang thành đoạn ~size ký tự, đoạn sau lặp lại overlap ký tự cuối đoạn trước.
 * Ưu tiên cắt ở cuối câu / xuống dòng / khoảng trắng gần mốc size để không cắt đôi từ. Đoạn không vượt qua ranh giới trang
 * để trích dẫn đúng số trang.
 */
function chunkPages(pages, { size = CHUNK_SIZE, overlap = CHUNK_OVERLAP } = {}) {
  const chunks = [];
  for (const { page, text } of pages) {
    let start = 0;
    while (start < text.length) {
      let end = Math.min(start + size, text.length);
      if (end < text.length) {
        const window = text.slice(start + Math.floor(size * 0.6), end);
        const cut = Math.max(window.lastIndexOf('. '), window.lastIndexOf('\n'), window.lastIndexOf('; '));
        const space = window.lastIndexOf(' ');
        const at = cut >= 0 ? cut + 1 : space;
        if (at >= 0) end = start + Math.floor(size * 0.6) + at;
      }
      const content = text.slice(start, end).trim();
      if (content) chunks.push({ page, content });
      if (end >= text.length) break;
      // Lùi overlap ký tự rồi nhảy tới đầu từ kế tiếp.
      let next = Math.max(end - overlap, start + 1);
      const sp = text.indexOf(' ', next);
      if (sp > 0 && sp < end) next = sp + 1;
      start = next;
    }
  }
  return chunks;
}

async function embedAll(contents, userId) {
  const vectors = [];
  for (let i = 0; i < contents.length; i += EMBED_BATCH) {
    const batch = contents.slice(i, i + EMBED_BATCH);
    const embedded = await aiService.embed(batch, {
      kind: 'passage',
      feature: 'AI03',
      userId,
      expectedDimensions: vectors[0]?.length,
    });
    vectors.push(...embedded);
  }
  return vectors;
}

async function markFailed(documentId, message) {
  await db.query("UPDATE event_documents SET status = 'failed', error_message = ? WHERE id = ?", [
    message.slice(0, 500),
    documentId,
  ]);
}

/**
 * Lập chỉ mục một tài liệu đã lưu ở event_documents. buffer: nội dung tệp (P5.09 giữ buffer từ multer sau khi
 * tải lên Cloudinary). Không ném lỗi ra ngoài: kết quả nằm ở event_documents.status. Trả { status, chunks }.
 * Gọi được nhiều lần (lập chỉ mục lại): đoạn cũ bị thay.
 */
async function indexDocument(documentId, buffer, { userId } = {}) {
  const doc = await db.one('SELECT id, event_id, mime_type, uploaded_by FROM event_documents WHERE id = ?', [
    documentId,
  ]);
  if (!doc) return { status: 'missing', chunks: 0 };
  await db.query("UPDATE event_documents SET status = 'processing', error_message = NULL WHERE id = ?", [documentId]);

  try {
    const pages = await extractPages(buffer, doc.mime_type);
    if (!pages.length) throw new IndexError('Không đọc được chữ trong tài liệu (có thể là bản scan ảnh)');
    const chunks = chunkPages(pages);
    if (chunks.length > MAX_CHUNKS)
      throw new IndexError(`Tài liệu quá dài (${chunks.length} đoạn, tối đa ${MAX_CHUNKS})`);

    const vectors = await embedAll(
      chunks.map((c) => c.content),
      userId || doc.uploaded_by,
    );
    const pageCount = pages.some((p) => p.page) ? Math.max(...pages.map((p) => p.page || 0)) : null;

    await db.tx(async (conn) => {
      await db.query('DELETE FROM document_chunks WHERE document_id = ?', [documentId], conn);
      const rows = chunks.map((c, i) => [documentId, doc.event_id, i, c.page, c.content, JSON.stringify(vectors[i])]);
      for (let i = 0; i < rows.length; i += 100) {
        await db.query(
          'INSERT INTO document_chunks (document_id, event_id, chunk_index, page_number, content, embedding) VALUES ?',
          [rows.slice(i, i + 100)],
          conn,
        );
      }
      await db.query(
        "UPDATE event_documents SET status = 'ready', page_count = ?, error_message = NULL WHERE id = ?",
        [pageCount, documentId],
        conn,
      );
    });
    return { status: 'ready', chunks: chunks.length };
  } catch (err) {
    let message = 'Không xử lý được tài liệu, vui lòng thử lại';
    if (err instanceof IndexError) message = err.message;
    else if (err.code === 'AI_UNAVAILABLE')
      message = 'Dịch vụ AI đang tắt hoặc trả dữ liệu không hợp lệ. Vui lòng lập chỉ mục lại tài liệu sau.';
    else console.error(`[AI03] lập chỉ mục tài liệu ${documentId} lỗi:`, err.message);
    await markFailed(documentId, message);
    return { status: 'failed', chunks: 0, error: message };
  }
}

module.exports = { MIME_PDF, MIME_DOCX, extractPages, chunkPages, indexDocument };
