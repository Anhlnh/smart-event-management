"""Nạp mô hình một lần, dùng lại cho mọi request (lazy: chỉ tải khi endpoint đầu tiên cần).

Mỗi mô hình có một backend "giả" (hash / keyword / off) để chạy thử và chạy CI mà không cần tải trọng số.
"""

from __future__ import annotations

import base64
import hashlib
import inspect
import io
import re
import threading
from functools import lru_cache

import numpy as np

from . import config

# ---------------------------------------------------------------------------
# Bi-encoder (AI01, AI03)
# ---------------------------------------------------------------------------


def _hash_vector(text: str, dim: int = 256) -> np.ndarray:
    """Vector giả từ băm từ (bag-of-words băm). Chỉ để chạy thử, KHÔNG dùng cho kết quả báo cáo."""
    vec = np.zeros(dim, dtype=np.float32)
    for token in tokenize(text):
        idx = int(hashlib.md5(token.encode()).hexdigest(), 16) % dim
        vec[idx] += 1.0
    norm = np.linalg.norm(vec)
    return vec / norm if norm else vec


@lru_cache(maxsize=1)
def _sentence_transformer():
    from sentence_transformers import SentenceTransformer

    model = SentenceTransformer(config.EMBED_MODEL)
    return model.float() if model.device.type == "cpu" else model


def embed(texts: list[str], kind: str = "passage") -> np.ndarray:
    """Trả ma trận (n, d) đã chuẩn hoá L2. kind='query' thêm instruction cho câu truy vấn (Qwen3-Embedding, e5…)."""
    if config.EMBED_BACKEND == "hash":
        return np.stack([_hash_vector(t) for t in texts]) if texts else np.zeros((0, 256), dtype=np.float32)
    if not texts:
        return np.empty((0, 0), dtype=np.float32)
    model = _sentence_transformer()
    prefix = config.EMBED_QUERY_PROMPT if kind == "query" else config.EMBED_PASSAGE_PROMPT
    inputs = [prefix + text for text in texts]
    # Một số checkpoint chạy bfloat16. Chuẩn hóa ở float32 để giữ chuẩn L2 khi API làm tròn 6 chữ số.
    raw = model.encode(inputs, normalize_embeddings=False, batch_size=16, show_progress_bar=False)
    vectors = np.asarray(raw, dtype=np.float32)
    if vectors.ndim != 2 or len(vectors) != len(inputs):
        raise ValueError("Số vector không khớp số văn bản")
    norms = np.linalg.norm(vectors, axis=1, keepdims=True)
    if not np.all(np.isfinite(norms) & (norms > 0)):
        raise ValueError("Vector embedding không hợp lệ")
    return vectors / norms


# ---------------------------------------------------------------------------
# Cross-encoder reranker (AI01 tầng 2, AI03)
# ---------------------------------------------------------------------------


@lru_cache(maxsize=1)
def _cross_encoder():
    from sentence_transformers import CrossEncoder
    from torch.nn import Sigmoid

    # Có checkpoint đã áp sigmoid, có checkpoint trả logit. Đặt tường minh để chỉ áp đúng một lần.
    parameters = inspect.signature(CrossEncoder).parameters
    activation = "activation_fn" if "activation_fn" in parameters else "default_activation_function"
    return CrossEncoder(config.RERANK_MODEL, max_length=512, **{activation: Sigmoid()})


def rerank(query: str, passages: list[str]) -> list[float]:
    """Điểm liên quan 0..1 (sigmoid) cho từng đoạn, cùng thứ tự đầu vào."""
    if not passages:
        return []
    if config.EMBED_BACKEND == "hash" or not config.RERANK_ENABLED:
        q = _hash_vector(query)
        return [float((q @ _hash_vector(p) + 1) / 2) for p in passages]
    # CrossEncoder gom các cặp gần độ dài và trả điểm về đúng thứ tự đầu vào.
    scores = _cross_encoder().predict(
        [(query, p) for p in passages], batch_size=config.RERANK_BATCH_SIZE, show_progress_bar=False
    )
    return [float(score) for score in scores]


# ---------------------------------------------------------------------------
# Tách từ cho BM25 (AI01)
# ---------------------------------------------------------------------------

_TOKEN_RE = re.compile(r"[\wÀ-ỹ]+", re.UNICODE)


def tokenize(text: str) -> list[str]:
    """Tách từ theo chữ cái/số, chữ thường. Có thể thay bằng underthesea.word_tokenize để so sánh (ablation)."""
    return _TOKEN_RE.findall(text.lower())


# ---------------------------------------------------------------------------
# Phân loại cảm xúc (AI05)
# ---------------------------------------------------------------------------

_POS_WORDS = {"hay", "tốt", "tuyệt", "thích", "bổ", "ích", "xuất", "sắc", "hài", "lòng", "chuyên", "nghiệp"}
_NEG_WORDS = {"tệ", "chán", "dở", "kém", "trễ", "muộn", "thất", "vọng", "ồn", "lộn", "xộn", "không"}


@lru_cache(maxsize=1)
def _sentiment_pipeline():
    from transformers import pipeline

    return pipeline("text-classification", model=config.SENTIMENT_MODEL, truncation=True, max_length=256)


def sentiment(texts: list[str]) -> list[dict]:
    """Trả [{label: positive|neutral|negative, score}] cho từng câu."""
    if config.SENTIMENT_BACKEND == "keyword":
        out = []
        for t in texts:
            toks = set(tokenize(t))
            pos, neg = len(toks & _POS_WORDS), len(toks & _NEG_WORDS)
            label = "positive" if pos > neg else "negative" if neg > pos else "neutral"
            out.append({"label": label, "score": 0.5})
        return out
    preds = _sentiment_pipeline()(texts, batch_size=16)
    return [
        {"label": config.SENTIMENT_LABEL_MAP.get(p["label"], "neutral"), "score": round(float(p["score"]), 3)}
        for p in preds
    ]


# ---------------------------------------------------------------------------
# Sinh ảnh poster (AI04)
# ---------------------------------------------------------------------------


_IMAGE_LOCK = threading.Lock()


@lru_cache(maxsize=1)
def _diffusers_pipeline():
    import torch
    from diffusers import AutoPipelineForText2Image

    device = "cuda" if torch.cuda.is_available() else "cpu"
    dtype = torch.float16 if device == "cuda" else torch.float32
    pipe = AutoPipelineForText2Image.from_pretrained(config.IMAGE_MODEL, torch_dtype=dtype)
    if config.IMAGE_LORA:
        pipe.load_lora_weights(config.IMAGE_LORA)
    pipe = pipe.to(device)
    # VAE của SDXL tràn số ở fp16 nên diffusers tự nâng VAE lên fp32 lúc giải mã, nhưng có bản lại để latent ở fp16
    # và báo "Input type (c10::Half) and bias type (float)". Giữ VAE ở fp32 cố định và tự giải mã ở _decode_latents.
    pipe.vae.to(torch.float32)
    return pipe


def _decode_latents(pipe, latents):
    """Giải mã latent bằng VAE fp32 (tránh lệch kiểu Half/float và ảnh đen do tràn số fp16)."""
    import torch

    vae = pipe.vae
    latents = latents.to(device=vae.device, dtype=torch.float32)
    mean = getattr(vae.config, "latents_mean", None)
    std = getattr(vae.config, "latents_std", None)
    if mean is not None and std is not None:
        mean = torch.tensor(mean).view(1, -1, 1, 1).to(latents)
        std = torch.tensor(std).view(1, -1, 1, 1).to(latents)
        latents = latents * std / vae.config.scaling_factor + mean
    else:
        latents = latents / vae.config.scaling_factor
    if latents.is_cuda:
        torch.cuda.empty_cache()
    # Giải mã từng ảnh: 4 ảnh 1024×576 ở fp32 cùng lúc cần hơn 2 GB VRAM, T4 15 GB đã gần đầy vì các mô hình khác.
    out = []
    with torch.no_grad():
        for i in range(latents.shape[0]):
            out.append(vae.decode(latents[i : i + 1], return_dict=False)[0].cpu())
    if latents.is_cuda:
        torch.cuda.empty_cache()
    return pipe.image_processor.postprocess(torch.cat(out), output_type="pil")


def _to_data_url(image) -> str:
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def generate_posters(prompt: str, negative_prompt: str | None, n: int, width: int, height: int, seed: int | None):
    """Sinh n ảnh, trả danh sách data URL PNG."""
    if config.IMAGE_BACKEND == "off":
        raise RuntimeError("IMAGE_BACKEND=off: chưa bật sinh ảnh trên máy này")
    if config.IMAGE_BACKEND == "hf_inference":
        from huggingface_hub import InferenceClient

        client = InferenceClient(token=config.HF_TOKEN or None)
        images = [
            client.text_to_image(
                prompt, negative_prompt=negative_prompt, model=config.IMAGE_MODEL, width=width, height=height
            )
            for _ in range(n)
        ]
        return [_to_data_url(img) for img in images]

    import torch

    # Một GPU: nạp và sinh lần lượt. Hai request đầu cùng nạp pipeline song song sẽ hỏng
    # ("Cannot copy out of meta tensor").
    with _IMAGE_LOCK:
        pipe = _diffusers_pipeline()
        generator = torch.Generator(device=pipe.device).manual_seed(seed) if seed is not None else None
        result = pipe(
            prompt=prompt,
            negative_prompt=negative_prompt,
            num_images_per_prompt=n,
            width=width,
            height=height,
            num_inference_steps=config.IMAGE_STEPS,
            guidance_scale=config.IMAGE_GUIDANCE,
            generator=generator,
            output_type="latent",
        )
        images = _decode_latents(pipe, result.images)
    return [_to_data_url(img) for img in images]
