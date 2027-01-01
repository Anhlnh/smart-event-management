"""AI05 — giữ nguyên thứ tự, số câu và nhãn khi nạp từng tập UIT-VSFC."""

from types import SimpleNamespace

import pytest

from training.train_sentiment import check_tokenizer, load_split, load_tokenizer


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


def test_check_tokenizer_accepts_unused_embeddings_but_rejects_invalid_ids():
    config = SimpleNamespace(vocab_size=8, bos_token_id=0, pad_token_id=1, eos_token_id=2)
    tok = SimpleNamespace(get_vocab=lambda: {"<s>": 0, "tốt": 6}, bos_token_id=0, pad_token_id=1, eos_token_id=2)
    check_tokenizer(tok, config)
    for key in ("bos_token_id", "pad_token_id", "eos_token_id"):
        bad = SimpleNamespace(**{**vars(tok), key: 4})
        with pytest.raises(ValueError, match=key):
            check_tokenizer(bad, config)
    # Chỉ so sánh kích thước từ điển sẽ bỏ sót trường hợp ID không liên tục.
    tok.get_vocab = lambda: {"<s>": 0, "tốt": 8}
    with pytest.raises(ValueError, match="embedding"):
        check_tokenizer(tok, config)


def test_tokenizer_json_round_trip_without_previous_padding_or_truncation(tmp_path):
    tk = pytest.importorskip("tokenizers")
    transformers = pytest.importorskip("transformers")
    vocab = {s: i for i, s in enumerate(("<s>", "<pad>", "</s>", "<unk>", "<mask>", "rất", "tốt"))}
    raw = tk.Tokenizer(tk.models.WordLevel(vocab, unk_token="<unk>"))
    raw.pre_tokenizer = tk.pre_tokenizers.Whitespace()
    raw.post_processor = tk.processors.TemplateProcessing(
        single="<s> $A </s>", special_tokens=[("<s>", 0), ("</s>", 2)]
    )
    raw.enable_padding(length=12, pad_id=1, pad_token="<pad>")
    raw.enable_truncation(max_length=3)
    source = tmp_path / "input.json"
    raw.save(str(source))
    tok = load_tokenizer("local", None, source)
    assert tok.backend_tokenizer.padding is None
    assert tok.backend_tokenizer.truncation is None
    assert tok("rất tốt")["input_ids"] == [0, 5, 6, 2]
    assert tok(["tốt", "rất tốt"], padding=True)["attention_mask"] == [[1, 1, 1, 0], [1, 1, 1, 1]]
    tok.save_pretrained(tmp_path / "saved")
    reloaded = transformers.AutoTokenizer.from_pretrained(tmp_path / "saved", local_files_only=True)
    assert reloaded("rất tốt")["input_ids"] == [0, 5, 6, 2]
