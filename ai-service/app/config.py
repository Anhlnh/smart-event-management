"""Cấu hình ai-service, đọc từ biến môi trường (file ai-service/.env khi chạy local).

Không hard-code tên mô hình ở chỗ khác: mọi tên mô hình lấy từ đây.
"""

import os
from pathlib import Path

try:  # python-dotenv là tuỳ chọn: có thì nạp ai-service/.env
    from dotenv import load_dotenv

    load_dotenv(Path(__file__).resolve().parent.parent / ".env")
except ImportError:  # pragma: no cover
    pass


def _bool(name: str, default: bool = False) -> bool:
    return os.getenv(name, str(default)).lower() in {"1", "true", "yes"}


# Bảo mật: Node gửi header X-AI-Token; để trống khi chạy local một mình
AI_SERVICE_TOKEN = os.getenv("AI_SERVICE_TOKEN", "")

# AI01 + AI03: bi-encoder và cross-encoder
# EMBED_BACKEND=hash dùng vector băm giả (không tải mô hình) để chạy thử/CI.
EMBED_BACKEND = os.getenv("EMBED_BACKEND", "sentence_transformers")
EMBED_MODEL = os.getenv("EMBED_MODEL", "Qwen/Qwen3-Embedding-0.6B")
EMBED_QUERY_PROMPT = os.getenv(
    "EMBED_QUERY_PROMPT",
    "Instruct: Given a Vietnamese search query, retrieve relevant events, videos or documents\nQuery: ",
)
EMBED_PASSAGE_PROMPT = os.getenv("EMBED_PASSAGE_PROMPT", "")
RERANK_ENABLED = _bool("RERANK_ENABLED", True)
RERANK_MODEL = os.getenv("RERANK_MODEL", "BAAI/bge-reranker-v2-m3")

# AI01: tham số truy hồi
SEARCH_CANDIDATES = int(os.getenv("SEARCH_CANDIDATES", "50"))  # top-k mỗi nhánh BM25/dense
RERANK_TOP = int(os.getenv("RERANK_TOP", "20"))  # số ứng viên đưa vào cross-encoder
RERANK_BATCH_SIZE = max(1, int(os.getenv("RERANK_BATCH_SIZE", "4")))
RRF_K = int(os.getenv("RRF_K", "60"))  # hằng số Reciprocal Rank Fusion
INDEX_DIR = Path(os.getenv("INDEX_DIR", Path(__file__).resolve().parent.parent / "data" / "index"))

# AI04: sinh ảnh. IMAGE_BACKEND = diffusers (GPU local/Colab) | hf_inference (Hugging Face Inference API) | off
IMAGE_BACKEND = os.getenv("IMAGE_BACKEND", "diffusers")
IMAGE_MODEL = os.getenv("IMAGE_MODEL", "stabilityai/sdxl-turbo")
IMAGE_LORA = os.getenv("IMAGE_LORA", "")  # đường dẫn/ID LoRA phong cách poster, để trống nếu chưa có
IMAGE_STEPS = int(os.getenv("IMAGE_STEPS", "4"))
IMAGE_GUIDANCE = float(os.getenv("IMAGE_GUIDANCE", "0.0"))
HF_TOKEN = os.getenv("HF_TOKEN", "")

# AI05: phân loại cảm xúc. SENTIMENT_MODEL trỏ tới mô hình nhóm fine-tune (thư mục hoặc ID trên Hugging Face Hub).
SENTIMENT_BACKEND = os.getenv("SENTIMENT_BACKEND", "transformers")  # transformers | keyword (giả lập)
SENTIMENT_MODEL = os.getenv("SENTIMENT_MODEL", "wonrax/phobert-base-vietnamese-sentiment")
# Nhãn đầu ra của mô hình → nhãn chuẩn của SEMS
SENTIMENT_LABEL_MAP = {
    "POS": "positive",
    "NEG": "negative",
    "NEU": "neutral",
    "positive": "positive",
    "negative": "negative",
    "neutral": "neutral",
    "LABEL_0": "negative",
    "LABEL_1": "neutral",
    "LABEL_2": "positive",
}
