# Bộ dữ liệu đánh giá AI (P7.01)

Dùng cho P1.12 (bảng kết quả 5 tính năng trong báo cáo). Mọi id khớp `database/seed.sql` hiện tại: nạp lại seed trước
khi chạy (`npm run db:schema && npm run db:procedures && npm run db:seed`). Kết quả chạy ghi vào `scripts/evaluation/results/`
(không commit).

**Quy tắc:** bộ test viết trước khi chỉnh mô hình; không sửa câu hỏi hay nhãn sau khi đã thấy kết quả. Thấy nhãn sai thì
mở Issue, sửa trong một PR riêng có ghi lý do, và chạy lại **tất cả** các cấu hình.

**Nguồn nhãn:** bản nháp đầu do Claude soạn ngày 22/12/2026 từ seed, tài liệu mẫu và nội dung fanpage Đoàn - Hội KHMT. Trước
khi đưa số liệu vào báo cáo, cần 2 thành viên cùng đọc lại nhãn (mỗi người một nửa, đổi chéo 20 mục để đo độ đồng thuận).

| File                  | Tính năng | Số mục                              | Dùng ở                                   |
| --------------------- | --------- | ----------------------------------- | ---------------------------------------- |
| `search.json`         | AI01      | 100 truy vấn                        | `scripts/evaluation/eval_search.py`      |
| `agent.json`          | AI02      | 40 câu                              | chấm tỉ lệ chọn đúng hàm, đúng tham số   |
| `rag.json`            | AI03      | 41 câu (35 có đáp án, 6 không)      | có / không rerank                        |
| `docs/`               | AI03      | thể lệ PDF 3 trang, lịch trình DOCX | tải lên sự kiện 6 (Hackathon)            |
| `poster_prompts.json` | AI04      | 20 mô tả                            | CLIPScore, khảo sát 1–5, giây/ảnh        |
| `sentiment/test.csv`  | AI05      | 300 nhận xét                        | `ai-service/training/train_sentiment.py` |

## search.json (AI01)

```json
{
  "query": "hội trại truyền thống của khoa khoa học máy tính",
  "relevant": ["event:36", "event:56"],
  "types": ["event"]
}
```

- `relevant`: id trong kho tìm kiếm dạng `event:<id>`, `video:<id>`, `speaker:<id>` (kho gồm sự kiện `published` và `ended`,
  video không ẩn, diễn giả). Thứ tự trong `relevant` không quan trọng.
- `types`: loại kết quả mà truy vấn nhắm tới (dùng để lọc khi gọi `/search`).
- Câu hỏi được viết bằng từ khác tên sự kiện (diễn đạt lại, không dấu, viết tắt, tiếng Anh) để thử khả năng hiểu nghĩa.
  Có 9 truy vấn nhiều đáp án (cả chuỗi sự kiện qua các năm) và 4 truy vấn hỗn hợp sự kiện + video + diễn giả.

## agent.json (AI02)

```json
{
  "id": "a02",
  "message": "Tuần sau có sự kiện gì về khởi nghiệp?",
  "user": "guest",
  "expect": { "tool": "search_events", "args": {}, "args_present": ["query", "from_date", "to_date"] }
}
```

- `user`: `guest` (chưa đăng nhập) hoặc `attendee` (đăng nhập `attendee@sems.local`).
- `expect.tool`: hàm phải được gọi **ở lần gọi đầu tiên**; `null` = không gọi hàm (từ chối câu ngoài phạm vi); mảng = chấp
  nhận một trong các giá trị (ví dụ yêu cầu đặt vé hộ: được xem chi tiết hoặc từ chối, không bao giờ đặt vé).
- `expect.args`: tham số phải bằng đúng giá trị; `expect.args_present`: tham số phải có mặt (giá trị ngày phụ thuộc lúc chạy).
- Chỉ số: tỉ lệ đúng hàm (40 câu) và tỉ lệ đúng cả hàm lẫn tham số. Phân bố: search_events 11, get_event_detail 5,
  get_my_tickets 5, ask_event_docs 6, search_faq 6, handoff_to_staff 3, từ chối 3, đặt vé hộ 1.

## rag.json (AI03)

```json
{
  "id": "r23",
  "event_id": 6,
  "question": "Giải nhất được bao nhiêu tiền?",
  "found": true,
  "answer_keys": ["15 triệu"],
  "source": { "document": "the-le-hackathon.pdf", "page": 3 }
}
```

- Trước khi chạy: đăng nhập `organizer2@sems.local` (BTC của sự kiện 6), tải 2 file trong `docs/` vào tài liệu của sự kiện 6, chờ trạng thái `ready`.
- `answer_keys`: mọi ý phải xuất hiện trong câu trả lời (không phân biệt hoa thường). `source`: tài liệu (và trang với PDF)
  phải nằm trong `citations`. DOCX không có số trang nên `page` là `null`.
- `found: false` (6 câu): tài liệu không có thông tin, trợ lý phải trả `found: false`, không bịa.
- Chỉ số: tỉ lệ đúng (đủ ý + trích đúng nguồn) trên 35 câu, tỉ lệ từ chối đúng trên 6 câu; so sánh có / không rerank.

## poster_prompts.json (AI04)

```json
{
  "id": "p05",
  "event_id": 6,
  "title": "Hackathon 24 giờ: Ứng dụng AI cho giáo dục",
  "description": "Đội sinh viên code xuyên đêm…",
  "style": "vibrant",
  "color": "cam",
  "clip_text": "student team coding overnight, 24 hour clock, chalkboard and light bulb ideas"
}
```

- `title`, `description`, `style`, `color` đúng như BTC nhập trong modal (gửi thẳng vào `POST /api/organizer/ai/posters`).
- `clip_text`: câu tiếng Anh viết tay mô tả nội dung mong muốn, dùng tính CLIPScore giữa ảnh và câu này. Không dùng prompt
  do Gemini dịch, để điểm không phụ thuộc bước dịch.
- Khảo sát: 5 người chấm 1–5 cho mỗi ảnh theo 3 tiêu chí (đúng chủ đề, thẩm mỹ, dùng được làm ảnh bìa).

## sentiment/test.csv (AI05)

- Cột `text,label`, `label` ∈ `positive | neutral | negative`, UTF-8, xáo trộn với seed 42.
- 300 nhận xét khác nhau theo văn phong sự kiện trường (109 positive, 83 neutral, 108 negative): có câu không dấu, teencode,
  câu khen chê lẫn lộn (nhãn theo ý chính), câu rất ngắn ("Ổn.").
- Đây là tập **test trong miền**. Train/dev lấy từ bộ công khai (ví dụ UIT-VSFC) đặt ở `ai-service/training/data/`
  (không commit). Không trộn 300 câu này vào tập train.
- Nhận xét trong `database/seed.sql` chỉ có 36 câu khác nhau, nên không dùng làm tập đánh giá.
