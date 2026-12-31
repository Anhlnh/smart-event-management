# Bộ dữ liệu đánh giá AI (P7.01)

Dùng cho P1.12 (bảng kết quả 5 tính năng trong báo cáo). Các ID lấy từ `seed_eval.sql` trong thư mục này:
bản seed đóng băng ngày 27/12/2026 với 102 sự kiện, 125 tài liệu tìm kiếm. `database/seed.sql` của web demo đã rút gọn nên **không** dùng để chấm.
Chỉ nạp lại seed trên **DB thử riêng có thể xóa dữ liệu**. Kiểm tra đích trong `.env` trước khi chạy
`npm run db:schema && npm run db:procedures && npm run db:seed:eval`. Không chạy các lệnh này trên Aiven dùng chung.
Kết quả đánh giá nằm trong `scripts/evaluation/results/` (không commit).

**Quy tắc:** bộ test viết trước khi chỉnh mô hình; không sửa câu hỏi hay nhãn sau khi đã thấy kết quả. Thấy nhãn sai thì
mở Issue, sửa trong một PR riêng có ghi lý do, và chạy lại **tất cả** các cấu hình.

**Nguồn nhãn:** bản nháp đầu soạn ngày 22/12/2026 từ seed, tài liệu mẫu và nội dung fanpage Đoàn - Hội KHMT. Trước
khi đưa số liệu vào báo cáo, cần 2 thành viên cùng đọc lại nhãn (mỗi người một nửa, đổi chéo 20 mục để đo độ đồng thuận).

| File                  | Tính năng | Số mục                              | Dùng ở                                   |
| --------------------- | --------- | ----------------------------------- | ---------------------------------------- |
| `search.json`         | AI01      | 100 truy vấn                        | `scripts/evaluation/eval_search.py`      |
| `agent.json`          | AI02      | 40 câu                              | chấm tỉ lệ chọn đúng hàm, đúng tham số   |
| `rag.json`            | AI03      | 41 câu (35 có đáp án, 6 không)      | có / không rerank                        |
| `docs/`               | AI03      | 3 PDF và 3 DOCX cho 3 sự kiện       | chấm sự kiện 6, thử thêm sự kiện 7 và 8  |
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
  Trong 100 truy vấn có 62 câu một đáp án và 38 câu nhiều đáp án. Bốn câu có đáp án thuộc nhiều loại
  (câu 96, 97, 98 và 100). Tổng cộng có 192 lượt gắn nhãn cho 124 ID riêng biệt.

Chạy từ thư mục gốc trước khi đánh giá AI01.

```sh
node scripts/evaluation/check-search.js --offline
node --test scripts/evaluation/check-search.test.js
node scripts/evaluation/check-search.js
```

Hai lệnh đầu không cần `.env`. Lệnh đầu kiểm tra số lượng, câu trùng, độ dài, định dạng ID, đáp án lặp và
bộ lọc `types`. Lệnh thứ hai thử các ca đúng và sai trên dữ liệu giả. Lệnh cuối dùng MySQL trong `.env` và
`buildDocuments()` của SEMS để đối chiếu thêm từng ID. Lệnh chỉ đọc, không nạp lại seed hay gọi ai-service.
Nếu báo lỗi, số câu tính từ 1 theo thứ tự trong `search.json`.

ID tồn tại vẫn cần được hai thành viên rà về độ phù hợp và khả năng thiếu đáp án. Ví dụ, câu 68 có 13 đáp án
nên Recall@5 của riêng câu đó tối đa là 5/13 theo cách tính của `eval_search.py`.

### Đo BM25 và so sánh hai mô hình embedding (P1.06)

Chạy trên **ai-service thử riêng** vì `build-index.js` thay toàn bộ chỉ mục. Node đọc `.env` của repo.
Trong môi trường chạy Python, đặt `AI_SERVICE_URL` và `AI_SERVICE_TOKEN` trùng với cấu hình Node.
`eval_search.py` đọc biến môi trường của tiến trình, không tự nạp tệp `.env`.

1. Để đo riêng BM25 trên CPU, có thể khởi động ai-service với `EMBED_BACKEND=hash` cho bước lập chỉ mục.
   Chế độ `bm25` chỉ xếp hạng theo từ khóa. Dùng các lệnh sau từ thư mục gốc.

   ```sh
   node scripts/evaluation/build-index.js
   python scripts/evaluation/eval_search.py --bm25-only --label bm25-cpu
   ```

2. Để đo đủ bốn chế độ, đặt `EMBED_BACKEND=sentence_transformers`, `RERANK_ENABLED=true` và chọn
   `EMBED_MODEL` cùng tiền tố câu hỏi và tài liệu phù hợp trong `ai-service/.env`.
   [E5 đa ngôn ngữ](https://huggingface.co/intfloat/multilingual-e5-small) cần cả `EMBED_QUERY_PROMPT="query: "`
   và `EMBED_PASSAGE_PROMPT="passage: "` (giữ dấu cách cuối). Với
   [Qwen3-Embedding](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B), bỏ cả hai biến để dùng cấu hình mặc định.
   Khởi động lại dịch vụ, chạy `npm run ai:check -- --service-only` để kiểm tra và nạp mô hình trước khi tính giờ.
   Chạy lại `node scripts/evaluation/build-index.js`, kiểm tra đủ 125 tài liệu rồi
   chạy `python scripts/evaluation/eval_search.py --label embed-a`.
   Đổi sang mô hình thứ hai, khởi động lại, **lập lại chỉ mục** và chạy với `--label embed-b`.
   Giữ nguyên dữ liệu, bộ truy vấn, mô hình rerank, `RERANK_TOP`, `RERANK_BATCH_SIZE` và phần cứng.
   `RERANK_BATCH_SIZE` là số cặp mà mô hình xử lý trong một lô, mặc định 4. Dùng lô nhỏ để giảm
   phần đệm giữa văn bản ngắn và dài trên CPU, vẫn giữ đủ 20 ứng viên khi `RERANK_TOP=20`.
   Nhãn do người chạy đặt nên cần ghi lại
   tên và phiên bản mô hình tương ứng. Không lấy điểm các chế độ dùng vector giả để so sánh chất lượng.
3. Chạy `python scripts/evaluation/summarize.py` để gộp các lần đo vào `results/summary.md`.
   Mỗi nhãn tạo một tệp `results/search_runs/<label>.csv` và `results/search_runs/details/<label>.json`.
   Tệp chi tiết ghi mã SHA-256 của bộ câu hỏi, số thứ tự câu, ID trả về, điểm và thời gian từng truy vấn.
   Khi đo đủ bốn chế độ, tệp còn ghi thông tin mô hình và số tài liệu từ `/health` trước và sau lần đo.
   Kiểm tra lại đường dẫn mô hình cục bộ trước khi chia sẻ tệp. Trùng nhãn thì lệnh dừng trước khi gọi dịch vụ.
   `--bm25-only` mặc định dùng nhãn `bm25`. Chạy đủ bốn chế độ không có nhãn vẫn ghi đè `results/search.csv`.

Mỗi truy vấn có trọng số bằng nhau. Thời gian đo từ lúc gửi yêu cầu đến khi đọc xong JSON từ
`/search`, chưa gồm bước lập chỉ mục hay hiển thị web. Ngoài trung bình `ms_per_query`, xem thêm
`p95_ms` (mốc của câu thứ 95 khi xếp 100 thời gian tăng dần) và `over_1500ms` (số câu vượt 1,5 giây).
Kết quả lặp ID trong top 10 hoặc sai chế độ sẽ dừng
lần đo. Khi đo đủ bốn chế độ, lệnh cũng dừng nếu chỉ mục rỗng, dùng embedding giả, tắt rerank hoặc đổi
mô hình hay số tài liệu trong khi đo. Hai kho cùng kích thước vẫn có thể khác nội dung, do đó luôn dùng
cùng bản `seed_eval.sql` và kiểm tra nhãn trước mỗi đợt.

#### Cấu hình đề xuất khi chạy AI01 trên CPU

Với bộ 100 câu và 125 tài liệu ở trên, ưu tiên E5 nhỏ và mMARCO MiniLM khi cần chạy đủ hai tầng
trên CPU. Thay các dòng tương ứng trong môi trường **thử riêng** của ai-service. Cấu hình mặc định
của dự án vẫn dùng Qwen. Đo lại trên máy đích vì độ trễ phụ thuộc phần cứng và độ dài tài liệu.

```dotenv
EMBED_BACKEND=sentence_transformers
EMBED_MODEL=intfloat/multilingual-e5-small
EMBED_QUERY_PROMPT="query: "
EMBED_PASSAGE_PROMPT="passage: "
RERANK_ENABLED=true
RERANK_MODEL=cross-encoder/mmarco-mMiniLMv2-L12-H384-v1
RERANK_BATCH_SIZE=4
RERANK_TOP=20
SEARCH_CANDIDATES=50
RRF_K=60
```

Đối chiếu `hybrid_rerank` với BM25 cùng lần chạy theo `docs/SPEC.md`. Recall@5 cần đạt ít nhất 0,80,
nDCG@10 cần cao hơn BM25 và không câu nào vượt 1.500 ms. Nếu dùng chung ai-service cho AI03,
khi đổi mô hình hoặc tiền tố tài liệu phải tạo lại cả vector tài liệu AI03 trong `document_chunks`.
Lệnh `build-index.js` chỉ cập nhật AI01.

Chỉ mục mới lưu chung tài liệu, vector và cấu hình embedding trong `INDEX_DIR/search.npz`.
Sau khi nâng cấp từ kho cũ hoặc thay đổi mô hình, backend hay tiền tố tài liệu, cần lập lại chỉ mục.
Nếu thay trọng số tại cùng một đường dẫn, hãy chủ động nạp lại. Kiểm tra ngoại tuyến bằng
`python -m pytest -q scripts/evaluation/test_eval_search.py scripts/evaluation/test_summarize_search.py`.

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

Chạy `node --test scripts/evaluation/eval-agent.test.js` để kiểm tra cách chấm ngoại tuyến. Lệnh dùng nhãn
trong `agent.json`, không cần `.env`, MySQL hay Gemini và không ghi kết quả vào `results/`.

Để thử trên Gemini thật, dùng MySQL thử riêng với `seed_eval.sql`, chạy ai-service và nạp kho AI01.
Chuẩn bị tài liệu sự kiện 6 theo mục AI03 trước khi thử các câu hỏi tài liệu. Lượt thử tạo phiên chat
và có thể tạo yêu cầu hỗ trợ trong DB thử. Các lệnh sau dùng chung một cấu hình trong suốt lần đo.

```sh
node scripts/evaluation/eval-agent.js --only a01,a02,a03,a12,a13,a17,a21,a29,a34,a37
node scripts/evaluation/eval-agent.js --resume
```

Lệnh đầu thử 10 câu. Xem lại câu trả lời, bộ lọc, quyền xem vé và việc chuyển hỗ trợ trong `results/agent.csv`.
Lệnh sau giữ nguyên các câu đã chạy và bổ sung câu còn thiếu cho đủ 40. CSV được lưu sau từng câu.
Nếu bị ngắt, chạy lại `--resume` để hoàn tất và tạo `agent_summary.json`. Không kết hợp `--only`, `--resume`
và `--retry-errors`. Sau khi đổi mô hình, nhãn hoặc mã xử lý, lưu kết quả cũ riêng rồi chạy
`node scripts/evaluation/eval-agent.js` không kèm các lựa chọn trên để đo mới toàn bộ.

- Lượt lỗi nhận 0 điểm cho cả hàm và tham số. Chỉ lượt thành công mới có thể khớp nhãn `null` ở a37–a40.
  Với a40, nếu gọi `get_event_detail` thì phải có `event_id` hợp lệ. Tham số văn bản bắt buộc không được để trắng.
- Đối chiếu ngưỡng AI02 trong SPEC bằng `tool_accuracy` trên đủ 40 câu (ít nhất 34/40). Chỉ số có hậu tố
  `_answered` loại các lượt lỗi khỏi mẫu số. Ví dụ, 33 đúng, 3 sai và 4 lỗi cho 82,5% trên cả bộ và 91,7% trên 36 lượt trả lời.
- `node scripts/evaluation/eval-agent.js --retry-errors` gọi lại dịch vụ cho các dòng có lỗi trong `results/agent.csv`.
  Các dòng còn lại giữ nguyên điểm cũ. Khi đổi cách chấm tham số, chạy lại cả bộ trước khi dùng số liệu cho báo cáo.

## Tài liệu theo sự kiện (AI03)

Chạy `node scripts/evaluation/check-docs.js` từ thư mục gốc sau khi cài thư viện Node. Lệnh dùng chính bộ tách chữ
và chia đoạn của SEMS để kiểm tra dung lượng, tiếng Việt, số trang và nguồn trích dẫn trong `rag.json`.
Không cần `.env`, DB hay dịch vụ AI. Lệnh này không chấm chất lượng câu trả lời.

| ID trong seed | Sự kiện | PDF | DOCX |
| --- | --- | --- | --- |
| 6 | Hackathon 24 giờ | [Thể lệ](docs/the-le-hackathon.pdf) | [Lịch trình](docs/lich-trinh-hackathon.docx) |
| 7 | Luyện thi lập trình thi đấu | [Lịch trình](docs/event-7/lich-trinh-luyen-thi.pdf) | [Phiếu tìm đường đi](docs/event-7/phieu-duong-di.docx) |
| 8 | Thiết kế giao diện web trên điện thoại | [Lịch trình](docs/event-8/lich-trinh-giao-dien.pdf) | [Phiếu rà soát](docs/event-8/phieu-ra-soat.docx) |

Lịch trình 7 và 8 dựa trên giờ, phòng, diễn giả và loại vé trong [dữ liệu mẫu](seed_eval.sql).
Ngày tổ chức thay đổi theo ngày nạp seed. Hai phiếu thực hành là tình huống mô phỏng soạn riêng cho SEMS.

**Thử qua giao diện** trên DB thử có seed và ai-service đang chạy. Đăng nhập `organizer2@sems.local`, mở
`/organizer/events/<id>/documents` (O09), tải đúng hai tệp của từng sự kiện và chờ trạng thái `ready`.
Ở trang chi tiết (C04), đối chiếu câu trả lời và nguồn. Các câu dưới đây dùng để thử thêm, không tính vào điểm AI03.

| Sự kiện | Câu hỏi thử | Kết quả mong đợi |
| --- | --- | --- |
| 7 | Phiên luyện thuật toán diễn ra ở đâu, bắt đầu lúc nào? | Phòng 2, 18:27. PDF trang 1. |
| 7 | Khi đi được cả năm chặng trong bảng, đường nhanh nhất từ A tới D mất bao lâu? | 6 phút qua B và C. Phiếu tìm đường đi, `page: null`. |
| 8 | Ai phụ trách hỏi đáp lúc 20:30? | Bùi Thanh Tùng. PDF trang 1. |
| 8 | Bài thử đăng ký vé yêu cầu màn hình rộng bao nhiêu? | 360 px. Phiếu rà soát, `page: null`. |
| 8 | Theo phiếu tìm đường đi, đường nhanh nhất từ A tới D mất bao lâu? | Từ chối vì tài liệu của sự kiện 8 không có bài này. Không trích nguồn từ sự kiện 7. |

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

- Khi chấm 41 câu Hackathon, dùng DB thử có seed sạch. `eval-rag.js` tự nạp hai tệp của sự kiện 6.
  Không tải tay trước vì tên tài liệu lưu qua O09 bỏ đuôi tệp, dễ tạo bản trùng khi chạy script.
  Script dừng nếu có tài liệu khác bộ thử hoặc tên trùng. Mỗi lần cần chạy thêm câu hỏi, script lập chỉ mục
  lại cho hai tệp mẫu. Dùng `node scripts/evaluation/eval-rag.js --prepare-only` nếu chỉ cần lập chỉ mục
  cho AI02 với mô hình embedding đang chạy, chưa gọi Gemini.
- `answer_keys`: mọi ý phải xuất hiện trong câu trả lời (không phân biệt hoa thường). `source`: tài liệu (và trang với PDF)
  phải nằm trong `citations`. DOCX không có số trang nên `page` là `null`.
  Chấm từng cụm chữ số, nên “5” không khớp “15” và “8” khớp “08:00”. Đọc lại các câu có phủ định trước khi báo cáo
  vì so từ khóa có thể tính cả “không được” khi đáp án yêu cầu “được”.
- `found: false` (6 câu): tài liệu không có thông tin, trợ lý phải trả `found: false`, không bịa.
- Chỉ số: tỉ lệ đúng (đủ ý + trích đúng nguồn) trên 35 câu, tỉ lệ từ chối đúng trên 6 câu; so sánh có / không rerank.
- `retrieval_hit` dựa trên các đoạn được chọn ngay trong lượt trả lời. Nếu Gemini lỗi sau khi truy hồi,
  vẫn giữ kết quả truy hồi. Lượt lỗi có `got_found` trống, tính 0 điểm trả lời hoặc từ chối và vẫn nằm trong mẫu số.

### Chọn ngưỡng trước khi chấm AI03

`node scripts/evaluation/calibrate-rag.js` dùng 24 dòng `[mã sự kiện, loại tệp hoặc null, câu hỏi]` trong
`rag_dev.json`. Chỉ dùng tài liệu sự kiện 7 và 8, độc lập với bộ Hackathon. Cần ai-service và DB thử cho
`ai_logs`. Lệnh không gọi Gemini và không đổi cấu hình.

Với mỗi ngưỡng từ 0,1 đến 0,6, đếm số câu có đoạn đạt ngưỡng trong đúng tệp trên 14 câu và số câu có
tất cả đoạn dưới ngưỡng trên 10 câu ngoài tài liệu. Giữ ngưỡng từ chối được ít nhất 8/10 câu, ưu tiên số
câu giữ đúng tệp cao nhất, rồi ngưỡng cao hơn nếu bằng nhau. Kết quả ở `results/rag_dev_scores.json`.
Đây là điểm trên đoạn gốc. Khi trả lời thật, nếu mọi đoạn gốc dưới ngưỡng, SEMS còn thử chấm các phần
ngắn của đoạn dài một lần rồi dùng đoạn gốc và trang gốc để trả lời.

### Đo hai chế độ trên cùng bộ Hackathon

Ghi lại `RAG_MIN_SCORE` dùng cho lần đo. Đặt biến trong tiến trình thử nếu muốn dùng ngưỡng đã chọn.
Chạy `node scripts/evaluation/eval-rag.js` để đo mới cả hai chế độ. Chế độ cosine lấy tối đa 5 đoạn
không áp ngưỡng của mô hình xếp hạng. CSV được ghi sau từng cặp câu và chế độ.

- `node scripts/evaluation/eval-rag.js --resume` chỉ bổ sung cặp còn thiếu.
- `node scripts/evaluation/eval-rag.js --retry-errors` chỉ thử lại cặp lỗi trong `results/rag.csv`.
- Khi câu hỏi, nhãn, tệp mẫu, tên mô hình hoặc ngưỡng đã đổi, hai lệnh này sẽ dừng. Lưu riêng kết quả cũ
  rồi đo lại từ đầu. Cũng đo lại khi thay mã xử lý, trọng số cùng tên hoặc chuyển từ CSV cũ chưa có
  `run_signature`. Dùng `node --test scripts/evaluation/eval-rag.test.js` để thử cách chấm ngoại tuyến.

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
- Mỗi lượt cần đủ bốn ảnh PNG 1024×576. Chạy `python scripts/evaluation/clip_score.py --label base` sau khi
  sinh ảnh. Nếu thiếu lượt, sai mô tả, tệp lỗi hoặc chưa đủ ảnh, xem `errors` trong `results/poster_summary.json`.
  Khi đó không có điểm CLIP chính thức và CSV điểm chỉ chứa tiêu đề. Khi đủ 80 ảnh, đối chiếu trung bình
  của cả 80 điểm với ngưỡng 0,28 trước khi làm tròn. Điểm ảnh tốt nhất mỗi mô tả chỉ để tham khảo.
- Khi có CSV điểm từng ảnh, báo cáo đối chiếu đủ 80 tên tệp, điểm trung bình và trung bình ảnh tốt nhất
  với JSON tổng hợp. Ba mô tả có trung bình bốn ảnh thấp nhất giúp chọn ví dụ để xem lại bằng mắt.
  Đối chiếu với mô tả gốc trước khi kết luận mô hình sai chủ đề hoặc bố cục.
- Khi sinh lại với cùng nhãn, CSV được đặt về trạng thái chưa chạy rồi cập nhật sau mỗi lượt.
  Nếu quá trình bị ngắt, các dòng chưa chạy sẽ không dùng ảnh cũ. Dùng nhãn khác để giữ lần đo trước.
- `within_20s` đếm số lượt đủ bốn ảnh mất tối đa 20 giây, gồm cả thời gian dựng prompt và thử lại.
  Xác nhận riêng phần cứng là GPU T4 trước khi kết luận về thời gian.
- Khảo sát ít nhất 10 người, chấm 1–5 theo ba tiêu chí đúng chủ đề, thẩm mỹ và dùng được làm ảnh bìa.
  Mục tiêu trung bình từ 3,5/5 theo đặc tả AI04.

### Tổng hợp phiếu khảo sát AI04

Với đợt khảo sát `B974FB4AAC`, dùng [bản PDF dành cho người chấm](AI04-B974FB4AAC.pdf).
Tệp gồm hướng dẫn và 20 trang ảnh. Gửi cùng một tệp cho mọi người, chỉ nhận một bộ ba điểm mỗi người
sau khi xem hết. Để tránh gợi ý câu trả lời, gửi liên kết trực tiếp đến PDF và nhận điểm qua tin nhắn riêng.
Không đăng phiếu hoặc thông tin người tham gia lên GitHub.

Từ thư mục gốc, chạy `python scripts/evaluation/poster_survey.py --label base` với nhãn của lần sinh.
Lệnh kiểm tra 80 PNG theo CSV như khi chấm CLIP. Mở `results/posters/base/survey.html` tại chỗ và in
thành PDF khổ A4 ngang, tỉ lệ 100%, tắt đầu và chân trang của trình duyệt. Kiểm tra có một trang hướng dẫn
và 20 trang ảnh. HTML cần các ảnh gốc và hai tệp CSS trong repo. Chỉ gửi PDF cho người chấm.
Mã bộ trên trang đầu được tính từ nội dung 20 mô tả và 80 ảnh, để tránh trộn phiếu giữa hai lần sinh.
Đối chiếu mã bộ khi nhận phiếu. Mã này dùng chung cho cả bộ, khác mã ẩn danh của từng người.

Với mỗi bộ ảnh, cho những người tham gia xem cùng bộ rồi ghi một dòng cho mỗi người vào
`results/posters/<label>/survey.csv`. Dùng CSV UTF-8, dòng tiêu đề `respondent_id,topic,aesthetics,cover`.
Mã người chấm là mã ẩn danh riêng, không dùng họ tên, email hoặc mã sinh viên. Ba cột điểm theo thứ tự
là đúng chủ đề, thẩm mỹ và dùng được làm ảnh bìa. Mỗi điểm là số nguyên từ 1 đến 5.

Chạy `clip_score.py` cho đúng nhãn rồi chạy `summarize.py`. Khi có đủ 20 mô tả, 80 ảnh và ít nhất
10 phiếu hợp lệ, bảng hiển thị trung bình từng tiêu chí và trung bình chung, so với mốc 3,5 trước khi
làm tròn. Báo cáo không xuất mã người chấm. Nếu thiếu điểm, trùng mã hoặc tệp khảo sát cũ hơn lần
sinh ảnh, kiểm tra lại dữ liệu gốc trước khi dùng kết quả. Đặt nhãn mới khi sinh bộ ảnh mới để
tránh dùng nhầm phiếu. Giữ phiếu trong thư mục kết quả cục bộ, không commit.

## sentiment/test.csv (AI05)

- Cột `text,label`, `label` ∈ `positive | neutral | negative`, UTF-8, xáo trộn với seed 42.
- 300 nhận xét khác nhau theo văn phong sự kiện trường (109 positive, 83 neutral, 108 negative): có câu không dấu, teencode,
  câu khen chê lẫn lộn (nhãn theo ý chính), câu rất ngắn ("Ổn.").
- Đây là tập **test trong miền**. Train/dev lấy từ bộ công khai (ví dụ UIT-VSFC) đặt ở `ai-service/training/data/`
  (không commit). Không trộn 300 câu này vào tập train.
- Nhận xét trong `database/seed.sql` chỉ có 36 câu khác nhau, nên không dùng làm tập đánh giá.

### Chạy baseline AI05 trên CPU (P1.11)

Chạy từ thư mục gốc trong môi trường Python riêng. Nguồn mặc định là
[UIT-VSFC của nhóm UIT NLP](https://huggingface.co/datasets/uitnlp/vietnamese_students_feedback).
Script giữ cách chia gốc gồm 11.426 câu train, 1.583 câu dev và 3.166 câu test. Tập validation được lưu thành `dev.csv`.

```sh
python -m pip install datasets pyarrow pandas scikit-learn pytest
python scripts/evaluation/prepare_sentiment.py
python -m pytest -q scripts/evaluation/test_prepare_sentiment.py
python scripts/evaluation/eval_sentiment.py
```

Nếu đã có [tệp gốc của UIT](https://huggingface.co/datasets/uitnlp/vietnamese_students_feedback/blob/7b56c6cb1c9c8523249f407044c838660df3811a/vietnamese_students_feedback.py),
đặt từng cặp `sents.txt` và `sentiments.txt` trong các thư mục `train/`, `dev/`, `test/` dưới
`ai-service/training/data/uit-vsfc/`. Thay lệnh chuẩn bị ở trên bằng
`python scripts/evaluation/prepare_sentiment.py --raw-dir ai-service/training/data/uit-vsfc`.
Chế độ này chỉ dùng thư viện chuẩn Python. Mỗi dòng văn bản tương ứng một dòng nhãn (0 tiêu cực, 1 trung tính, 2 tích cực).

Trước khi ghi CSV, script kiểm tra số dòng, nhãn, văn bản trống và câu trùng giữa các tập, kể cả tập SEMS.
So sánh sau khi chuẩn hóa Unicode NFC, chữ hoa thường và khoảng trắng. Câu lặp trong cùng tập được giữ nguyên.

Không truyền `--model` để chỉ chạy TF-IDF (1–2 gram) và Logistic Regression với seed 42. Mô hình học từ
`train.csv` của UIT. Đọc riêng hai dòng `uit_vsfc` và `sems_events` trong `scripts/evaluation/results/sentiment.csv`
để so sánh accuracy và macro-F1. Trong `sentiment_confusion.json`, hàng là nhãn thật và cột là nhãn dự đoán
theo thứ tự `negative`, `neutral`, `positive`.

`sentiment_classes.csv` tách kết quả từng hệ thống và tập kiểm thử thành ba dòng. Mỗi dòng ghi số câu
mang nhãn thật (`support`), số lần mô hình dự đoán nhãn đó (`predicted`), số lần đúng (`correct`),
precision, recall và F1. Lớp không được dự đoán có precision bằng 0. Macro-F1 là trung bình F1 của
cả ba lớp trước khi làm tròn. Dùng `python -m pytest -q scripts/evaluation/test_eval_sentiment.py` để kiểm tra.

Sao lưu kết quả cần giữ trước khi chạy lại vì các tệp AI05 sẽ được ghi đè. Script kiểm tra nhãn, số dự đoán
và tên mô hình trước khi ghi. Khi dùng nhiều `--model`, chọn các thư mục có tên cuối khác nhau để phân biệt
trong báo cáo. Mỗi mô hình được nạp lần lượt để giảm lượng bộ nhớ cần dùng.

### Đối chiếu AI05 trên hai tập kiểm thử (P1.12)

Để so sánh thêm ViSoBERT, xem [P1.11](../../../docs/P1_11.md). Trong cùng một lượt đánh giá,
thêm `--model ai-service/output/visobert-sems` bên cạnh `--model ai-service/output/xlmr-sems`.
Xác nhận cả hai thư mục chứa mô hình đã chọn trên tập phát triển trước khi chạy.

Sau khi chuẩn bị UIT-VSFC, chạy từ thư mục gốc trong môi trường Python 3.11 của ai-service.
Giữ riêng 300 câu SEMS. Dùng thư mục đầu ra mới nếu cần giữ mô hình cũ.

```sh
python -m pip install -r ai-service/requirements.txt datasets accelerate scikit-learn
python ai-service/training/train_sentiment.py --data_dir ai-service/training/data/sentiment --model FacebookAI/xlm-roberta-base --revision e73636d4f797dec63c3081bb6ed5c7b0bb3f2089 --out ai-service/output/xlmr-sems --epochs 4 --batch 32 --max_len 128
python scripts/evaluation/eval_sentiment.py --data_dir ai-service/training/data/sentiment --model ai-service/output/xlmr-sems
python scripts/evaluation/summarize.py
```

Phiên bản trên cố định bộ tách từ và trọng số ban đầu. Seed 42 được đặt trước khi tạo lớp phân loại.
CPU dùng độ chính xác đơn và gom câu theo độ dài. CUDA dùng FP16. Kết quả trên hai loại máy có thể khác.
Chọn lần lưu có macro-F1 cao nhất trên `dev.csv`. Dùng cả tập kiểm thử UIT-VSFC và tập SEMS khi so sánh,
ghi riêng kết quả của từng tập với mốc 0,80. Không chọn mô hình hay điều chỉnh ngưỡng bằng hai tập này.

`sentiment_predictions.csv` lưu thứ tự câu, nhãn thật và dự đoán, không chứa văn bản phản hồi.
STT bắt đầu từ 1 cho từng tập và bỏ qua dòng tiêu đề. Tệp tổng hợp đối chiếu SHA-256 trong
`sentiment_confusion.json`, thứ tự câu, nhãn thật và ma trận nhầm lẫn trước khi so sánh.
“Sửa đúng” đếm câu TF-IDF sai mà mô hình kia đúng. “Sai thêm” đếm trường hợp ngược lại.
Khi xuất hiện cảnh báo, chạy lại cả hai hệ thống trong cùng lệnh `eval_sentiment.py`.

## Chạy đánh giá (P1.12)

Cách nhanh nhất là chạy notebook `scripts/evaluation/SEMS_eval_colab.ipynb` trên Colab có GPU T4
([mở trên Colab](https://colab.research.google.com/github/Anhlnh/smart-event-management/blob/main/scripts/evaluation/SEMS_eval_colab.ipynb)).
Notebook dựng MySQL + seed, bật ai-service với mô hình thật, rồi chạy lần lượt các script dưới đây và tải về `results.zip`
(gồm `summary.md` có sẵn 5 bảng cho báo cáo). Khoá Gemini lấy từ Colab Secrets (`GEMINI_API_KEY`), không dán vào ô code.

| Tính năng | Lệnh                                                                                              | Kết quả                                             |
| --------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| AI01      | `node scripts/evaluation/build-index.js` rồi `python scripts/evaluation/eval_search.py --label embed-a` | `results/search_runs/embed-a.csv`                    |
| AI02      | `node scripts/evaluation/eval-agent.js --delay 6000`                                              | `results/agent.csv`, `agent_summary.json`           |
| AI03      | `node scripts/evaluation/eval-rag.js`                                                             | `results/rag.csv`, `rag_summary.json`               |
| AI04      | `node scripts/evaluation/eval-poster.js` rồi `python scripts/evaluation/clip_score.py`            | `results/posters/`, `poster_summary.json`           |
| AI05      | `prepare_sentiment.py` → `train_sentiment.py` → `eval_sentiment.py`                               | `results/sentiment.csv`, `sentiment_confusion.json` |
| Tổng hợp  | `python scripts/evaluation/summarize.py`                                                          | `results/summary.md` và `results/charts/*.svg`        |

Các script Node dùng đúng code của app (`src/ai/...`) nên số liệu phản ánh đúng hành vi trên web. AI03 chế độ `cosine`
(không rerank) lấy thẳng 5 đoạn có cosine cao nhất, vì ngưỡng `RAG_MIN_SCORE` chỉ áp được lên điểm của reranker.

### Biểu đồ cho báo cáo

Chạy lệnh tổng hợp từ thư mục gốc sau khi cập nhật kết quả. Lệnh chỉ đọc các tệp đánh giá và
`public/css/tokens.css`, không gọi mô hình. Mở `results/summary.md` và chọn biểu đồ được liên kết
trong từng phần. Giữ thư mục `charts/` bên cạnh tệp Markdown khi sao chép. Từng tệp SVG cũng có thể
chèn trực tiếp vào slide. Chỉ số trên thang 0–1 được hiển thị theo phần trăm, CLIPScore giữ thang 0–2,5.

Biểu đồ chỉ xuất hiện trong báo cáo khi có số liệu. Nếu CSV sinh poster mới hơn lần chấm CLIP,
chạy lại `clip_score.py` trước khi tổng hợp. AI05 dùng thêm `sentiment_classes.csv` và
`sentiment_confusion.json` để vẽ F1 từng nhãn và tìm cặp nhãn nhầm nhiều nhất theo số câu.
Mẫu số trong bảng lỗi là tổng số câu thực sự mang nhãn đó. Nếu các tệp không khớp về số lượng,
chạy lại `eval_sentiment.py` trên cùng dữ liệu trước khi dùng biểu đồ chi tiết.

### Phân tích lỗi cho P1.12

Với AI01, giữ thư mục `results/search_runs/details/` cạnh các CSV cùng tên. Báo cáo tính lại nDCG@10
từ danh sách kết quả và nhãn của từng câu để so sánh `hybrid_rerank` với `hybrid`. Chỉ hiển thị
phân tích khi bộ câu hỏi, thứ tự và điểm tổng khớp. Đọc các truy vấn giảm điểm theo số thứ tự từ 1
trong `search.json`, đối chiếu thứ hạng của từng đáp án trước và sau khi xếp hạng lại.

Với AI02 và AI03, giữ từng cặp CSV và JSON tổng hợp của cùng lần đo. CSV mới hơn JSON, mã câu trùng, nhãn không khớp
hoặc điểm khác bảng tổng hợp sẽ chặn phần tương ứng. Kiểm tra lại bộ câu hỏi, mô hình và ngưỡng
trước khi dùng `--resume` cho lượt đang dở. Nếu chỉ còn JSON cũ, vẫn xem được bảng tổng hợp nhưng
thiếu phân tích theo câu. Báo cáo chỉ liệt kê mã ví dụ, không chép hội thoại hay chi tiết lỗi dịch vụ.

- AI02 tính cả lượt lỗi trên 40 câu. Mốc 85% yêu cầu ít nhất 34 lần chọn đúng hàm đầu tiên.
  Kiểm tra riêng tham số và nội dung trả lời cuối. Xem `ai_logs` để biết khi nào hệ thống đã dùng
  mô hình dự phòng, vì tên trong bảng là mô hình cấu hình.
- AI03 so theo cặp khi hai chế độ dùng đúng cùng mã câu. Lượt lỗi vẫn mất điểm. Trong nhóm có đáp án,
  cần ít nhất 28/35 câu đúng kèm nguồn. Bộ hiện tại có 6 câu ngoài tài liệu nên cần từ chối đúng
  ít nhất 5/6 để đạt 80%. Mỗi lượt chỉ tính một nguyên nhân đầu tiên. Đọc lại đáp án, tệp và trang
  trước khi kết luận nội dung sai, nhất là câu chứa phủ định hoặc cách nói đồng nghĩa.
- Kiểm tra ngoại tuyến bằng `python -m pytest -q scripts/evaluation/test_question_results.py`.
