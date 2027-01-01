"""P1.06 — kiểm tra chỉ mục khi chạy luân phiên nhiều mô hình trên cùng máy."""

import numpy as np
import pytest

from app import config, models
from app.search import HybridIndex

DOCS = [{"id": "event:1", "type": "event", "title": "Ngày hội tuyển dụng"}]


@pytest.fixture
def index(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "INDEX_DIR", tmp_path)
    monkeypatch.setattr(config, "EMBED_BACKEND", "hash")
    result = HybridIndex()
    result.build(DOCS)
    return result


def test_reuse_and_empty_index(index):
    restored = HybridIndex()
    restored.load()
    assert restored.docs == DOCS
    np.testing.assert_array_equal(restored.vectors, index.vectors)
    assert restored.search("tuyển dụng", None, 10, "dense")[0]["id"] == "event:1"
    index.build([])
    restored.load()
    assert restored.docs == [] and restored.vectors is None and restored.bm25 is None


@pytest.mark.parametrize("key", ["EMBED_MODEL", "EMBED_BACKEND", "EMBED_PASSAGE_PROMPT"])
def test_never_reuse_incompatible_embeddings(index, monkeypatch, key):
    monkeypatch.setattr(config, key, "changed")
    restored = HybridIndex()
    restored.load()
    assert not restored.docs and restored.vectors is None


def test_bad_snapshot_does_not_prevent_startup(index):
    (config.INDEX_DIR / "search.npz").write_bytes(b"broken")
    restored = HybridIndex()
    restored.load()
    assert restored.search("ABC", None, 10, "hybrid") == []
    assert restored.build(DOCS) == 1


@pytest.mark.parametrize("bad", [np.zeros((2, 256)), np.full((1, 256), np.nan), np.array([["text"]])])
def test_unusable_vectors_are_not_loaded(index, bad):
    path = config.INDEX_DIR / "search.npz"
    with np.load(path, allow_pickle=False) as data:
        meta = data["meta"]
    np.savez(path, meta=meta, vectors=bad)
    restored = HybridIndex()
    restored.load()
    assert not restored.docs and restored.vectors is None


def test_failed_write_keeps_previous_documents_in_memory_and_on_disk(index, monkeypatch):
    def fail(*args, **kwargs):
        raise OSError("full")

    monkeypatch.setattr(np, "savez", fail)
    with pytest.raises(OSError):
        index.build([])
    restored = HybridIndex()
    restored.load()
    assert index.docs == restored.docs == DOCS
    assert [f.name for f in config.INDEX_DIR.iterdir()] == ["search.npz"]


def test_query_and_passage_prefixes_are_independent(monkeypatch):
    inputs = []

    class Encoder:
        def encode(self, texts, **kwargs):
            inputs.extend(texts)
            return [[1.0] for _ in texts]

    monkeypatch.setattr(config, "EMBED_BACKEND", "sentence_transformers")
    monkeypatch.setattr(config, "EMBED_QUERY_PROMPT", "query: ")
    monkeypatch.setattr(config, "EMBED_PASSAGE_PROMPT", "passage: ")
    monkeypatch.setattr(models, "_sentence_transformer", Encoder)
    models.embed(["hội việc làm"], kind="query")
    models.embed(["Ngày hội tuyển dụng"])
    assert inputs == ["query: hội việc làm", "passage: Ngày hội tuyển dụng"]


def test_reranking_does_not_apply_sigmoid_twice(monkeypatch):
    class Encoder:
        def predict(self, pairs, **kwargs):
            assert pairs == [("học máy", "âm nhạc"), ("học máy", "khoa học dữ liệu")]
            assert kwargs["batch_size"] == 1
            return [0.02, 0.95]

    monkeypatch.setattr(config, "EMBED_BACKEND", "sentence_transformers")
    monkeypatch.setattr(config, "RERANK_ENABLED", True)
    monkeypatch.setattr(config, "RERANK_BATCH_SIZE", 1)
    monkeypatch.setattr(models, "_cross_encoder", Encoder)
    assert models.rerank("học máy", ["âm nhạc", "khoa học dữ liệu"]) == [0.02, 0.95]


def test_normalize_low_precision_vectors_before_sending_to_node(monkeypatch):
    class Encoder:
        def encode(self, texts, **kwargs):
            return np.array([[0.6015625, 0.8046875], [4, 3]], dtype=np.float16)

    monkeypatch.setattr(config, "EMBED_BACKEND", "sentence_transformers")
    monkeypatch.setattr(models, "_sentence_transformer", Encoder)
    vectors = models.embed(["học máy", "hội thảo"]).round(6)
    assert vectors.dtype == np.float32
    np.testing.assert_allclose(np.linalg.norm(vectors, axis=1), 1, atol=1e-6)


@pytest.mark.parametrize("bad", [[[0, 0]], [[float("nan")]], [[1], [2]], [1]])
def test_refuse_invalid_vectors(monkeypatch, bad):
    class Encoder:
        def encode(self, texts, **kwargs):
            return bad

    monkeypatch.setattr(config, "EMBED_BACKEND", "sentence_transformers")
    monkeypatch.setattr(models, "_sentence_transformer", Encoder)
    with pytest.raises(ValueError):
        models.embed(["ngày hội"])
