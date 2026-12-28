"""P1.06 — kiểm tra bảng AI01 với CSV giả, không đọc kết quả thật."""

import hashlib
import json
from pathlib import Path

import summarize
from eval_search import metrics

HEADER = "mode,recall@5,recall@10,mrr@10,ndcg@10,ms_per_query"


def test_search_report_combines_default_and_named_runs(monkeypatch, tmp_path):
    monkeypatch.setattr(summarize, "RESULTS", tmp_path)
    (tmp_path / "search.csv").write_text(f"{HEADER}\nbm25,0.4,0.7,0.6,0.5,8\n", encoding="utf-8-sig")
    runs = tmp_path / "search_runs"
    runs.mkdir()
    for label in ["model-b", "model-a"]:
        (runs / f"{label}.csv").write_text(
            f"{HEADER},queries\ndense,0.7,0.9,0.8,0.6,15,12\nhybrid,0.8,1,0.9,0.7,20,12\n", encoding="utf-8"
        )
    summarize.main()
    section = (tmp_path / "summary.md").read_text(encoding="utf-8").split("## AI02")[0]
    assert "100 truy vấn" not in section
    assert "| Mặc định | – | bm25 | 0.4 | 0.7 | 0.6 | 0.5 | 8 | – | – |" in section
    assert section.index("Mặc định") < section.index("model-a") < section.index("model-b")
    for label in ["model-a", "model-b"]:
        assert f"| {label} | 12 | dense | 0.7 | 0.9 | 0.8 | 0.6 | 15 |" in section
        assert f"| {label} | 12 | hybrid | 0.8 | 1 | 0.9 | 0.7 | 20 |" in section


def test_search_report_preserves_latency_and_zero_late_queries(monkeypatch, tmp_path):
    monkeypatch.setattr(summarize, "RESULTS", tmp_path)
    (tmp_path / "search.csv").write_text(
        f"{HEADER},queries,p95_ms,over_1500ms\n"
        "hybrid,0.7,0.9,0.8,0.6,15,100,25.2,0\n"
        "hybrid_rerank,0.8,0.95,0.9,0.7,1150,100,1690.3,12\n",
        encoding="utf-8",
    )
    summarize.main()
    section = (tmp_path / "summary.md").read_text(encoding="utf-8").split("## AI02")[0]
    assert "| p95 (ms) | Số câu trên 1.500 ms |" in section
    assert "| 15 | 25.2 | 0 |" in section
    assert "| 1150 | 1690.3 | 12 |" in section


def test_search_report_ignores_unrelated_csv(monkeypatch, tmp_path):
    monkeypatch.setattr(summarize, "RESULTS", tmp_path)
    nested = tmp_path / "search_runs" / "archive"
    nested.mkdir(parents=True)
    for folder in [tmp_path, nested]:
        (folder / "other.csv").write_text("column\nvalue\n", encoding="utf-8")
    assert summarize.search_rows() == []


def test_search_changes_match_by_number_and_require_same_dataset_and_totals(tmp_path, monkeypatch):
    monkeypatch.setattr(summarize, "RESULTS", tmp_path)
    data = (Path(__file__).with_name("datasets") / "search.json").read_bytes()
    items = json.loads(data.decode("utf-8-sig"))
    folder = tmp_path / "search_runs" / "details"
    folder.mkdir(parents=True)
    queries = []
    totals = ["mode,queries,ndcg@10"]
    for mode, missing in [("hybrid", 2), ("hybrid_rerank", 1)]:
        total = 0
        for number, item in enumerate(items, 1):
            ids = [] if number == missing else item["relevant"][:10]
            queries.append({"mode": mode, "number": number, "ids": ids})
            total += metrics(ids, set(item["relevant"]))["ndcg@10"]
        totals.append(f"{mode},{len(items)},{round(total / len(items), 4)}")
    csv_file = folder.parent / "demo.csv"
    csv_file.write_text("\n".join(totals), encoding="utf-8")
    path = folder / "demo.json"
    detail = {"dataset_sha256": hashlib.sha256(data).hexdigest(), "queries": queries[::-1]}
    path.write_text(json.dumps(detail), encoding="utf-8")
    assert f"| demo | 1 | 1 | {len(items) - 2} | 1 |" in summarize.search_changes()
    for broken in [{"dataset_sha256": "khác"}, {"queries": queries[:-1]}, {"queries": [*queries, queries[0]]}]:
        path.write_text(json.dumps({**detail, **broken}), encoding="utf-8")
        assert not summarize.search_changes()
    path.write_text(json.dumps(detail), encoding="utf-8")
    csv_file.write_text("\n".join(totals[:-1]), encoding="utf-8")
    assert not summarize.search_changes()
