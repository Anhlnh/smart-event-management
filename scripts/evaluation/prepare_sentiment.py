"""AI05 — Chuẩn bị UIT-VSFC từ Hugging Face hoặc các tệp gốc của UIT.

    pip install datasets pyarrow
    python scripts/evaluation/prepare_sentiment.py --out ai-service/training/data/sentiment
    python scripts/evaluation/prepare_sentiment.py --raw-dir ai-service/training/data/uit-vsfc

Ghi train.csv / dev.csv / test.csv (cột text,label với label ∈ negative|neutral|positive). Thư mục data/ không commit.
Giữ riêng tập kiểm thử sự kiện SEMS, không dùng để huấn luyện hoặc chọn mô hình.
"""

from __future__ import annotations

import argparse
import csv
import unicodedata
from collections import Counter
from pathlib import Path

LABELS = {"0": "negative", "1": "neutral", "2": "positive"}
SPLITS = {"train": "train", "validation": "dev", "test": "test"}
SEMS_TEST = Path(__file__).parent / "datasets" / "sentiment" / "test.csv"


def pick(cols: list[str], names: list[str]) -> str:
    for n in names:
        if n in cols:
            return n
    raise SystemExit(f"Không thấy cột nào trong {names}; các cột hiện có: {cols}")


def read_hub(dataset: str):
    from datasets import load_dataset

    try:
        ds = load_dataset(dataset)
    except RuntimeError as err:
        # Các bản datasets mới không còn chạy script của bộ dữ liệu.
        print(f"Không tải được bản gốc ({err}). Đang thử bản Parquet refs/convert/parquet.")
        ds = load_dataset(dataset, revision="refs/convert/parquet")
    for split, name in SPLITS.items():
        data = ds[split]
        text_col = pick(data.column_names, ["sentence", "text"])
        label_col = pick(data.column_names, ["sentiment", "label"])
        yield name, data[text_col], data[label_col]


def read_raw(root: Path):
    for name in SPLITS.values():
        texts = (root / name / "sents.txt").read_text(encoding="utf-8-sig").splitlines()
        labels = (root / name / "sentiments.txt").read_text(encoding="utf-8-sig").splitlines()
        yield name, texts, labels


def normalized_text(text: str) -> str:
    return " ".join(unicodedata.normalize("NFC", text).casefold().split())


def prepare(splits, out: Path, sems_test: Path = SEMS_TEST) -> None:
    if any((out / f"{name}.csv").resolve() == sems_test.resolve() for name in SPLITS.values()):
        raise ValueError("Không ghi đè tập kiểm thử SEMS")
    with sems_test.open(encoding="utf-8-sig", newline="") as file:
        seen = {normalized_text(row["text"]): "SEMS" for row in csv.DictReader(file)}

    # Kiểm tra đủ ba tập trước khi ghi. Giữ nguyên thứ tự và các câu lặp trong cùng tập của UIT.
    prepared = {}
    for name, texts, labels in splits:
        if len(texts) == 0 or len(texts) != len(labels):
            raise ValueError(f"{name} có {len(texts)} câu và {len(labels)} nhãn, cần đủ một nhãn mỗi câu")
        rows = []
        for i, (text, label) in enumerate(zip(texts, labels, strict=True), 1):
            if not isinstance(text, str) or not text.strip():
                raise ValueError(f"{name} dòng {i} thiếu văn bản")
            sentiment = LABELS.get(str(label).strip())
            if sentiment is None:
                raise ValueError(f"{name} dòng {i} có nhãn ngoài 0, 1, 2")
            previous = seen.setdefault(normalized_text(text), name)
            if previous != name:
                raise ValueError(f"{name} dòng {i} trùng văn bản trong tập {previous}")
            rows.append((text.strip(), sentiment))
        prepared[name] = rows

    if set(prepared) != set(SPLITS.values()):
        raise ValueError("Cần đủ ba tập train, dev, test")
    out.mkdir(parents=True, exist_ok=True)
    for name, rows in prepared.items():
        with (out / f"{name}.csv").open("w", encoding="utf-8", newline="") as file:
            writer = csv.writer(file)
            writer.writerow(["text", "label"])
            writer.writerows(rows)
        print(f"{name}: {len(rows)} câu", dict(Counter(label for _, label in rows)))


def main() -> None:
    ap = argparse.ArgumentParser()
    source = ap.add_mutually_exclusive_group()
    source.add_argument("--dataset", default="uitnlp/vietnamese_students_feedback")
    source.add_argument("--raw-dir", type=Path, help="Thư mục gốc chứa train, dev, test của UIT-VSFC")
    ap.add_argument("--out", type=Path, default=Path("ai-service/training/data/sentiment"))
    args = ap.parse_args()
    splits = read_raw(args.raw_dir) if args.raw_dir else read_hub(args.dataset)
    try:
        prepare(splits, args.out)
    except (OSError, ValueError) as err:
        ap.error(str(err))


if __name__ == "__main__":
    main()
