// Khai báo tool của SEMS Agent (AI02) — HỢP ĐỒNG giữa Gemini, server và giao diện.
// Đổi tên/tham số tool = đổi contract: mở Issue "contract-change".
// Phần thực thi (handler) do P1.07 viết trong src/ai/agent/handlers.js theo quy tắc:
//   - user_id lấy từ session, KHÔNG có trong tham số tool;
//   - mọi tool chỉ ĐỌC dữ liệu. Agent không đặt/huỷ vé: trả thẻ sự kiện có nút dẫn tới trang chọn vé.

const TOOLS = [
  {
    name: 'search_events',
    write: false,
    description:
      'Tìm sự kiện đã công bố bằng câu mô tả tự nhiên (tìm kiếm ngữ nghĩa AI01), có thể kèm bộ lọc ngày, danh mục, hình thức, giá.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Câu mô tả nhu cầu, ví dụ "workshop AI cho người mới cuối tuần"' },
        from_date: { type: 'string', description: 'Ngày bắt đầu YYYY-MM-DD' },
        to_date: { type: 'string', description: 'Ngày kết thúc YYYY-MM-DD' },
        category_slug: { type: 'string' },
        mode: { type: 'string', enum: ['offline', 'online', 'hybrid'] },
        price: { type: 'string', enum: ['free', 'paid'] },
        limit: { type: 'integer', minimum: 1, maximum: 5 },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_event_detail',
    write: false,
    description: 'Lấy chi tiết một sự kiện: lịch trình, diễn giả, loại vé và số vé còn lại.',
    parametersJsonSchema: {
      type: 'object',
      properties: { event_id: { type: 'integer' } },
      required: ['event_id'],
    },
  },
  {
    name: 'get_my_tickets',
    write: false,
    description: 'Lấy vé của người đang đăng nhập (sắp tới hoặc đã qua). Dùng cả để kiểm tra trùng giờ.',
    parametersJsonSchema: {
      type: 'object',
      properties: { scope: { type: 'string', enum: ['upcoming', 'past', 'all'] } },
    },
  },
  {
    name: 'ask_event_docs',
    write: false,
    description: 'Hỏi tài liệu (thể lệ, lịch trình, slide) của một sự kiện; trả câu trả lời kèm trích dẫn.',
    parametersJsonSchema: {
      type: 'object',
      properties: { event_id: { type: 'integer' }, question: { type: 'string' } },
      required: ['event_id', 'question'],
    },
  },
  {
    name: 'search_faq',
    write: false,
    description: 'Tra kho tri thức chung của SEMS: cách đăng ký, chính sách vé, hoàn huỷ, tài khoản.',
    parametersJsonSchema: {
      type: 'object',
      properties: { question: { type: 'string' } },
      required: ['question'],
    },
  },
  {
    name: 'handoff_to_staff',
    write: false,
    description: 'Chuyển người dùng sang chat với nhân viên hỗ trợ khi họ yêu cầu hoặc khi không giải quyết được.',
    parametersJsonSchema: {
      type: 'object',
      properties: { reason: { type: 'string' } },
    },
  },
];

/** Dạng truyền vào generate({ tools }) của src/ai/gemini.js */
function toGeminiTools(names = TOOLS.map((t) => t.name)) {
  return [
    {
      functionDeclarations: TOOLS.filter((t) => names.includes(t.name)).map(
        ({ name, description, parametersJsonSchema }) => ({
          name,
          description,
          parametersJsonSchema,
        }),
      ),
    },
  ];
}

const WRITE_TOOLS = TOOLS.filter((t) => t.write).map((t) => t.name);
const MAX_TOOL_CALLS_PER_TURN = 5;

module.exports = { TOOLS, toGeminiTools, WRITE_TOOLS, MAX_TOOL_CALLS_PER_TURN };
