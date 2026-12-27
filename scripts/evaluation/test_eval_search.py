"""P1.06 — kiểm tra cách tính điểm và lưu từng lần đo, không cần ai-service."""

import csv
import hashlib
import io
import json
import math

import eval_search
import pytest
from eval_search import evaluate, main, metrics


def test_service_token_is_only_sent_to_the_configured_url(monkeypatch):
    def receive(req, timeout):
        assert req.get_header("X-ai-token") == "token-test"
        redirect = eval_search.urllib.request.HTTPRedirectHandler()
        redirected = redirect.redirect_request(req, None, 302, "", {}, "https://other.invalid/")
        assert not redirected.has_header("X-ai-token")
        return io.BytesIO(b"{}")

    monkeypatch.setattr(eval_search.urllib.request, "urlopen", receive)
    assert eval_search.post("https://service.invalid/search", "token-test", {}) == {}


def test_metrics_respect_cutoffs_and_first_relevant_rank():
    ranked = [f"video:{i}" for i in range(1, 12)]
    scores = metrics(ranked, {"video:2", "video:6", "video:11"})
    assert scores["recall@5"] == pytest.approx(1 / 3)
    assert scores["recall@10"] == pytest.approx(2 / 3)
    assert scores["mrr@10"] == 0.5
    expected = (1 / math.log2(3) + 1 / math.log2(7)) / (1 + 1 / math.log2(3) + 0.5)
    assert scores["ndcg@10"] == pytest.approx(expected)
    assert not any(metrics([], {"video:1"}).values())


def test_more_than_ten_relevant_ids():
    ids = [f"event:{i}" for i in range(1, 14)]
    scores = metrics(ids, set(ids))
    assert scores["recall@5"] == pytest.approx(5 / 13)
    assert scores["recall@10"] == pytest.approx(10 / 13)
    assert scores["ndcg@10"] == 1


def test_reject_empty_labels_and_duplicate_results():
    with pytest.raises(ValueError, match="thiếu đáp án"):
        metrics([], set())
    with pytest.raises(ValueError, match="lặp ID"):
        metrics(["event:1", "event:1"], {"event:1"})


@pytest.fixture
def calls(tmp_path, monkeypatch):
    monkeypatch.setattr(eval_search, "HERE", tmp_path)
    monkeypatch.setenv("AI_SERVICE_URL", "http://ai-service.invalid/")
    monkeypatch.setenv("AI_SERVICE_TOKEN", "")
    status = {"ok": True, "indexed": 3, "embed_model": "model-a", "rerank_model": "model-r"}
    monkeypatch.setattr(eval_search.urllib.request, "urlopen", lambda *a, **kw: io.BytesIO(json.dumps(status).encode()))
    data = [
        {"query": "Hội thảo", "types": ["event"], "relevant": ["event:1"]},
        {"query": "Diễn giả", "types": ["speaker"], "relevant": ["speaker:1", "speaker:2"]},
    ]
    (tmp_path / "datasets").mkdir()
    (tmp_path / "datasets" / "search.json").write_text(json.dumps(data), encoding="utf-8")
    sent = []

    def fake_post(url, token, body):
        assert url == "http://ai-service.invalid/search"
        assert body["top_k"] == 10
        sent.append(body["mode"])
        return {"mode": body["mode"], "results": [{"id": body["types"][0] + ":1"}]}

    monkeypatch.setattr(eval_search, "post", fake_post)
    return sent


def read_rows(path):
    with path.open(encoding="utf-8", newline="") as file:
        return list(csv.DictReader(file))


def test_bm25_only_keeps_default_results_and_averages_per_query(tmp_path, calls):
    main([])
    original = tmp_path / "results" / "search.csv"
    previous = original.read_bytes()
    assert len(read_rows(original)) == 4
    calls.clear()
    main(["--bm25-only"])
    assert calls == ["bm25", "bm25"]
    assert original.read_bytes() == previous
    (row,) = read_rows(original.parent / "search_runs" / "bm25.csv")
    assert row["queries"] == "2"
    assert row["recall@5"] == "0.75"


def test_named_runs_keep_all_modes_and_never_overwrite(tmp_path, calls):
    for label in ("embed-a", "embed-b"):
        main(["--label", label])
        folder = tmp_path / "results" / "search_runs"
        rows = read_rows(folder / f"{label}.csv")
        assert [r["mode"] for r in rows] == ["bm25", "dense", "hybrid", "hybrid_rerank"]
        report = json.loads((folder / "details" / f"{label}.json").read_text(encoding="utf-8"))
        dataset = (tmp_path / "datasets" / "search.json").read_bytes()
        assert report["dataset_sha256"] == hashlib.sha256(dataset).hexdigest()
        assert report["service"]["indexed"] == 3
        assert len(report["queries"]) == 8
        assert report["queries"][1]["ids"] == ["speaker:1"]
        assert report["queries"][1]["recall@5"] == 0.5
    calls.clear()
    for invalid in ("embed-a", "../other", "", "a/b"):
        with pytest.raises(SystemExit) as exc:
            main(["--label", invalid])
        assert exc.value.code == 2
    assert calls == []


def test_wrong_mode_does_not_publish_partial_run(tmp_path, calls, monkeypatch):
    monkeypatch.setattr(eval_search, "post", lambda *args: {"mode": "bm25", "results": []})
    with pytest.raises(ValueError, match="dense"):
        main(["--label", "partial"])
    assert not (tmp_path / "results" / "search_runs" / "partial.csv").exists()
    with pytest.raises(ValueError, match="trống"):
        evaluate([], "bm25", "", "")


@pytest.mark.parametrize("change", [{"indexed": 0}, {"embed_model": "hash (giả lập)"}, {"rerank_model": None}])
def test_full_run_rejects_empty_index_or_simulated_model(tmp_path, calls, monkeypatch, change):
    status = {"ok": True, "indexed": 3, "embed_model": "a", "rerank_model": "r", **change}
    monkeypatch.setattr(eval_search.urllib.request, "urlopen", lambda *a, **kw: io.BytesIO(json.dumps(status).encode()))
    with pytest.raises(ValueError):
        main(["--label", "invalid"])
    assert not calls and not (tmp_path / "results").exists()


def test_changing_model_discards_run(tmp_path, calls, monkeypatch):
    versions = iter([{"embed_model": "a"}, {"embed_model": "b"}])
    monkeypatch.setattr(eval_search, "service_info", lambda url: next(versions))
    with pytest.raises(ValueError, match="thay đổi"):
        main(["--label", "mixed"])
    assert len(calls) == 8 and not (tmp_path / "results").exists()


def test_latency_reports_p95_and_counts_only_strictly_late_responses(calls, monkeypatch):
    times = iter([t for ms in [1600, 1500] + [500] * 18 for t in (0, ms / 1000)])
    monkeypatch.setattr(eval_search.time, "perf_counter", lambda: next(times))
    item = {"query": "Đêm nhạc", "types": ["event"], "relevant": ["event:1"]}
    row = evaluate([item] * 20, "bm25", "http://ai-service.invalid", "")
    assert row["p95_ms"] == 1500
    assert row["over_1500ms"] == 1
    assert row["ms_per_query"] == 605
