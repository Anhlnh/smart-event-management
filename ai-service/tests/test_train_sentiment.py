"""AI05 — giữ nguyên thứ tự, số câu và nhãn khi nạp từng tập UIT-VSFC."""

import pytest

from training.train_sentiment import load_split


def test_load_split_preserves_text_and_class_ids(tmp_path):
    (tmp_path / "dev.csv").write_text(
        'text,label\nNA,neutral\n"Khó, nhưng hay",positive\nKhông tốt,negative\n', encoding="utf-8-sig"
    )
    texts, labels = load_split(tmp_path, "dev")
    assert texts == ["NA", "Khó, nhưng hay", "Không tốt"]
    assert labels == [1, 2, 0]


@pytest.mark.parametrize(
    "data", ["", "text,label\n", "text,label\n ,negative", "text,label\nHay,other", "text,label\nHay,positive,extra"]
)
def test_load_split_rejects_invalid_samples(tmp_path, data):
    (tmp_path / "train.csv").write_text(data, encoding="utf-8")
    with pytest.raises(ValueError, match="train.csv"):
        load_split(tmp_path, "train")
