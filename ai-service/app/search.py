"""AI01 — Tìm kiếm ngữ nghĩa: truy hồi hai tầng.

Tầng 1: BM25 (từ khoá) và bi-encoder (ngữ nghĩa), mỗi nhánh lấy SEARCH_CANDIDATES ứng viên,
        gộp bằng Reciprocal Rank Fusion: score(d) = Σ 1 / (RRF_K + rank_i(d)).
Tầng 2: cross-encoder chấm lại RERANK_TOP ứng viên đầu, xếp theo điểm rerank.

mode = bm25 | dense | hybrid | hybrid_rerank để so sánh trong báo cáo (ablation).
"""

from __future__ import annotations

import json
import logging
import tempfile
import threading
from pathlib import Path
from zipfile import BadZipFile

import numpy as np
from rank_bm25 import BM25Okapi

from . import config, models

logger = logging.getLogger(__name__)


def _embedding_config() -> dict:
    return {
        "version": 1,
        "backend": config.EMBED_BACKEND,
        "model": config.EMBED_MODEL,
        "passage_prompt": config.EMBED_PASSAGE_PROMPT,
    }


class HybridIndex:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.docs: list[dict] = []
        self.bm25: BM25Okapi | None = None
        self.vectors: np.ndarray | None = None

    # ------------------------------------------------------------------ build
    @staticmethod
    def _doc_text(doc: dict) -> str:
        return f"{doc.get('title', '')}\n{doc.get('text', '')}".strip()

    def build(self, docs: list[dict]) -> int:
        texts = [self._doc_text(d) for d in docs]
        bm25 = BM25Okapi([models.tokenize(t) or ["_"] for t in texts]) if docs else None
        vectors = models.embed(texts, kind="passage") if docs else None
        with self._lock:
            self._save(docs, vectors)
            self.docs, self.bm25, self.vectors = docs, bm25, vectors
        return len(docs)

    @staticmethod
    def _save(docs: list[dict], vectors: np.ndarray | None) -> None:
        # Một tệp cho cả tài liệu và vector. Lần ghi bị ngắt không được làm lệch hai thứ tự.
        config.INDEX_DIR.mkdir(parents=True, exist_ok=True)
        meta = json.dumps({"embedding": _embedding_config(), "docs": docs}, ensure_ascii=False)
        with tempfile.NamedTemporaryFile(dir=config.INDEX_DIR, delete=False) as tmp:
            path = Path(tmp.name)
        try:
            with path.open("wb") as stream:
                np.savez(stream, meta=meta, vectors=vectors if vectors is not None else np.empty((0, 0)))
            path.replace(config.INDEX_DIR / "search.npz")
        finally:
            path.unlink(missing_ok=True)

    def load(self) -> None:
        # Kho docs.json + vectors.npy cũ không có tên mô hình, đợi Node lập lại chỉ mục.
        snapshot = config.INDEX_DIR / "search.npz"
        if not snapshot.exists():
            return
        try:
            with np.load(snapshot, allow_pickle=False) as data:
                meta = json.loads(data["meta"].item())
                if meta["embedding"] != _embedding_config():
                    logger.warning("Cấu hình embedding đã đổi, cần lập lại chỉ mục AI01")
                    return
                docs, vectors = meta["docs"], data["vectors"]
                if not isinstance(docs, list) or not all(d.get("id") and d.get("type") for d in docs):
                    raise ValueError("Danh sách tài liệu không hợp lệ")
                if vectors.ndim != 2 or len(vectors) != len(docs) or (docs and not vectors.shape[1]):
                    raise ValueError("Kích thước ma trận vector không khớp")
                if not np.issubdtype(vectors.dtype, np.floating) or not np.isfinite(vectors).all():
                    raise ValueError("Vector trong chỉ mục không hợp lệ")
                texts = [self._doc_text(d) for d in docs]
        except (OSError, ValueError, TypeError, AttributeError, KeyError, BadZipFile, EOFError):
            logger.warning("Không đọc được chỉ mục AI01, đợi Node nạp lại")
            return
        with self._lock:
            self.docs = docs
            self.bm25 = BM25Okapi([models.tokenize(t) or ["_"] for t in texts]) if docs else None
            self.vectors = vectors if docs else None

    # ----------------------------------------------------------------- search
    def _candidates(self, mask: np.ndarray, scores: np.ndarray, k: int) -> list[int]:
        scores = np.where(mask, scores, -np.inf)
        order = np.argsort(-scores)[:k]
        return [int(i) for i in order if np.isfinite(scores[i])]

    def search(self, query: str, types: list[str] | None, top_k: int, mode: str) -> list[dict]:
        with self._lock:
            docs, bm25, vectors = self.docs, self.bm25, self.vectors
        if not docs:
            return []
        mask = np.array([types is None or d.get("type") in types for d in docs])
        k = config.SEARCH_CANDIDATES

        bm25_rank: list[int] = []
        dense_rank: list[int] = []
        if mode in {"bm25", "hybrid", "hybrid_rerank"}:
            bm25_rank = self._candidates(mask, np.asarray(bm25.get_scores(models.tokenize(query))), k)
        if mode in {"dense", "hybrid", "hybrid_rerank"}:
            q = models.embed([query], kind="query")[0]
            dense_rank = self._candidates(mask, vectors @ q, k)

        if mode == "bm25":
            fused = [(i, 1 / (config.RRF_K + r + 1)) for r, i in enumerate(bm25_rank)]
        elif mode == "dense":
            fused = [(i, 1 / (config.RRF_K + r + 1)) for r, i in enumerate(dense_rank)]
        else:
            rrf: dict[int, float] = {}
            for ranking in (bm25_rank, dense_rank):
                for r, i in enumerate(ranking):
                    rrf[i] = rrf.get(i, 0.0) + 1 / (config.RRF_K + r + 1)
            fused = sorted(rrf.items(), key=lambda x: -x[1])

        if mode == "hybrid_rerank" and fused:
            head = fused[: config.RERANK_TOP]
            scores = models.rerank(query, [self._doc_text(docs[i]) for i, _ in head])
            fused = sorted(zip([i for i, _ in head], scores, strict=True), key=lambda x: -x[1])

        return [
            {"id": docs[i]["id"], "type": docs[i].get("type"), "score": round(float(s), 4)} for i, s in fused[:top_k]
        ]


INDEX = HybridIndex()
