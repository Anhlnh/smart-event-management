"""AI05 — So sánh phân loại cảm xúc trên 2 tập test: UIT-VSFC (cùng nguồn với train) và 300 nhận xét sự kiện SEMS.

Cấu hình được so sánh:
  tfidf_lr   : TF-IDF (1–2 gram) + Logistic Regression train trên UIT-VSFC train (baseline)
  <tên model>: mỗi --model là thư mục hoặc ID Hugging Face (ví dụ mô hình nhóm fine-tune output/xlmr-sems
               và mô hình có sẵn wonrax/phobert-base-vietnamese-sentiment để đối chiếu)

    pip install transformers scikit-learn pandas underthesea torch
    python scripts/evaluation/eval_sentiment.py --data_dir ai-service/training/data/sentiment \\
        --model ai-service/output/xlmr-sems --model wonrax/phobert-base-vietnamese-sentiment

Mô hình có "phobert" trong tên được tách từ bằng underthesea trước khi đưa vào (giống lúc train).
Ghi sentiment.csv, sentiment_classes.csv, sentiment_predictions.csv và sentiment_confusion.json trong results/.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
RESULTS = HERE / "results"
LABELS = ["negative", "neutral", "positive"]
LABEL_MAP = {"POS": "positive", "NEG": "negative", "NEU": "neutral", "LABEL_0": "negative", "LABEL_1": "neutral"}
LABEL_MAP |= {"LABEL_2": "positive", "positive": "positive", "negative": "negative", "neutral": "neutral"}


def load(path: Path) -> tuple[list[str], list[str]]:
    texts, labels = [], []
    with path.open(encoding="utf-8-sig", newline="") as file:
        reader = csv.DictReader(file, strict=True)
        if not {"text", "label"}.issubset(reader.fieldnames or []):
            raise ValueError(f"{path.name} cần hai cột text và label")
        for row in reader:
            if None in row or not (row.get("text") or "").strip() or row.get("label") not in LABELS:
                raise ValueError(f"{path.name} dòng {reader.line_num} có nội dung hoặc nhãn không hợp lệ")
            texts.append(row["text"])
            labels.append(row["label"])
    if not texts:
        raise ValueError(f"{path.name} không có dữ liệu")
    return texts, labels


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


def evaluate(system: str, test: str, gold: list[str], pred: list[str]) -> tuple[dict, list[dict], list]:
    from sklearn.metrics import accuracy_score, confusion_matrix, precision_recall_fscore_support

    if not gold or len(gold) != len(pred):
        raise ValueError(f"{system}/{test} có {len(pred)} dự đoán cho {len(gold)} câu")
    for i, (actual, guess) in enumerate(zip(gold, pred, strict=True), 1):
        if actual not in LABELS or guess not in LABELS:
            raise ValueError(f"{system}/{test} có nhãn ngoài ba lớp ở câu {i}")

    matrix = confusion_matrix(gold, pred, labels=LABELS)
    precision, recall, f1, support = precision_recall_fscore_support(gold, pred, labels=LABELS, zero_division=0)
    summary = {
        "system": system,
        "test": test,
        "n": len(gold),
        "accuracy": round(float(accuracy_score(gold, pred)), 4),
        "macro_f1": round(float(f1.mean()), 4),
    }
    classes = [
        {
            "system": system,
            "test": test,
            "label": label,
            "support": int(support[i]),
            "predicted": int(matrix[:, i].sum()),
            "correct": int(matrix[i, i]),
            "precision": round(float(precision[i]), 4),
            "recall": round(float(recall[i]), 4),
            "f1": round(float(f1[i]), 4),
        }
        for i, label in enumerate(LABELS)
    ]
    return summary, classes, matrix.tolist()


def write_csv(name: str, rows: list[dict]) -> None:
    with (RESULTS / name).open("w", newline="", encoding="utf-8") as file:
        writer = csv.DictWriter(file, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data_dir", default="ai-service/training/data/sentiment")
    ap.add_argument("--sems_test", default=str(HERE / "datasets" / "sentiment" / "test.csv"))
    ap.add_argument("--model", action="append", default=[], help="có thể lặp lại")
    args = ap.parse_args(argv)

    names = [Path(m).name for m in args.model]
    if len({"tfidf_lr", *names}) != len(names) + 1 or not all(names):
        ap.error("Tên cuối đường dẫn của mỗi mô hình phải riêng biệt và khác tfidf_lr")

    data_dir = Path(args.data_dir)
    tests = {"uit_vsfc": load(data_dir / "test.csv"), "sems_events": load(Path(args.sems_test))}
    rows, per_class, predictions, confusion = [], [], [], {}
    # Nạp từng mô hình để không giữ đồng thời nhiều bộ trọng số trên GPU.
    systems = {"tfidf_lr": None, **dict(zip(names, args.model, strict=True))}
    for sys_name, model in systems.items():
        predict = hf_model(model) if model else baseline(load(data_dir / "train.csv"))
        for test_name, (texts, gold) in tests.items():
            started = time.perf_counter()
            pred = predict(texts)
            ms = 1000 * (time.perf_counter() - started) / len(texts)
            row, classes, matrix = evaluate(sys_name, test_name, gold, pred)
            row["ms_per_text"] = round(ms, 2)
            rows.append(row)
            per_class.extend(classes)
            confusion[f"{sys_name}/{test_name}"] = matrix
            # Số thứ tự từ 1, không tính tiêu đề. Không sao chép nội dung phản hồi vào kết quả.
            predictions.extend(
                {"system": sys_name, "test": test_name, "sample": i, "gold": actual, "predicted": guess}
                for i, (actual, guess) in enumerate(zip(gold, pred, strict=True), 1)
            )
            print(row)
        del predict

    RESULTS.mkdir(exist_ok=True)
    write_csv("sentiment.csv", rows)
    write_csv("sentiment_classes.csv", per_class)
    write_csv("sentiment_predictions.csv", predictions)
    digest = hashlib.sha256((RESULTS / "sentiment_predictions.csv").read_bytes()).hexdigest()
    (RESULTS / "sentiment_confusion.json").write_text(
        json.dumps({"labels": LABELS, "matrices": confusion, "predictions_sha256": digest}, indent=2),
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
