"""Báo cáo AI02/AI03 chỉ dựa trên dữ liệu mẫu tạm, không dùng dịch vụ hay tệp kết quả thật."""

import csv
import json
import os
from pathlib import Path

import pytest
import summarize
from question_results import issue, paired_counts


def dataset(name):
    source = Path(__file__).with_name("datasets") / f"{name}.json"
    return json.loads(source.read_text(encoding="utf-8"))


def write_run(root, name, rows, summary):
    with (root / f"{name}.csv").open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=rows[0])
        writer.writeheader()
        writer.writerows(rows)
    (root / f"{name}_summary.json").write_text(json.dumps(summary), encoding="utf-8")


def report(root):
    summarize.main()
    return (root / "summary.md").read_text(encoding="utf-8")


def test_agent_partial_run_and_private_messages(tmp_path, monkeypatch):
    monkeypatch.setattr(summarize, "RESULTS", tmp_path)
    rows = [
        {
            **{key: it[key] for key in ("id", "message", "user")},
            "expected_tool": "search_events",
            "tool_ok": int(i == 0),
            "args_ok": 0,
            "reply": "Chi tiết riêng",
            "error": "Lỗi riêng" if i == 2 else "",
        }
        for i, it in enumerate(dataset("agent")[:3])
    ]
    summary = {
        "items": 3,
        "errors": 1,
        "tool_accuracy": "33.3%",
        "tool_and_args_accuracy": "0.0%",
        "tool_accuracy_answered": "50.0%",
        "tool_and_args_accuracy_answered": "0.0%",
        "per_tool": {"search_events": {"n": 3, "ok": 1}},
        "avg_ms": 8,
    }
    write_run(tmp_path, "agent", rows, summary)
    result = report(tmp_path)
    assert "Chưa đủ 40 câu" in result and "1/3" in result
    assert "Đúng công cụ nhưng sai tham số | 1 | a01" in result
    assert "Chọn sai công cụ đầu tiên | 1 | a02" in result and "Lỗi khi chạy | 1 | a03" in result
    assert "Chi tiết riêng" not in result and "Lỗi riêng" not in result
    assert all(row["message"] not in result for row in rows)
    os.utime(tmp_path / "agent_summary.json", (1, 1))
    assert "charts/ai02.svg" not in report(tmp_path)
    write_run(tmp_path, "agent", rows, {**summary, "tool_accuracy": "100.0%"})
    assert "Chưa thể tổng hợp" in report(tmp_path)


def sample_rag():
    rows = []
    for mode in ("rerank", "cosine"):
        for it in dataset("rag"):
            pos = it["found"]
            rows.append(
                {
                    "id": it["id"],
                    "mode": mode,
                    "question": it["question"],
                    "expected_found": str(int(pos)),
                    "got_found": str(int(pos)),
                    "retrieval_hit": "1" if pos else "",
                    "keys_ok": "1" if pos else "",
                    "source_ok": "1" if pos else "",
                    "answer_ok": "1" if pos else "",
                    "refuse_ok": "" if pos else "1",
                    "error": "",
                    "run_signature": "A",
                }
            )
    scores = {
        "answerable": 35,
        "unanswerable": 6,
        "errors": 0,
        "retrieval_hit": "100.0%",
        "answer_accuracy": "100.0%",
        "citation_accuracy": "100.0%",
        "refuse_accuracy": "100.0%",
    }
    summary = {"modes": {"cosine": scores.copy(), "rerank": scores.copy()}, "min_score": 0.2, "run_signature": "A"}
    return rows, summary


def test_rag_pairs_and_error_denominator(tmp_path, monkeypatch):
    monkeypatch.setattr(summarize, "RESULTS", tmp_path)
    rows, summary = sample_rag()
    rows[0].update(keys_ok="0", answer_ok="0")
    rows[-1].update(got_found="", refuse_ok="0", error="Lỗi riêng")
    summary["modes"]["rerank"]["answer_accuracy"] = "97.1%"
    summary["modes"]["cosine"].update(errors=1, refuse_accuracy="83.3%")
    write_run(tmp_path, "rag", rows[::-1], summary)
    result = report(tmp_path)
    assert "34/35 | 6/6 | Đạt" in result and "35/35 | 5/6 | Đạt" in result
    assert "Có đáp án | 35 | 34 | 0 | 1 | 0" in result and "Ngoài tài liệu | 6 | 5 | 1 | 0 | 0" in result
    assert "Không khớp đủ từ khóa đáp án | 1 | r01" in result and "Lỗi khi chạy | 1 | r41" in result
    assert "Lỗi riêng" not in result and "charts/ai03.svg" in result
    assert not paired_counts(rows[:-1])


@pytest.mark.parametrize(
    "field,value",
    [
        ("run_signature", "B"),
        ("id", "r02"),
        ("id", "<a>"),
        ("question", "khác"),
        ("expected_found", "0"),
        ("got_found", ""),
        ("error", "thử lại"),
        ("answer_ok", "0"),
    ],
)
def test_incompatible_rag_data_is_not_published(field, value, tmp_path, monkeypatch):
    monkeypatch.setattr(summarize, "RESULTS", tmp_path)
    rows, summary = sample_rag()
    rows[0][field] = value
    write_run(tmp_path, "rag", rows, summary)
    result = report(tmp_path)
    assert "Chưa thể tổng hợp" in result and "charts/ai03.svg" not in result


def test_separate_retrieval_answer_and_refusal():
    rows, _ = sample_rag()
    row = dict(rows[0], answer_ok="0", source_ok="0")
    assert "Không trích" in issue(row)
    assert "Từ chối" in issue(dict(row, got_found="0"))
    assert "Không lấy" in issue(dict(row, got_found="0", retrieval_hit="0"))
    assert "ngoài tài liệu" in issue(dict(rows[-1], refuse_ok="0", got_found="1"))
