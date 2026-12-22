# ai-service — mô hình AI tự dựng của SEMS

Service Python (FastAPI) chạy các mô hình nhóm tự dựng và đánh giá. Chỉ server Node gọi, qua `src/services/aiService.js`;
trình duyệt không bao giờ gọi thẳng. Phụ trách: P1.

| Endpoint | Tính năng | Mô hình mặc định (đổi trong `.env`) | Cần GPU |
| --- | --- | --- | --- |
| `POST /search/index`, `POST /search` | AI01 tìm kiếm ngữ nghĩa | BM25 + `Qwen/Qwen3-Embedding-0.6B` + RRF + `BAAI/bge-reranker-v2-m3` | Không |
| `POST /embed`, `POST /rerank` | AI03 trợ lý tài liệu (Node lưu vector, Gemini viết câu trả lời) | như trên | Không |
| `POST /generate/poster` | AI04 sinh poster | `stabilityai/sdxl-turbo` (+ LoRA tuỳ chọn) | **Có** |
| `POST /sentiment` | AI05 cảm xúc phản hồi | XLM-R nhóm fine-tune (`training/train_sentiment.py`) hoặc PhoBERT có sẵn | Không (train cần GPU) |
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

Mở http://localhost:8000/docs để thử từng endpoint. Lần gọi đầu tải mô hình về (vài trăm MB), các lần sau nhanh.
Máy yếu hoặc chỉ làm giao diện: đặt `EMBED_BACKEND=hash`, `SENTIMENT_BACKEND=keyword`, `IMAGE_BACKEND=off` để chạy bằng
backend giả, không tải mô hình (kết quả không dùng cho báo cáo).

## Chạy trên Colab/Kaggle khi cần GPU (AI04)

```python
!git clone https://github.com/Anhlnh/smart-event-management.git
%cd smart-event-management/ai-service
!pip install -q -r requirements.txt -r requirements-gpu.txt pyngrok
import os, subprocess
os.environ.update({"IMAGE_BACKEND": "diffusers", "AI_SERVICE_TOKEN": "<chuỗi bí mật>"})
subprocess.Popen(["uvicorn", "app.main:app", "--port", "8000"])
from pyngrok import ngrok
ngrok.set_auth_token("<ngrok token>")
print(ngrok.connect(8000).public_url)   # dán vào AI_SERVICE_URL trong .env của Node
```

Không có GPU lúc demo thì dùng `IMAGE_BACKEND=hf_inference` + `HF_TOKEN`.

## Test và lint

```bash
pip install -r requirements-dev.txt
pytest            # chạy bằng backend giả, không tải mô hình
ruff check .
```

## Đánh giá (bảng cho báo cáo)

- AI01: `python ../scripts/evaluation/eval_search.py --token <AI_SERVICE_TOKEN>` → so sánh bm25 / dense / hybrid / hybrid_rerank.
- AI05: `python training/train_sentiment.py --baseline` rồi `python training/train_sentiment.py` → macro-F1 baseline và PhoBERT.
- AI03, AI04: xem `scripts/evaluation/datasets/README.md`.

## Luật riêng cho thư mục này

- Chỉ Python trong `ai-service/`; Node không import mô hình, chỉ gọi HTTP qua `src/services/aiService.js`.
- Mọi tên mô hình, ngưỡng, số ứng viên đọc từ `app/config.py` (biến môi trường), không hard-code trong route.
- Endpoint mới hoặc đổi request/response = đổi contract: cập nhật `docs/API_CONTRACT.md` mục ai-service trong cùng PR.
- Không commit trọng số mô hình, `data/`, `output/` (đã có trong `.gitignore`).
