"""AI05 — Fine-tune XLM-R/PhoBERT phân loại cảm xúc 3 lớp (negative, neutral, positive) trên Colab/Kaggle GPU.

Dữ liệu: CSV có cột `text,label` (label ∈ negative|neutral|positive), chia sẵn train.csv / dev.csv / test.csv.
Gợi ý: UIT-VSFC (phản hồi sinh viên, có nhãn cảm xúc) + ~300 phản hồi sự kiện nhóm tự gán nhãn.

    pip install transformers datasets accelerate scikit-learn underthesea
    python training/train_sentiment.py --data_dir data/sentiment \\
        --model FacebookAI/xlm-roberta-base --out output/xlmr-sems

vinai/phobert-base(-v2) trên Hugging Face đã chuyển sang dạng gated (cần đăng nhập, đồng ý điều khoản, HF_TOKEN);
uitnlp/visobert không nạp được tokenizer với transformers 5. Mặc định dùng XLM-R base (đa ngôn ngữ, có tiếng Việt).
Vẫn dùng được PhoBERT nếu đặt HF_TOKEN của tài khoản đã được cấp quyền: --model vinai/phobert-base-v2.

Sau khi train: đặt SENTIMENT_MODEL=output/xlmr-sems trong ai-service/.env (hoặc push lên Hugging Face Hub).
Ghi macro-F1 trên test vào báo cáo, so với baseline TF-IDF + Logistic Regression (--baseline).
"""

from __future__ import annotations

import argparse
from pathlib import Path

LABELS = ["negative", "neutral", "positive"]


def load_split(data_dir: Path, name: str):
    import pandas as pd

    df = pd.read_csv(data_dir / f"{name}.csv")
    df = df[df["label"].isin(LABELS)].dropna(subset=["text"])
    return df["text"].astype(str).tolist(), [LABELS.index(x) for x in df["label"]]


def segment(texts: list[str]) -> list[str]:
    """PhoBERT được pre-train trên văn bản đã tách từ (ví dụ "sinh_viên"): tách từ bằng underthesea."""
    from underthesea import word_tokenize

    return [word_tokenize(t, format="text") for t in texts]


def run_baseline(data_dir: Path) -> None:
    from sklearn.feature_extraction.text import TfidfVectorizer
    from sklearn.linear_model import LogisticRegression
    from sklearn.metrics import classification_report

    x_train, y_train = load_split(data_dir, "train")
    x_test, y_test = load_split(data_dir, "test")
    vec = TfidfVectorizer(ngram_range=(1, 2), min_df=2, sublinear_tf=True)
    clf = LogisticRegression(max_iter=2000, class_weight="balanced")
    clf.fit(vec.fit_transform(x_train), y_train)
    print(classification_report(y_test, clf.predict(vec.transform(x_test)), target_names=LABELS, digits=4))


def run_finetune(args) -> None:
    import numpy as np
    from datasets import Dataset
    from sklearn.metrics import f1_score
    from transformers import (
        AutoModelForSequenceClassification,
        AutoTokenizer,
        DataCollatorWithPadding,
        Trainer,
        TrainingArguments,
    )

    data_dir = Path(args.data_dir)
    tok = AutoTokenizer.from_pretrained(args.model)
    needs_seg = "phobert" in args.model.lower()

    def build(name: str) -> Dataset:
        texts, labels = load_split(data_dir, name)
        texts = segment(texts) if needs_seg else texts
        ds = Dataset.from_dict({"text": texts, "label": labels})
        return ds.map(lambda b: tok(b["text"], truncation=True, max_length=args.max_len), batched=True)

    train, dev, test = build("train"), build("dev"), build("test")
    model = AutoModelForSequenceClassification.from_pretrained(
        args.model,
        num_labels=3,
        id2label=dict(enumerate(LABELS)),
        label2id={label: i for i, label in enumerate(LABELS)},
    )

    def metrics(pred):
        y_pred = np.argmax(pred.predictions, axis=-1)
        return {"macro_f1": f1_score(pred.label_ids, y_pred, average="macro")}

    trainer = Trainer(
        model=model,
        args=TrainingArguments(
            output_dir=args.out,
            learning_rate=args.lr,
            per_device_train_batch_size=args.batch,
            per_device_eval_batch_size=64,
            num_train_epochs=args.epochs,
            weight_decay=0.01,
            eval_strategy="epoch",
            save_strategy="epoch",
            load_best_model_at_end=True,
            metric_for_best_model="macro_f1",
            fp16=True,
            report_to="none",
            seed=42,
        ),
        train_dataset=train,
        eval_dataset=dev,
        data_collator=DataCollatorWithPadding(tok),
        compute_metrics=metrics,
    )
    trainer.train()
    print("TEST:", trainer.evaluate(test))
    trainer.save_model(args.out)
    tok.save_pretrained(args.out)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--data_dir", default="data/sentiment")
    p.add_argument("--model", default="FacebookAI/xlm-roberta-base")
    p.add_argument("--out", default="output/xlmr-sems")
    p.add_argument("--epochs", type=int, default=4)
    p.add_argument("--lr", type=float, default=2e-5)
    p.add_argument("--batch", type=int, default=32)
    p.add_argument("--max_len", type=int, default=128)
    p.add_argument("--baseline", action="store_true", help="Chỉ chạy TF-IDF + Logistic Regression")
    a = p.parse_args()
    run_baseline(Path(a.data_dir)) if a.baseline else run_finetune(a)
