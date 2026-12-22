"""AI05 — Tải bộ UIT-VSFC (phản hồi sinh viên, 3 nhãn cảm xúc) và ghi ra CSV đúng định dạng train_sentiment.py.

    pip install datasets pandas
    python scripts/evaluation/prepare_sentiment.py --out ai-service/training/data/sentiment

Ghi train.csv / dev.csv / test.csv (cột text,label với label ∈ negative|neutral|positive). Thư mục data/ không commit.
Tập test trong miền sự kiện (scripts/evaluation/datasets/sentiment/test.csv) KHÔNG được trộn vào đây.
Kiểm tra lại tên bộ dữ liệu trên huggingface.co nếu tải lỗi (tìm "UIT-VSFC" hoặc "vietnamese_students_feedback").
"""

from __future__ import annotations

import argparse
from pathlib import Path

LABELS = ["negative", "neutral", "positive"]  # UIT-VSFC: 0 = tiêu cực, 1 = trung tính, 2 = tích cực
SPLITS = {"train": "train", "validation": "dev", "test": "test"}


def pick(cols: list[str], names: list[str]) -> str:
    for n in names:
        if n in cols:
            return n
    raise SystemExit(f"Không thấy cột nào trong {names}; các cột hiện có: {cols}")


def main() -> None:
    from datasets import load_dataset

    ap = argparse.ArgumentParser()
    ap.add_argument("--dataset", default="uitnlp/vietnamese_students_feedback")
    ap.add_argument("--out", default="ai-service/training/data/sentiment")
    args = ap.parse_args()

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    try:
        ds = load_dataset(args.dataset)
    except RuntimeError as err:
        # Bản datasets mới bỏ hỗ trợ "dataset script"; Hugging Face có sẵn bản Parquet chuyển đổi ở nhánh này.
        print(f"Tải bản gốc lỗi ({err}); thử bản Parquet refs/convert/parquet")
        ds = load_dataset(args.dataset, revision="refs/convert/parquet")
    for split, name in SPLITS.items():
        df = ds[split].to_pandas()
        text_col = pick(list(df.columns), ["sentence", "text"])
        label_col = pick(list(df.columns), ["sentiment", "label"])
        df = df[[text_col, label_col]].rename(columns={text_col: "text", label_col: "label"})
        df["label"] = df["label"].map(lambda v: LABELS[int(v)])
        df.to_csv(out / f"{name}.csv", index=False)
        print(f"{name}: {len(df)} câu", df["label"].value_counts().to_dict())


if __name__ == "__main__":
    main()
