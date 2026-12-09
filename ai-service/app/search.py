"""AI01 — Tìm kiếm ngữ nghĩa: truy hồi hai tầng.

Tầng 1: BM25 (từ khoá) và bi-encoder (ngữ nghĩa), mỗi nhánh lấy SEARCH_CANDIDATES ứng viên,
        gộp bằng Reciprocal Rank Fusion: score(d) = Σ 1 / (RRF_K + rank_i(d)).
Tầng 2: cross-encoder chấm lại RERANK_TOP ứng viên đầu, xếp theo điểm rerank.

mode = bm25 | dense | hybrid | hybrid_rerank để so sánh trong báo cáo (ablation).
"""

from __future__ import annotations

import json
import threading

import numpy as np
from rank_bm25 import BM25Okapi

from . import config, models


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
            self.docs, self.bm25, self.vectors = docs, bm25, vectors
        self.save()
        return len(docs)

    def save(self) -> None:
        config.INDEX_DIR.mkdir(parents=True, exist_ok=True)
        (config.INDEX_DIR / "docs.json").write_text(json.dumps(self.docs, ensure_ascii=False), encoding="utf-8")
        if self.vectors is not None:
            np.save(config.INDEX_DIR / "vectors.npy", self.vectors)

    def load(self) -> None:
        docs_file, vec_file = config.INDEX_DIR / "docs.json", config.INDEX_DIR / "vectors.npy"
        if not docs_file.exists():
            return
        docs = json.loads(docs_file.read_text(encoding="utf-8"))
        vectors = np.load(vec_file) if vec_file.exists() else None
        texts = [self._doc_text(d) for d in docs]
        with self._lock:
            self.docs = docs
            self.bm25 = BM25Okapi([models.tokenize(t) or ["_"] for t in texts]) if docs else None
            self.vectors = vectors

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
