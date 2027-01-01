"""AI05 — Fine-tune XLM-R, ViSoBERT hoặc PhoBERT phân loại cảm xúc 3 lớp trên CPU hoặc GPU.

Dữ liệu: CSV có cột `text,label` (label ∈ negative|neutral|positive), chia sẵn train.csv / dev.csv / test.csv.
Chỉ train và chọn mô hình trên train/dev UIT-VSFC. Giữ riêng 300 phản hồi sự kiện SEMS cho eval_sentiment.py.

    pip install transformers datasets accelerate scikit-learn underthesea
    python training/train_sentiment.py --data_dir data/sentiment \\
        --model FacebookAI/xlm-roberta-base --out output/xlmr-sems

vinai/phobert-base(-v2) trên Hugging Face đã chuyển sang dạng gated (cần đăng nhập, đồng ý điều khoản, HF_TOKEN);
ViSoBERT dùng --tokenizer-json khi môi trường không đọc trực tiếp được SentencePiece (xem ai-service/README.md).
Vẫn dùng được PhoBERT nếu đặt HF_TOKEN của tài khoản đã được cấp quyền: --model vinai/phobert-base-v2.

Sau khi train: đặt SENTIMENT_MODEL=output/xlmr-sems trong ai-service/.env (hoặc push lên Hugging Face Hub).
Ghi macro-F1 trên test vào báo cáo, so với baseline TF-IDF + Logistic Regression (--baseline).
"""

from __future__ import annotations

import argparse
import csv
import inspect
from pathlib import Path

LABELS = ["negative", "neutral", "positive"]


def load_split(data_dir: Path, name: str) -> tuple[list[str], list[int]]:
    """Không để trình đọc CSV tự loại câu như 'NA' hay âm thầm bỏ các dòng sai nhãn."""
    path = data_dir / f"{name}.csv"
    texts, labels = [], []
    with path.open(encoding="utf-8-sig", newline="") as file:
        reader = csv.DictReader(file, strict=True)
        if not {"text", "label"}.issubset(reader.fieldnames or []):
            raise ValueError(f"{path.name} cần hai cột text và label")
        for row in reader:
            if None in row or not (row.get("text") or "").strip() or row.get("label") not in LABELS:
                raise ValueError(f"{path.name} dòng {reader.line_num} có nội dung hoặc nhãn không hợp lệ")
            texts.append(row["text"])
            labels.append(LABELS.index(row["label"]))
    if not texts:
        raise ValueError(f"{path.name} không có dữ liệu")
    return texts, labels


def segment(texts: list[str]) -> list[str]:
    """PhoBERT được pre-train trên văn bản đã tách từ (ví dụ "sinh_viên"): tách từ bằng underthesea."""
    from underthesea import word_tokenize

    return [word_tokenize(t, format="text") for t in texts]


def load_tokenizer(model: str, revision: str | None, tokenizer_json: Path | None):
    """ViSoBERT phát hành SentencePiece dạng BPE. Giữ nguyên BPE từ bản chuyển đổi đã đối chiếu."""
    from transformers import AutoTokenizer, PreTrainedTokenizerFast

    if tokenizer_json is None:
        return AutoTokenizer.from_pretrained(model, revision=revision)

    tok = PreTrainedTokenizerFast(
        tokenizer_file=str(tokenizer_json),
        bos_token="<s>",
        cls_token="<s>",
        pad_token="<pad>",
        eos_token="</s>",
        sep_token="</s>",
        unk_token="<unk>",
        mask_token="<mask>",
        model_max_length=512,
        model_input_names=["input_ids", "attention_mask"],
    )
    # Không dùng độ dài đệm hoặc giới hạn cắt của lần xuất tokenizer trước.
    tok.backend_tokenizer.no_padding()
    tok.backend_tokenizer.no_truncation()
    return tok


def check_tokenizer(tok, config) -> None:
    """Số hàng embedding có thể lớn hơn số token, nhưng không được thiếu hàng."""
    if max(tok.get_vocab().values()) >= config.vocab_size:
        raise ValueError("Bộ tách từ có mã vượt số hàng embedding của mô hình")
    for name in ("bos_token_id", "pad_token_id", "eos_token_id"):
        expected = getattr(config, name, None)
        if expected is not None and getattr(tok, name) != expected:
            raise ValueError(f"Bộ tách từ không khớp {name} của mô hình")


def run_baseline(data_dir: Path) -> None:
    from sklearn.feature_extraction.text import TfidfVectorizer
    from sklearn.linear_model import LogisticRegression
    from sklearn.metrics import classification_report

    x_train, y_train = load_split(data_dir, "train")
    x_test, y_test = load_split(data_dir, "test")
    vec = TfidfVectorizer(ngram_range=(1, 2), min_df=2, sublinear_tf=True)
    clf = LogisticRegression(max_iter=2000, class_weight="balanced", random_state=42)
    clf.fit(vec.fit_transform(x_train), y_train)
    print(classification_report(y_test, clf.predict(vec.transform(x_test)), target_names=LABELS, digits=4))


def run_finetune(args) -> None:
    import numpy as np
    import torch
    from datasets import Dataset
    from sklearn.metrics import f1_score
    from transformers import (
        AutoModelForSequenceClassification,
        DataCollatorWithPadding,
        Trainer,
        TrainingArguments,
        set_seed,
    )

    # Lớp phân loại được khởi tạo ngẫu nhiên trước khi Trainer đặt seed.
    set_seed(42)
    cuda = torch.cuda.is_available()
    data_dir = Path(args.data_dir)
    tok = load_tokenizer(args.model, args.revision, args.tokenizer_json)
    needs_seg = "phobert" in args.model.lower()

    def build(name: str) -> Dataset:
        texts, labels = load_split(data_dir, name)
        texts = segment(texts) if needs_seg else texts
        ds = Dataset.from_dict({"text": texts, "label": labels})
        return ds.map(lambda b: tok(b["text"], truncation=True, max_length=args.max_len), batched=True)

    model = AutoModelForSequenceClassification.from_pretrained(
        args.model,
        revision=args.revision,
        num_labels=3,
        id2label=dict(enumerate(LABELS)),
        label2id={label: i for i, label in enumerate(LABELS)},
    )
    if args.tokenizer_json is not None:
        check_tokenizer(tok, model.config)
    train, dev = build("train"), build("dev")

    def metrics(pred):
        y_pred = np.argmax(pred.predictions, axis=-1)
        return {"macro_f1": f1_score(pred.label_ids, y_pred, labels=[0, 1, 2], average="macro", zero_division=0)}

    # Gom câu gần độ dài để giảm phần đệm trên CPU. Transformers 5 đã đổi tên tham số này.
    sampling = {}
    if not cuda:
        if "train_sampling_strategy" in inspect.signature(TrainingArguments).parameters:
            sampling = {"train_sampling_strategy": "group_by_length"}
        else:
            sampling = {"group_by_length": True}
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
            save_total_limit=2,
            load_best_model_at_end=True,
            metric_for_best_model="macro_f1",
            fp16=cuda,
            dataloader_pin_memory=cuda,
            logging_steps=25,
            report_to="none",
            seed=42,
            **sampling,
        ),
        train_dataset=train,
        eval_dataset=dev,
        data_collator=DataCollatorWithPadding(tok),
        compute_metrics=metrics,
    )
    trainer.train()
    print("DEV:", trainer.state.best_model_checkpoint, trainer.state.best_metric)
    trainer.save_model(args.out)
    tok.save_pretrained(args.out)
    print("TEST:", trainer.evaluate(build("test"), metric_key_prefix="test"))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--data_dir", default="data/sentiment")
    p.add_argument("--model", default="FacebookAI/xlm-roberta-base")
    p.add_argument("--revision", help="Cố định cùng phiên bản bộ tách từ và trọng số trên Hugging Face")
    p.add_argument("--tokenizer-json", type=Path, help="Tệp tokenizer.json tương thích ViSoBERT đã đối chiếu")
    p.add_argument("--out", default="output/xlmr-sems")
    p.add_argument("--epochs", type=int, default=4)
    p.add_argument("--lr", type=float, default=2e-5)
    p.add_argument("--batch", type=int, default=32)
    p.add_argument("--max_len", type=int, default=128)
    p.add_argument("--baseline", action="store_true", help="Chỉ chạy TF-IDF + Logistic Regression")
    a = p.parse_args()
    run_baseline(Path(a.data_dir)) if a.baseline else run_finetune(a)
