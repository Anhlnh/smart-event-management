"""Kiểm tra P1.11 bằng dữ liệu giả, không tải dữ liệu hay huấn luyện mô hình."""

import csv
import sys
import unicodedata
from types import SimpleNamespace

import pytest
from prepare_sentiment import prepare, read_hub, read_raw


@pytest.fixture
def sems(tmp_path):
    path = tmp_path / "sems" / "test.csv"
    path.parent.mkdir()
    path.write_text("text,label\nHội thảo hay,positive\n", encoding="utf-8-sig")
    return path


def test_raw_files_keep_order_and_duplicates_within_split(tmp_path, sems):
    root = tmp_path / "uit"
    out = tmp_path / "out"
    for name, texts, labels in [
        ("train", "Tệ, khó hiểu\nTệ, khó hiểu", "0\n0"),
        ("dev", "Bình thường", "1"),
        ("test", "Tốt", "2"),
    ]:
        folder = root / name
        folder.mkdir(parents=True)
        (folder / "sents.txt").write_text(texts, encoding="utf-8-sig")
        (folder / "sentiments.txt").write_text(labels, encoding="utf-8-sig")
    prepare(read_raw(root), out, sems)
    with (out / "train.csv").open(encoding="utf-8", newline="") as file:
        assert list(csv.DictReader(file)) == [{"text": "Tệ, khó hiểu", "label": "negative"}] * 2
    assert (out / "dev.csv").read_text(encoding="utf-8").splitlines() == ["text,label", "Bình thường,neutral"]
    assert (out / "test.csv").read_text(encoding="utf-8").splitlines() == ["text,label", "Tốt,positive"]


def test_hub_parquet_fallback(monkeypatch, tmp_path, sems):
    class Split(dict):
        column_names = ["sentence", "sentiment"]

    def load_dataset(name, revision=None):
        if revision is None:
            raise RuntimeError("Dataset scripts are no longer supported")
        assert revision == "refs/convert/parquet"
        return {s: Split(sentence=[s], sentiment=[i]) for i, s in enumerate(["train", "validation", "test"])}

    monkeypatch.setitem(sys.modules, "datasets", SimpleNamespace(load_dataset=load_dataset))
    prepare(read_hub("fixture"), tmp_path, sems)
    assert (tmp_path / "dev.csv").read_text(encoding="utf-8").splitlines() == ["text,label", "validation,neutral"]


@pytest.mark.parametrize(
    ("texts", "labels", "error"),
    [
        (["A", "B"], ["0"], "2 câu và 1 nhãn"),
        (["  "], ["0"], "thiếu văn bản"),
        (["A"], [-1], "nhãn ngoài"),
        (["A"], ["3"], "nhãn ngoài"),
        (["A"], [1.5], "nhãn ngoài"),
        (["  bài   GIẢNG "], [0], "trong tập train"),
        ([unicodedata.normalize("NFD", "HỘI thảo hay")], [2], "trong tập SEMS"),
    ],
)
def test_invalid_last_split_preserves_previous_output(tmp_path, sems, texts, labels, error):
    old = tmp_path / "train.csv"
    old.write_text("dữ liệu cũ", encoding="utf-8")
    splits = [("train", ["Bài giảng"], [1]), ("dev", ["Phòng học"], [2]), ("test", texts, labels)]
    with pytest.raises(ValueError, match=error):
        prepare(splits, tmp_path, sems)
    assert old.read_text(encoding="utf-8") == "dữ liệu cũ"
    assert not (tmp_path / "dev.csv").exists()


def test_protect_sems_and_require_all_splits(tmp_path, sems):
    original = sems.read_bytes()
    with pytest.raises(ValueError, match="ghi đè"):
        prepare([], sems.parent, sems)
    with pytest.raises(ValueError, match="đủ ba tập"):
        prepare([("train", ["Bài giảng"], [0])], tmp_path, sems)
    assert sems.read_bytes() == original
