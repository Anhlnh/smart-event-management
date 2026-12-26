"""P1.12 — biểu đồ từ kết quả giả trong thư mục tạm."""

import json
import os
from xml.etree import ElementTree as ET

import pytest
import summarize
from charts import chart, value_of


def test_chart_escapes_text_and_keeps_zero(tmp_path):
    rows = [("A & <B>", "Chưa có điểm thứ hai", [0, "–"])]
    link = chart(tmp_path, "ai02", "A & B", ["Đúng hàm", "Đúng tham số"], rows, "Ghi chú")
    assert "charts/ai02.svg" in link
    svg = ET.parse(tmp_path / "charts/ai02.svg")
    text = " ".join(svg.getroot().itertext())
    assert "A & <B>" in text and "0,00%" in text and "–" in text
    assert svg.getroot().get("role") == "img"
    assert value_of("80.0%", 1) == 0.8
    for invalid in ["NaN", "-1", "101%"]:
        with pytest.raises(ValueError):
            value_of(invalid, 1)


def test_report_charts_agent_rag_and_clip_only_with_current_data(tmp_path, monkeypatch):
    monkeypatch.setattr(summarize, "RESULTS", tmp_path)
    summarize.main()
    assert not (tmp_path / "charts").exists()
    agent = {"errors": 1, "tool_accuracy": "85.0%", "tool_and_args_accuracy": "70.0%", "avg_ms": 5, "per_tool": {}}
    rag = {
        "retrieval_hit": "81.0%",
        "answer_accuracy": "80.0%",
        "citation_accuracy": "84.0%",
        "refuse_accuracy": "–",
    }
    poster = {
        "images": 80,
        "prompts": 20,
        "errors": {},
        "clip_score_mean": 0.29,
        "clip_score_best_per_prompt": 0.4,
        "clip_target_met": True,
    }
    for name, data in [
        ("agent", agent),
        ("rag", {"modes": {"rerank": rag}}),
        ("poster", {"labels": {"base": poster}}),
    ]:
        (tmp_path / f"{name}_summary.json").write_text(json.dumps(data), encoding="utf-8")
    summarize.main()
    report = tmp_path / "summary.md"
    for key in ["ai02", "ai03", "ai04"]:
        assert f"charts/{key}.svg" in report.read_text(encoding="utf-8")
        ET.parse(tmp_path / f"charts/{key}.svg")
    assert "0,2900" in (tmp_path / "charts/ai04.svg").read_text(encoding="utf-8")
    (tmp_path / "poster_base.csv").write_text("id,error\np01,pending\n", encoding="utf-8")
    os.utime(tmp_path / "poster_summary.json", (1, 1))
    summarize.main()
    assert "charts/ai04.svg" not in report.read_text(encoding="utf-8")
    assert "clip_score.py" in report.read_text(encoding="utf-8")


def test_sentiment_mistake_uses_true_class_size_and_checks_consistency(tmp_path, monkeypatch):
    monkeypatch.setattr(summarize, "RESULTS", tmp_path)
    row = {"system": "tfidf_lr", "test": "sems_events", "n": "7", "accuracy": "0.7143"}
    data = {
        "labels": ["negative", "neutral", "positive"],
        "matrices": {
            "tfidf_lr/sems_events": [
                [2, 0, 0],
                [2, 1, 0],
                [0, 0, 2],
            ]
        },
    }
    (tmp_path / "sentiment_confusion.json").write_text(json.dumps(data), encoding="utf-8")
    (tmp_path / "sentiment_classes.csv").write_text(
        "system,test,label,support,predicted,correct,f1\n"
        "tfidf_lr,sems_events,neutral,3,1,1,0.5\n"
        "tfidf_lr,sems_events,negative,2,4,2,0.6667\n"
        "tfidf_lr,sems_events,positive,2,2,2,1\n",
        encoding="utf-8",
    )
    report = summarize.sentiment_details([row])
    assert "Trung tính | Tiêu cực | 2/3" in report
    assert "charts/ai05-classes.svg" in report
    assert not summarize.sentiment_details([{**row, "n": "6"}])
