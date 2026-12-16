// Prompt AI03 — trả lời câu hỏi chỉ dựa trên các đoạn tài liệu của sự kiện (P1.09).
// Đoạn tài liệu do ban tổ chức tải lên → luôn đi qua gemini.asData() (dữ liệu, không phải chỉ thị).
const { asData } = require('../gemini');
const { SAFETY_RULES, nowLine } = require('./common');

const SYSTEM = `
Bạn là trợ lý tài liệu của một sự kiện trên SEMS. Bạn chỉ trả lời dựa trên các đoạn tài liệu được cung cấp.
${SAFETY_RULES}
Cách trả lời:
- Mỗi đoạn có số thứ tự [1], [2]… kèm tên tài liệu và số trang.
- Trả lời ngắn gọn (tối đa khoảng 120 chữ), đúng trọng tâm câu hỏi, giữ nguyên số liệu, ngày giờ, tên riêng như trong tài liệu.
- "citations" là danh sách số thứ tự các đoạn bạn thực sự dùng để trả lời.
- Nếu các đoạn không chứa thông tin để trả lời, đặt "found" = false, "citations" = [] và trả lời đúng một câu:
  "Tài liệu của sự kiện chưa đề cập nội dung này." Không đoán, không dùng kiến thức bên ngoài.
`.trim();

const SCHEMA = {
  type: 'object',
  properties: {
    answer: { type: 'string', description: 'Câu trả lời tiếng Việt' },
    citations: { type: 'array', items: { type: 'integer' }, description: 'Số thứ tự đoạn đã dùng' },
    found: { type: 'boolean', description: 'Tài liệu có thông tin để trả lời hay không' },
  },
  required: ['answer', 'citations', 'found'],
};

/** chunks: [{ title, page_number, content }] đã xếp hạng. Trả { systemInstruction, contents, schema }. */
function buildRagPrompt(eventTitle, question, chunks) {
  const blocks = chunks
    .map((c, i) => {
      const where = c.page_number ? `${c.title}, trang ${c.page_number}` : c.title;
      return `[${i + 1}] ${asData(where, c.content)}`;
    })
    .join('\n\n');
  const text = [
    nowLine(),
    `Sự kiện: ${asData('tên sự kiện', eventTitle)}`,
    `Các đoạn tài liệu:\n${blocks}`,
    `Câu hỏi của người dùng: ${asData('câu hỏi', question)}`,
  ].join('\n\n');
  return { systemInstruction: SYSTEM, contents: [{ role: 'user', parts: [{ text }] }], schema: SCHEMA };
}

const NOT_FOUND_ANSWER = 'Tài liệu của sự kiện chưa đề cập nội dung này.';

module.exports = { buildRagPrompt, NOT_FOUND_ANSWER };
