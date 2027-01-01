"""Test nhanh không tải mô hình: EMBED_BACKEND=hash, SENTIMENT_BACKEND=keyword, IMAGE_BACKEND=off.

Chạy: cd ai-service && pip install -r requirements-dev.txt && pytest
"""

import os

os.environ.update(
    {
        "EMBED_BACKEND": "hash",
        "SENTIMENT_BACKEND": "keyword",
        "IMAGE_BACKEND": "off",
        "AI_SERVICE_TOKEN": "test-token",
    }
)

import tempfile  # noqa: E402

os.environ["INDEX_DIR"] = tempfile.mkdtemp()

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402

H = {"X-AI-Token": "test-token"}
DOCS = [
    {"id": "event:1", "type": "event", "title": "Workshop AI cho người mới", "text": "Học máy, miễn phí, cuối tuần"},
    {"id": "event:2", "type": "event", "title": "Hội thảo khởi nghiệp", "text": "Gọi vốn, mô hình kinh doanh"},
    {"id": "video:3", "type": "video", "title": "RAG và tìm kiếm ngữ nghĩa", "text": "Embedding, rerank, LLM"},
]


def test_token_required():
    with TestClient(app) as c:
        assert c.post("/embed", json={"texts": ["a"]}).status_code == 401
        probe = {"query": "SEMS", "passages": []}
        assert c.post("/rerank", json=probe).status_code == 401
        assert c.post("/rerank", json=probe, headers={"X-AI-Token": "other"}).status_code == 401
        assert c.post("/rerank", json=probe, headers=H).json()["scores"] == []


def test_search_modes_rank_relevant_first():
    with TestClient(app) as c:
        assert c.post("/search/index", json={"documents": DOCS}, headers=H).json() == {"indexed": 3}
        for mode in ["bm25", "dense", "hybrid", "hybrid_rerank"]:
            r = c.post("/search", json={"query": "workshop AI miễn phí", "mode": mode}, headers=H).json()
            assert r["results"][0]["id"] == "event:1", mode


def test_search_type_filter():
    with TestClient(app) as c:
        c.post("/search/index", json={"documents": DOCS}, headers=H)
        r = c.post("/search", json={"query": "rerank embedding", "types": ["video"]}, headers=H).json()
        assert [x["type"] for x in r["results"]] == ["video"]


def test_embed_rerank_sentiment_poster():
    with TestClient(app) as c:
        v = c.post("/embed", json={"texts": ["xin chào", "sự kiện"], "kind": "query"}, headers=H).json()
        assert len(v["vectors"]) == 2
        s = c.post("/rerank", json={"query": "AI", "passages": ["AI hay", "nấu ăn"]}, headers=H).json()
        assert len(s["scores"]) == 2
        p = c.post("/sentiment", json={"texts": ["Sự kiện rất hay và bổ ích", "Tổ chức tệ, trễ giờ"]}, headers=H).json()
        assert [x["label"] for x in p["results"]] == ["positive", "negative"]
        g = c.post("/generate/poster", json={"prompt": "tech conference poster"}, headers=H)
        assert g.status_code == 503
