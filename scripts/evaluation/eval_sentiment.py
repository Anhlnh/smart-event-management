"""AI05 — So sánh phân loại cảm xúc trên 2 tập test: UIT-VSFC (cùng nguồn với train) và 300 nhận xét sự kiện SEMS.

Cấu hình được so sánh:
  tfidf_lr   : TF-IDF (1–2 gram) + Logistic Regression train trên UIT-VSFC train (baseline)
  <tên model>: mỗi --model là thư mục hoặc ID Hugging Face (ví dụ mô hình nhóm fine-tune output/phobert-sems
               và mô hình có sẵn wonrax/phobert-base-vietnamese-sentiment để đối chiếu)

    pip install transformers scikit-learn pandas underthesea torch
    python scripts/evaluation/eval_sentiment.py --data_dir ai-service/training/data/sentiment \\
        --model ai-service/output/phobert-sems --model wonrax/phobert-base-vietnamese-sentiment

Mô hình có "phobert" trong tên được tách từ bằng underthesea trước khi đưa vào (giống lúc train).
Ghi results/sentiment.csv (accuracy, macro-F1 từng cấu hình × tập), results/sentiment_confusion.json.
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
RESULTS = HERE / "results"
LABELS = ["negative", "neutral", "positive"]
LABEL_MAP = {"POS": "positive", "NEG": "negative", "NEU": "neutral", "LABEL_0": "negative", "LABEL_1": "neutral"}
LABEL_MAP |= {"LABEL_2": "positive", "positive": "positive", "negative": "negative", "neutral": "neutral"}


def load(path: Path) -> tuple[list[str], list[str]]:
    import pandas as pd

    df = pd.read_csv(path).dropna(subset=["text"])
    df = df[df["label"].isin(LABELS)]
    return df["text"].astype(str).tolist(), df["label"].tolist()


def segment(texts: list[str]) -> list[str]:
    from underthesea import word_tokenize

    return [word_tokenize(t, format="text") for t in texts]


def baseline(train: tuple[list[str], list[str]]):
    from sklearn.feature_extraction.text import TfidfVectorizer
    from sklearn.linear_model import LogisticRegression

    vec = TfidfVectorizer(ngram_range=(1, 2), min_df=2, sublinear_tf=True)
    clf = LogisticRegression(max_iter=2000, class_weight="balanced", random_state=42)
    clf.fit(vec.fit_transform(train[0]), train[1])
    return lambda texts: list(clf.predict(vec.transform(texts)))


def hf_model(name: str):
    from transformers import pipeline

    pipe = pipeline("text-classification", model=name, truncation=True, max_length=256)
    seg = "phobert" in name.lower()

    def predict(texts: list[str]) -> list[str]:
        out = pipe(segment(texts) if seg else texts, batch_size=32)
        return [LABEL_MAP.get(o["label"], o["label"]) for o in out]

    return predict


def main() -> None:
    from sklearn.metrics import accuracy_score, confusion_matrix, f1_score

    ap = argparse.ArgumentParser()
    ap.add_argument("--data_dir", default="ai-service/training/data/sentiment")
    ap.add_argument("--sems_test", default=str(HERE / "datasets" / "sentiment" / "test.csv"))
    ap.add_argument("--model", action="append", default=[], help="có thể lặp lại")
    args = ap.parse_args()

    data_dir = Path(args.data_dir)
    tests = {"uit_vsfc": load(data_dir / "test.csv"), "sems_events": load(Path(args.sems_test))}
    systems = {"tfidf_lr": baseline(load(data_dir / "train.csv"))}
    for m in args.model:
        systems[Path(m).name or m] = hf_model(m)

    RESULTS.mkdir(exist_ok=True)
    rows, confusion = [], {}
    for sys_name, predict in systems.items():
        for test_name, (texts, gold) in tests.items():
            started = time.time()
            pred = predict(texts)
            ms = 1000 * (time.time() - started) / max(len(texts), 1)
            rows.append(
                {
                    "system": sys_name,
                    "test": test_name,
                    "n": len(texts),
                    "accuracy": round(accuracy_score(gold, pred), 4),
                    "macro_f1": round(f1_score(gold, pred, labels=LABELS, average="macro"), 4),
                    "ms_per_text": round(ms, 2),
                }
            )
            confusion[f"{sys_name}/{test_name}"] = confusion_matrix(gold, pred, labels=LABELS).tolist()
            print(rows[-1])

    import csv

    with open(RESULTS / "sentiment.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    (RESULTS / "sentiment_confusion.json").write_text(
        json.dumps({"labels": LABELS, "matrices": confusion}, indent=2), encoding="utf-8"
    )


if __name__ == "__main__":
    main()
