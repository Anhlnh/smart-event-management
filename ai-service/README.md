# ai-service — mô hình AI tự dựng của SEMS

Service Python (FastAPI) chạy các mô hình nhóm tự dựng và đánh giá. Chỉ server Node gọi, qua `src/services/aiService.js`;
trình duyệt không bao giờ gọi thẳng. Phụ trách: P1.

| Endpoint | Tính năng | Mô hình mặc định (đổi trong `.env`) | Cần GPU |
| --- | --- | --- | --- |
| `POST /search/index`, `POST /search` | AI01 tìm kiếm ngữ nghĩa | BM25 + `Qwen/Qwen3-Embedding-0.6B` + RRF + `BAAI/bge-reranker-v2-m3` | Không |
| `POST /embed`, `POST /rerank` | AI03 trợ lý tài liệu (Node lưu vector, Gemini viết câu trả lời) | như trên | Không |
| `POST /generate/poster` | AI04 sinh poster | `stabilityai/sdxl-turbo` (+ LoRA tuỳ chọn) | **Có** |
| `POST /sentiment` | AI05 cảm xúc phản hồi | PhoBERT có sẵn, có thể chuyển sang ViSoBERT hoặc XLM-R nhóm huấn luyện | Không, có thể huấn luyện trên CPU |
| `GET /health` | kiểm tra | – | – |

Kiểm tra lại tên mô hình trên huggingface.co trước khi dùng. Đổi mô hình = đổi biến trong `.env`, không sửa code.

## Chạy local (CPU, Python 3.11+)

```bash
cd ai-service
python -m venv .venv
source .venv/bin/activate            # Windows Git Bash: source .venv/Scripts/activate
pip install -r requirements.txt
cp .env.example .env                 # điền AI_SERVICE_TOKEN trùng với .env của Node
uvicorn app.main:app --port 8000 --reload
```

Mở http://localhost:8000/docs để thử từng endpoint. Lần gọi đầu có thể phải tải vài GB trọng số.
Máy yếu hoặc chỉ làm giao diện: đặt `EMBED_BACKEND=hash`, `SENTIMENT_BACKEND=keyword`, `IMAGE_BACKEND=off` để chạy bằng
backend giả, không tải mô hình (kết quả không dùng cho báo cáo).

### Gắn nhãn phản hồi bằng mô hình của nhóm (P1.11)

[Hướng dẫn và số đo AI05](../docs/P1_11.md) ghi phiên bản ViSoBERT, cách kiểm tra bộ tách từ,
cách dùng `--tokenizer-json` khi Transformers không đọc được SentencePiece BPE và cách đo trên hai tập riêng.
Sau khi tạo đủ thư mục mô hình, đặt `SENTIMENT_BACKEND=transformers` và `SENTIMENT_MODEL=output/visobert-sems`
trong `ai-service/.env`. Khởi động lại từ thư mục `ai-service/`.

Dùng MySQL **thử riêng** có dữ liệu mẫu. Từ gốc repo, chạy
`npm run test:account -- --expect-ai05-model output/visobert-sems` để kiểm tra tên mô hình, điểm tin cậy,
bộ lọc và thống kê. Chế độ này báo lỗi nếu nhận xét có chữ chỉ được gán nhãn theo sao.

### Kiểm tra từ Node (P1.03)

Giữ FastAPI đang chạy. Dùng Node ≥ 22, `npm ci` và **MySQL thử riêng** đã khởi tạo các bảng SEMS.
Đặt `AI_SERVICE_URL=http://127.0.0.1:8000` trong `.env` ở gốc repo và đặt cùng một `AI_SERVICE_TOKEN` thử,
khác rỗng, ở cả hai bên. Không truyền khóa trên dòng lệnh. Khởi động lại sau khi đổi cấu hình.

| Chạy từ gốc repo | Khi nào dùng |
| --- | --- |
| `npm run ai:check -- --service-only` | Thử đường truyền, kể cả với backend giả. |
| `npm run ai:check -- --service-only --real-models` | Xác nhận dòng 14. Lệnh dừng nếu `/health` báo dùng hash, tắt xếp hạng hoặc thiếu tên mô hình. |

Cả hai lệnh đều bỏ qua Gemini. **Cần đủ bốn kết quả trong cùng một lượt**.

1. `aiService.health()` nhận `ok: true`. Đây là bước công khai.
2. Gọi `/rerank` với danh sách rỗng và thiếu token phải nhận HTTP 401. Nếu nhận 200, ngừng chia sẻ dịch vụ và kiểm tra cấu hình FastAPI.
3. Node gửi `X-AI-Token` khi gọi `/embed`, nhận một vector có chuẩn L2 bằng 1.
4. Node gửi token khi gọi `/rerank`, nhận hai điểm thuộc [0, 1]. Kiểm tra thêm hai dòng `embed`, `rerank` có `status=ok` trong `ai_logs`.

**Khi chạy CPU** dùng `EMBED_BACKEND=sentence_transformers`, `RERANK_ENABLED=true` và đặt hai tên mô hình
trong `ai-service/.env`. Xem [cấu hình E5 và tiền tố](../scripts/evaluation/datasets/README.md#đo-bm25-và-so-sánh-hai-mô-hình-embedding-p106).
Nếu dùng bản đã tải theo mã phiên bản, có thể trỏ hai biến mô hình vào đúng thư mục chứa `config.json` và trọng số.
Đường dẫn tương đối tính từ `ai-service/`. Tránh dùng đường dẫn chứa tên cá nhân vì `/health` trả hai trường này.

Lần đầu nạp mô hình có thể vượt 15 giây. Tạm tăng `AI_SERVICE_TIMEOUT_MS` **chỉ cho tiến trình thử**,
sau đó đo lại với giới hạn thường dùng. Nếu lỗi, xem `ai_logs.error_message` trên MySQL thử và nhật ký FastAPI.
HTTP 401 ở bước 3 thường do token hai đầu khác nhau. Dùng đúng URL cuối cùng, không qua chuyển hướng.

### Đối chiếu trên CPU ngày 30/12/2026

Windows, Ryzen AI 9 HX 370, Python 3.11.9, Node 24.11.1, MySQL 8 trên máy thử. Hai mô hình dùng trọng số
đã tải trước, `intfloat/multilingual-e5-small` (`614241f6`) và `cross-encoder/mmarco-mMiniLMv2-L12-H384-v1` (`1427fd65`).
Đây là thời gian từng bước của lệnh Node, gồm cả ghi log.

| Lượt | /health | Thiếu token | /embed | /rerank |
| --- | ---: | ---: | ---: | ---: |
| Lần đầu nạp, giới hạn 120 giây | 92 ms | 401 · 13 ms | 17 831 ms | 5 631 ms |
| Trung vị 5 lượt đã nạp, giới hạn 15 giây | 28 ms | 401 · 9 ms | 54 ms | 31 ms |

Cả 5 lượt đều trả vector 384 chiều và điểm 0,48 / 0,01 (làm tròn), đủ 10 dòng log thành công.
Lượt thử riêng với token sai bị chặn tại `/embed` (401). Số đo trên chỉ áp dụng cho hai mô hình và máy này.

## Kiểm tra Colab và ngrok (P1.03, dòng 15)

Dùng [notebook kiểm tra](SEMS_P103_colab.ipynb) với **[Colab kết nối Jupyter trên máy thử của nhóm](https://research.google.com/colaboratory/local-runtimes.html)**.
Đọc mã trước khi kết nối. [Quy định Colab](https://research.google.com/colaboratory/faq.html) hạn chế kết nối proxy
trên máy ảo do Google quản lý. Quy trình dưới đây dùng máy do nhóm quản lý, có quyền mở đường hầm tạm thời.

1. Trên máy thử, dùng cùng bản mã nguồn cho Jupyter, Node và FastAPI. Cài môi trường như trên, cấu hình hai
   mô hình thật và MySQL cục bộ. Mở Jupyter từ gốc repo hoặc `ai-service/`. Không cần chạy sẵn FastAPI.
2. Mở notebook trong Colab và kết nối với runtime này. Điền tên MySQL thử khớp với cấu hình Node ở ô đầu.
   Giữ `use_ngrok = False`. Chạy các ô từ trên xuống. Notebook tự tạo token dùng một lần và chỉ mục rỗng,
   khởi động FastAPI trên cổng riêng rồi gọi lệnh Node. Cần đủ bốn dấu ✔ trước khi thử đường hầm.
3. Khi có quyền, cấu hình [ngrok CLI](https://ngrok.com/docs/gateway/agent/cli) riêng trên máy thử,
   giữ cổng 4040 trống. Không dán khóa vào ô lệnh. Bật `use_ngrok = True` và chạy lại từ đầu.
   Sau khi qua bước cục bộ, notebook mở ngrok với `--inspect=false`, chỉ nhận URL HTTPS từ
   [agent trên máy](https://ngrok.com/docs/gateway/agent/api) trỏ đúng cổng mới mở và lặp lại phép kiểm tra.
4. Ghi SHA, tên mô hình, hai nhóm kết quả, thời gian, bốn dòng log thành công và xác nhận tiến trình đã đóng.
   Chỉ kết luận đã thử ngrok khi thấy đủ bốn dấu ✔ **ở cả hai nhóm**. Không chia sẻ URL, token hay ảnh chụp chứa khóa.
   Nếu bị ngắt kernel, kiểm tra và dừng các tiến trình vừa mở trước khi ngắt runtime.

Notebook tắt sinh ảnh và không dùng dữ liệu thật. Để chạy **AI04** trên máy có GPU, cài thêm
`pip install -r requirements-gpu.txt`, đặt `IMAGE_BACKEND=diffusers` trong `ai-service/.env` rồi khởi động FastAPI riêng
theo hướng dẫn local. Không có GPU lúc demo thì dùng `IMAGE_BACKEND=hf_inference` và `HF_TOKEN`.
Xem [quy trình đánh giá AI04](../scripts/evaluation/datasets/README.md) khi cần đo trên T4.

## Test và lint

```bash
pip install -r requirements-dev.txt
pytest            # chạy bằng backend giả, không tải mô hình
ruff check .
```

## Đánh giá (bảng cho báo cáo)

- AI01 dùng một dịch vụ thử riêng. Xem [cách chọn mô hình cho CPU, lập chỉ mục và so sánh bốn chế độ](../scripts/evaluation/datasets/README.md#đo-bm25-và-so-sánh-hai-mô-hình-embedding-p106).
  Sau khi nâng cấp từ chỉ mục cũ hoặc đổi mô hình, chạy `node scripts/evaluation/build-index.js` từ thư mục gốc để tạo lại `search.npz`.
  Đặt `AI_SERVICE_URL` và `AI_SERVICE_TOKEN` trong môi trường tiến trình trước khi chạy `python ../scripts/evaluation/eval_search.py --label embed-a` từ `ai-service/`.
- AI05 dùng XLM-R mặc định khi huấn luyện. Xem [cách so với TF-IDF trên hai tập kiểm thử](../scripts/evaluation/datasets/README.md#đối-chiếu-ai05-trên-hai-tập-kiểm-thử-p112).
  Khi thử mô hình vừa lưu, đặt `SENTIMENT_BACKEND=transformers` và `SENTIMENT_MODEL=output/xlmr-sems` trong môi trường
  của tiến trình chạy từ `ai-service/`. Việc huấn luyện không tự đổi cấu hình ứng dụng.
- AI03, AI04: xem `scripts/evaluation/datasets/README.md`.

## Luật riêng cho thư mục này

- Chỉ Python trong `ai-service/`; Node không import mô hình, chỉ gọi HTTP qua `src/services/aiService.js`.
- Mọi tên mô hình, ngưỡng, số ứng viên đọc từ `app/config.py` (biến môi trường), không hard-code trong route.
- Endpoint mới hoặc đổi request/response = đổi contract: cập nhật `docs/API_CONTRACT.md` mục ai-service trong cùng PR.
- Không commit trọng số mô hình, `data/`, `output/` (đã có trong `.gitignore`).
