# AI GUIDE — Cách làm phần AI trong SEMS

Đặc tả từng tính năng: `docs/SPEC.md` mục 5. Route và JSON: `docs/API_CONTRACT.md` (mục 3, 4 cho Node, mục 8 cho
ai-service). Phụ trách: P1 (backend AI), người làm giao diện chỉ gọi API Node.

## 1. Kiến trúc

```
Trình duyệt ──► Node (Express)
                 ├─ src/ai/gemini.js ─────────► Gemini API        (AI02 agent, câu trả lời của AI03)
                 └─ src/services/aiService.js ─► ai-service (Python FastAPI)
                                                  ├─ /search/index, /search   AI01 BM25 + embedding + RRF + rerank
                                                  ├─ /embed, /rerank          AI03 lập chỉ mục và xếp đoạn tài liệu
                                                  ├─ /generate/poster         AI04 diffusion (GPU)
                                                  └─ /sentiment               AI05 PhoBERT fine-tune
```

- Node giữ dữ liệu (MySQL) và quyền; ai-service chỉ tính toán, không đọc MySQL.
- Kho tìm kiếm AI01 do Node gửi sang (`aiService.indexSearch`) khi khởi động và mỗi khi sự kiện/video/diễn giả thay đổi;
  ai-service lưu bản sao ở `ai-service/data/index/` để khởi động lại không mất.
- Vector tài liệu AI03 lưu ở `document_chunks.embedding`; Node tính cosine lấy top 10, gọi `/rerank` lấy top 5.

## 2. Cấu trúc code

```
src/ai/
  gemini.js              # generate, generateJson, cosine, asData, log — cửa duy nhất tới Gemini
  prompts/common.js      # SAFETY_RULES, nowLine()
  prompts/agent.js       # prompt hệ thống agent (P1.07)
  prompts/rag.js         # prompt trả lời theo tài liệu (P1.09)
  prompts/poster.js      # dựng prompt tiếng Anh cho ảnh poster từ thông tin sự kiện (P1.10)
  agent/tools.js         # khai báo tool đọc (có sẵn) — contract
  agent/handlers.js      # thực thi tool; search_events gọi aiService.search (P1.07)
  agent/index.js         # vòng lặp function calling: runAgentTurn({ user, sessionId, message })
  rag/indexer.js         # tách chữ, cắt đoạn, aiService.embed, lưu document_chunks (P1.08)
  rag/answer.js          # cosine → aiService.rerank → Gemini trả lời có trích dẫn (P1.09)
  poster.js              # tạo prompt, gọi aiService.generatePoster, tải ảnh chọn lên Cloudinary (P1.10)
src/services/aiService.js # health, embed, rerank, indexSearch, search, generatePoster, sentiment
ai-service/               # Python: app/ (FastAPI), training/ (fine-tune AI05), tests/
scripts/evaluation/       # datasets/ + eval_search.py; kết quả ở results/ (không commit)
```

Controller của module (`events`, `agent`, `organizer`) chỉ gọi các hàm trên; không viết prompt hay gọi model trong controller.

## 3. Gọi từ Node

```js
const aiService = require('../../services/aiService');
const gemini = require('../../ai/gemini');

// AI01 — tìm kiếm (mặc định hybrid_rerank), rồi lấy chi tiết từ MySQL theo id, lọc lại trạng thái published
const hits = await aiService.search({ query: q, types: ['event'], topK: 12 }, { userId: user?.id });
// hits = [{ id: 'event:12', type: 'event', score: 0.91 }, …]

// AI03 — embed câu hỏi rồi rerank các đoạn
const [qVec] = await aiService.embed([question], { kind: 'query', feature: 'AI03', userId });
const scores = await aiService.rerank(
  question,
  top10.map((c) => c.content),
  { userId },
);

// AI04 — sinh 4 ảnh từ prompt đã dựng
const { images } = await aiService.generatePoster({ prompt, negativePrompt, n: 4 }, { userId });

// AI05 — gắn nhãn cảm xúc ngay sau khi lưu phản hồi
const { model, results } = await aiService.sentiment([comment], { userId });

// AI02 — Gemini function calling (giữ như cũ)
const response = await gemini.generate({ feature: 'AI02', userId, tier: 'main', systemInstruction, contents, tools });
```

Dự phòng bắt buộc: bọc lời gọi ai-service bằng `try/catch` **chỉ** ở chỗ có phương án thay thế (AI01 → từ khoá trong Node, AI05 →
gán theo sao với `sentiment_model = 'rating'`); chỗ khác để `AI_UNAVAILABLE` đi lên error middleware.

Model Gemini mức `main` hay bị Google trả 503 "high demand" hoặc hết hạn mức miễn phí (429). `gemini.js` tự xử lý: khi model chính trả lỗi 5xx, 429 hoặc chờ quá
`GEMINI_TIMEOUT_MS` (mặc định 15 giây), nó ghi một dòng lỗi vào `ai_logs` rồi thử lại **một lần** bằng
`GEMINI_MODEL_FALLBACK` (để trống thì dùng `GEMINI_MODEL_LITE`, đặt `off` để tắt). Trong 5 phút sau đó các lượt gọi dùng thẳng model dự phòng. Hạn mức tính riêng từng model nên model dự phòng thường vẫn dùng được; các lỗi 4xx khác (sai yêu cầu, sai khoá) không thử lại. Cột `model`
của `ai_logs` cho biết câu trả lời đến từ model nào, nên báo cáo đánh giá đọc được tỉ lệ phải dùng model dự phòng.

Cả hai model đều lỗi thì khung chat vẫn trả lời: `src/ai/agent/fallback.js` tra kho hướng dẫn hoặc tìm sự kiện theo từ khoá và
nói rõ là trợ lý đang quá tải. Bộ đánh giá AI02 gọi thẳng `runAgentTurn` nên không tính các câu trả lời thay này.

Sinh poster (AI04) và nhãn cảm xúc (AI05) **tắt trên web** theo quyết định ngày 01/01/2027: cần GPU chạy liên tục nên hay báo bận.
Mô hình, script đánh giá và mã nguồn vẫn giữ. Đặt `AI_EXTRAS=true` để bật lại.

## 4. Quy tắc an toàn (bắt buộc)

1. **Không tin tham số do LLM sinh.** Kiểm tra kiểu, phạm vi, quyền như input người dùng; `user_id`, `organizer_id` từ session.
2. **Agent chỉ đọc.** Không có tool ghi; muốn đặt vé thì trả thẻ sự kiện có nút sang trang chọn vé.
3. **Dữ liệu ngoài là dữ liệu.** Mô tả sự kiện, đoạn tài liệu, nhận xét đưa vào prompt Gemini qua `gemini.asData(label, text)`.
4. **Kết quả tìm kiếm phải lọc lại ở Node.** ai-service chỉ trả id + điểm; Node kiểm tra sự kiện còn `published`, video có
   quyền xem trước khi hiển thị.
5. **Ảnh sinh ra chưa phải ảnh bìa** cho tới khi BTC bấm chọn; chỉ ảnh được chọn mới tải lên Cloudinary.
6. **Giới hạn**: `aiLimiter` cho mọi route AI; agent tối đa 5 lần gọi hàm/lượt, lịch sử 10 tin; truy vấn tìm kiếm ≤ 300 ký tự;
   sinh poster tối đa 4 ảnh/lần.

## 5. Đánh giá (P1.12 chạy, P7.01 soạn dữ liệu)

Bộ dữ liệu và định dạng: `scripts/evaluation/datasets/README.md`. Mỗi tính năng có một bảng trong báo cáo:

| Tính năng            | So sánh                                                  | Chỉ số                                            |
| -------------------- | -------------------------------------------------------- | ------------------------------------------------- |
| AI01 tìm kiếm        | bm25 / dense / hybrid / hybrid_rerank (`eval_search.py`) | Recall@5, Recall@10, MRR@10, nDCG@10, ms/truy vấn |
| AI02 agent           | –                                                        | tỉ lệ chọn đúng hàm, đúng tham số trên 40 câu     |
| AI03 trợ lý tài liệu | có / không rerank                                        | tỉ lệ đúng + trích đúng trang, tỉ lệ từ chối đúng |
| AI04 sinh poster     | SDXL-Turbo có / không LoRA (nếu kịp)                     | CLIPScore, điểm khảo sát 1–5, giây/ảnh            |
| AI05 cảm xúc         | TF-IDF + LR / PhoBERT fine-tune                          | accuracy, macro-F1, ma trận nhầm lẫn              |

Viết bộ dữ liệu **trước** khi chỉnh mô hình; không sửa bộ test cho khớp kết quả; ghi rõ seed và phiên bản mô hình.
