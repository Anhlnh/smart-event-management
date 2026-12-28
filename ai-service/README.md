# ai-service — mô hình AI tự dựng của SEMS

Service Python (FastAPI) chạy các mô hình nhóm tự dựng và đánh giá. Chỉ server Node gọi, qua `src/services/aiService.js`;
trình duyệt không bao giờ gọi thẳng. Phụ trách: P1.

| Endpoint | Tính năng | Mô hình mặc định (đổi trong `.env`) | Cần GPU |
| --- | --- | --- | --- |
| `POST /search/index`, `POST /search` | AI01 tìm kiếm ngữ nghĩa | BM25 + `Qwen/Qwen3-Embedding-0.6B` + RRF + `BAAI/bge-reranker-v2-m3` | Không |
| `POST /embed`, `POST /rerank` | AI03 trợ lý tài liệu (Node lưu vector, Gemini viết câu trả lời) | như trên | Không |
| `POST /generate/poster` | AI04 sinh poster | `stabilityai/sdxl-turbo` (+ LoRA tuỳ chọn) | **Có** |
| `POST /sentiment` | AI05 cảm xúc phản hồi | XLM-R nhóm fine-tune (`training/train_sentiment.py`) hoặc PhoBERT có sẵn | Không, có thể huấn luyện trên CPU |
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

### Kiểm tra kết nối từ Node (P1.03)

1. Giữ FastAPI đang chạy. Trong `.env` ở gốc repo, đặt `AI_SERVICE_URL=http://127.0.0.1:8000` và
   `AI_SERVICE_TOKEN` trùng với giá trị riêng trong `ai-service/.env`. Khởi động lại tiến trình sau khi đổi cấu hình.
2. Dùng MySQL thử riêng đã khởi tạo vì Node ghi `ai_logs`. Từ thư mục gốc, chạy
   `npm run ai:check -- --service-only`. Tùy chọn này bỏ qua Gemini. Không truyền token trên dòng lệnh.
3. Cần đủ bốn bước đạt. `/health` công khai báo đang chạy, `/rerank` với danh sách rỗng và không có token
   trả HTTP 401, sau đó Node gửi token để lấy vector chuẩn hoá và hai điểm xếp hạng hợp lệ.
   Kết quả với backend giả chỉ xác nhận đường truyền và cấu trúc phản hồi.
4. Nếu nhận 200 ở bước thiếu token, dừng chia sẻ URL, kiểm tra biến phía FastAPI rồi khởi động lại.
   Nếu bước có token bị từ chối, đối chiếu cấu hình hai đầu. Dùng URL cuối cùng, không qua chuyển hướng.
   Nếu tải mô hình quá thời gian chờ, chờ dịch vụ nạp xong rồi thử lại. Chỉ chia sẻ tên bước và mã lỗi.

## Chạy trên Colab khi cần GPU (P1.03, AI04)

Trong mục Secrets của Colab, thêm `AI_SERVICE_TOKEN` và `NGROK_AUTHTOKEN`, chỉ cấp quyền truy cập cho
notebook của nhóm. Thử dịch vụ trên loopback trước khi mở đường hầm. Không đưa khoá vào ô lệnh hoặc kết quả notebook.

```python
!git clone https://github.com/Anhlnh/smart-event-management.git
%cd smart-event-management/ai-service
!pip install -q -r requirements.txt -r requirements-gpu.txt pyngrok
import os, subprocess, sys, time
from urllib.request import urlopen
from google.colab import userdata
from pyngrok import ngrok

token = userdata.get("AI_SERVICE_TOKEN")
if not token or not token.strip():
    raise ValueError("Thiếu AI_SERVICE_TOKEN")
ngrok.set_auth_token(userdata.get("NGROK_AUTHTOKEN"))
server = subprocess.Popen(
    [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000"],
    env={**os.environ, "IMAGE_BACKEND": "diffusers", "AI_SERVICE_TOKEN": token},
)
for _ in range(60):
    if server.poll() is not None:
        raise RuntimeError("FastAPI không khởi động được")
    try:
        with urlopen("http://127.0.0.1:8000/health", timeout=2) as response:
            if response.status == 200:
                break
    except OSError:
        pass
    time.sleep(1)
else:
    server.terminate()
    raise TimeoutError("FastAPI chưa sẵn sàng")
```

Sau khi xác nhận đúng tiến trình và token, mở đường hầm trong ô riêng.

```python
tunnel = ngrok.connect("127.0.0.1:8000")
print(tunnel.public_url)
```

Chỉ chia sẻ URL HTTPS với người chạy Node. Cập nhật `AI_SERVICE_URL`, chạy lại bốn bước kiểm tra trên và
nạp lại chỉ mục nếu đổi phiên Colab. Kết thúc buổi thử bằng `ngrok.disconnect(tunnel.public_url)` và
`server.terminate()`. Lần chạy tiếp theo kiểm tra lại URL.

Không có GPU lúc demo thì dùng `IMAGE_BACKEND=hf_inference` + `HF_TOKEN`.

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
