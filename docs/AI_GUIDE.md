# AI GUIDE — Cách viết code AI trong SEMS

Đặc tả từng tính năng: `docs/SPEC.md` mục 5. Route và JSON: `docs/API_CONTRACT.md`. Phụ trách chính: P1.

## Cấu trúc `src/ai/`

```
src/ai/
  gemini.js              # generate, generateJson, embed, cosine, asData — DÙNG CÁI NÀY, không gọi SDK trực tiếp
  prompts/common.js      # SAFETY_RULES, nowLine()
  prompts/<tính năng>.js # agent.js, eventExtract.js, copilot.js, rag.js, qa.js, draft.js
  schemas/<tên>.js       # JSON Schema cho structured output (eventExtract.js có sẵn)
  agent/tools.js         # khai báo tool (có sẵn) — contract
  agent/handlers.js      # thực thi từng tool (P1.05, P1.06)
  agent/index.js         # vòng lặp function calling: runAgentTurn({ user, sessionId, message })
  rag/indexer.js         # tách chữ, cắt đoạn, embed (P1.08)
  rag/answer.js          # trả lời theo tài liệu (P1.09)
  copilot/index.js       # text-to-SQL + validator (P1.10)
  qa/cluster.js          # kiểm duyệt + gom nhóm câu hỏi (P1.11)
```

Controller của module (`agent`, `organizer`, `events`, `qa`) chỉ gọi các hàm trên; không viết prompt hay gọi Gemini trong controller.

## Gọi Gemini

```js
const gemini = require('../gemini');
const { SAFETY_RULES, nowLine } = require('../prompts/common');

// Văn bản / function calling
const response = await gemini.generate({
  feature: 'AI01',
  userId: user?.id,
  tier: 'main',
  systemInstruction: `${SAFETY_RULES}\n${nowLine()}\n…`,
  contents: history, // [{ role: 'user'|'model', parts: [{ text }] }, …]
  tools: toGeminiTools(), // từ agent/tools.js
});
response.functionCalls; // [{ name, args }] hoặc undefined
response.text; // câu trả lời khi không gọi hàm

// JSON theo schema (AI03, AI04, AI06…)
const draft = await gemini.generateJson({ feature: 'AI03', userId, tier: 'lite', schema, contents });

// Embedding + cosine (AI05, AI06)
const [qVec] = await gemini.embed([question], { feature: 'AI05', userId });
const score = gemini.cosine(qVec, chunk.embedding);
```

- `tier: 'main'` cho agent, text-to-SQL, trả lời RAG; `tier: 'lite'` cho trích xuất, kiểm duyệt, viết lại.
- Gửi kết quả tool lại cho model: thêm lượt `{ role: 'model', parts: [{ functionCall }] }` rồi
  `{ role: 'user', parts: [{ functionResponse: { name, response: { result } } }] }` vào `contents`, gọi lại `generate`.
- Nếu Gemini báo lỗi schema với kiểu `["string","null"]`, đổi sang `anyOf: [{ type: 'string' }, { type: 'null' }]` và báo nhóm.
- Ảnh (AI03): phần tử `{ inlineData: { mimeType: 'image/png', data: base64 } }` trong `parts`.

## Quy tắc an toàn (bắt buộc)

1. **Không tin tham số do LLM sinh.** Kiểm tra kiểu, phạm vi, quyền sở hữu như với input người dùng. `user_id`, `organizer_id`
   luôn lấy từ session.
2. **Tool ghi = đề xuất.** `register_ticket`, `cancel_ticket` chỉ tạo `pending_actions` và trả `action`; chỉ endpoint confirm do người
   bấm mới gọi `sp_confirm_action`.
3. **Dữ liệu ngoài là dữ liệu.** Mô tả sự kiện, đoạn tài liệu, câu hỏi Q&A đưa vào prompt qua `gemini.asData(label, text)`.
4. **Text-to-SQL** chạy bằng `db.getCopilotPool()` (tài khoản chỉ đọc 5 view), sau khi validator chấp nhận; không bao giờ dùng `db.query`
   của ứng dụng cho SQL do AI sinh.
5. **Giới hạn**: gắn `aiLimiter` vào mọi route AI; agent tối đa `MAX_TOOL_CALLS_PER_TURN` (5) lần gọi hàm mỗi lượt; cắt lịch sử
   còn 10 tin; câu hỏi Q&A ≤ 300 ký tự.
6. **Lỗi**: `gemini.js` đã đổi lỗi SDK thành `AppError('AI_UNAVAILABLE')`; giao diện hiện thông báo, không hiện stack.

## Đánh giá (P1.13, P7.01)

Bộ dữ liệu trong `scripts/evaluation/datasets/` (JSON, một file mỗi tính năng), kết quả ghi `scripts/evaluation/results/` (không commit).

| File           | Mỗi phần tử                                          | Chỉ số                                              |
| -------------- | ---------------------------------------------------- | --------------------------------------------------- |
| `agent.json`   | `{ message, expected_tool, expected_args? }`         | tỉ lệ đúng hàm, đúng tham số, 100% ghi qua xác nhận |
| `poster.json`  | `{ image_path \| text, expected: EventDraft }`       | độ chính xác từng trường                            |
| `copilot.json` | `{ question, gold_sql }`                             | execution accuracy, tỉ lệ chặn SQL xấu              |
| `rag.json`     | `{ event_id, question, answerable, expected_page? }` | đúng + trích đúng trang, từ chối đúng               |
| `qa.json`      | `{ content, gold_group }`                            | purity, quét ngưỡng 0,75–0,90                       |

Viết bộ dữ liệu **trước** khi chỉnh prompt, không sửa bộ test cho khớp kết quả.
