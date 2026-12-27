"""P1.11 — đối chiếu ma trận nhầm lẫn và báo cáo từng lớp bằng dữ liệu nhỏ."""

import json

import eval_sentiment as sentiment
import pytest


def test_load_keeps_text_and_order(tmp_path):
    path = tmp_path / "test.csv"
    path.write_text('text,label\nNA,neutral\n"Hay, bổ ích",positive\n', encoding="utf-8-sig")
    assert sentiment.load(path) == (["NA", "Hay, bổ ích"], ["neutral", "positive"])


@pytest.mark.parametrize("bad", ["  ,positive", "Hay,POS", "Hay", "Hay,positive,extra"])
def test_bad_row_is_not_silently_excluded(tmp_path, bad):
    path = tmp_path / "test.csv"
    path.write_text(f"text,label\nTốt,positive\n{bad}\n", encoding="utf-8")
    with pytest.raises(ValueError, match="dòng 3"):
        sentiment.load(path)


def test_per_class_counts_match_confusion_and_zero_predictions():
    gold = ["negative", "negative", "neutral", "positive"]
    pred = ["negative", "positive", "negative", "positive"]
    row, classes, matrix = sentiment.evaluate("demo", "sample", gold, pred)
    assert matrix == [[1, 0, 1], [1, 0, 0], [0, 0, 1]]
    assert row["accuracy"] == 0.5
    assert row["macro_f1"] == 0.3889
    assert [c["support"] for c in classes] == [2, 1, 1]
    assert [c["predicted"] for c in classes] == [2, 0, 2]
    assert [c["correct"] for c in classes] == [1, 0, 1]
    assert [c["f1"] for c in classes] == [0.5, 0.0, 0.6667]
    assert classes[1]["precision"] == 0.0
    assert classes[2]["recall"] == 1.0


@pytest.mark.parametrize("pred", [[], ["unknown"], ["negative", "neutral"]])
def test_invalid_model_output_rejected(pred):
    with pytest.raises(ValueError, match="demo/sample"):
        sentiment.evaluate("demo", "sample", ["positive"], pred)


@pytest.mark.parametrize("names", [["path/tfidf_lr"], ["a/checkpoint", "b/checkpoint"]])
def test_duplicate_names_do_not_overwrite_models(names):
    with pytest.raises(SystemExit) as exc:
        sentiment.main([arg for name in names for arg in ("--model", name)])
    assert exc.value.code == 2


def test_results_only_written_after_all_predictions_are_valid(tmp_path, monkeypatch):
    monkeypatch.setattr(sentiment, "RESULTS", tmp_path)
    monkeypatch.setattr(sentiment, "load", lambda path: (["Tốt"], ["positive"]))
    monkeypatch.setattr(sentiment, "baseline", lambda train: lambda texts: ["positive"])
    monkeypatch.setattr(sentiment, "hf_model", lambda model: lambda texts: ["unmapped"])
    sentiment.main([])
    before = {p.name: p.read_bytes() for p in tmp_path.iterdir()}
    assert len(json.loads(before["sentiment_confusion.json"])["matrices"]) == 2
    assert len(before["sentiment_classes.csv"].splitlines()) == 7
    with pytest.raises(ValueError, match="chưa rõ/uit_vsfc"):
        sentiment.main(["--model", "chưa rõ"])
    assert {p.name: p.read_bytes() for p in tmp_path.iterdir()} == before
