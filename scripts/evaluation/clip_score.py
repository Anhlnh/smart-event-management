"""AI04 — CLIPScore cho ảnh poster đã sinh bởi eval-poster.js.

CLIPScore(ảnh, câu) = 2.5 × max(cos(E_ảnh, E_câu), 0) (Hessel và cộng sự, 2021), câu là clip_text viết tay trong
datasets/poster_prompts.json. Báo cáo trung bình trên mọi ảnh và trung bình ảnh tốt nhất của mỗi mô tả.

    pip install transformers torch pillow
    python scripts/evaluation/clip_score.py --label base [--label lora]

Ghi results/poster_<label>_clip.csv và results/poster_summary.json.
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import re
from pathlib import Path
from statistics import fmean

HERE = Path(__file__).resolve().parent
RESULTS = HERE / "results"


def validate_label(label: str) -> None:
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", label):
        raise ValueError("Nhãn không hợp lệ")


def load_prompts() -> list[dict]:
    """Dùng cùng bộ mô tả, cùng thứ tự cho CLIP và phiếu khảo sát."""
    items = json.loads((HERE / "datasets" / "poster_prompts.json").read_text(encoding="utf-8"))
    if len(items) != 20 or {it["id"] for it in items} != {f"p{i:02}" for i in range(1, 21)}:
        raise ValueError("Cần đủ 20 mô tả từ p01 đến p20")
    return items


def check_image(path: Path) -> None:
    if not path.is_file():
        raise ValueError(f"Thiếu {path.name}")
    from PIL import Image

    with Image.open(path) as img:
        if img.size != (1024, 576) or img.format != "PNG":
            raise ValueError(f"{path.name} phải là PNG 1024×576")
        img.load()


def batches(label: str, prompts: dict[str, str]) -> tuple[list, dict]:
    """Chỉ nhận đúng bốn ảnh của từng mô tả gốc, không lấy ảnh sót từ lần chạy cũ."""
    directory = RESULTS / "posters" / label
    with (RESULTS / f"poster_{label}.csv").open(encoding="utf-8-sig", newline="") as file:
        records = {}
        for row in csv.DictReader(file):
            key = row["id"]
            if key not in prompts or key in records:
                raise ValueError(f"{label} có ID lạ hoặc lặp lại: {key}")
            records[key] = row

    valid, errors = [], {}
    for key, text in prompts.items():
        row = records.get(key)
        if not row or row.get("error"):
            errors[key] = "Lỗi sinh ảnh" if row else "Thiếu dòng kết quả"
            continue
        names = [f"{key}_{i}.png" for i in range(1, 5)]
        if row.get("label") != label or row.get("clip_text") != text:
            errors[key] = "Sai nhãn hoặc câu mô tả gốc"
            continue
        if row.get("images") != "|".join(names):
            errors[key] = "Cần đủ bốn tên ảnh riêng của mô tả"
            continue
        try:
            seconds = float(row.get("seconds_total") or "nan")
            if not math.isfinite(seconds) or seconds <= 0:
                raise ValueError("Thiếu thời gian hợp lệ của lượt sinh")
            for name in names:
                check_image(directory / name)
        except (OSError, ValueError) as err:
            errors[key] = str(err)
            continue
        valid.append((key, text, names, seconds))
    return valid, errors


def load_scorer(model_name: str):
    import torch
    from PIL import Image
    from transformers import CLIPModel, CLIPProcessor

    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = CLIPModel.from_pretrained(model_name).to(device).eval()
    proc = CLIPProcessor.from_pretrained(model_name)

    def score(path: Path, text: str) -> float:
        with Image.open(path) as img:
            inputs = proc(text=[text], images=img.convert("RGB"), return_tensors="pt", padding=True).to(device)
        with torch.no_grad():
            out = model(**inputs)
        cos = torch.nn.functional.cosine_similarity(out.image_embeds, out.text_embeds).item()
        if not math.isfinite(cos):
            raise ValueError(f"Điểm CLIP không hợp lệ cho {path.name}")
        return 2.5 * max(cos, 0.0)

    return score


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--label", action="append", default=[])
    ap.add_argument("--clip", default="openai/clip-vit-large-patch14")
    args = ap.parse_args(argv)
    labels = args.label or ["base"]
    try:
        for label in labels:
            validate_label(label)
        items = load_prompts()
    except ValueError as error:
        ap.error(str(error))
    prompts = {it["id"]: it["clip_text"] for it in items}

    summary = {"clip_model": args.clip, "labels": {}}
    score = None
    for label in dict.fromkeys(labels):
        valid, errors = batches(label, prompts)
        rows, scores, best = [], [], []
        if not errors:
            score = score or load_scorer(args.clip)
            for key, text, names, _ in valid:
                batch = [score(RESULTS / "posters" / label / name, text) for name in names]
                scores.extend(batch)
                best.append(max(batch))
                for name, value in zip(names, batch, strict=True):
                    rows.append([key, name, round(value, 4)])
        with (RESULTS / f"poster_{label}_clip.csv").open("w", newline="", encoding="utf-8") as file:
            writer = csv.writer(file)
            writer.writerow(["id", "image", "clip_score"])
            writer.writerows(rows)
        times = [seconds for _, _, _, seconds in valid]
        summary["labels"][label] = {
            "prompts": len(valid),
            "images": 4 * len(valid),
            "errors": errors,
            "within_20s": sum(s <= 20 for s in times),
            "seconds_per_image": round(fmean(times) / 4, 2) if times else None,
            "clip_score_mean": round(fmean(scores), 4) if scores else None,
            "clip_score_best_per_prompt": round(fmean(best), 4) if best else None,
            "clip_target_met": fmean(scores) >= 0.28 if scores else None,
        }
        print(label, summary["labels"][label])
    (RESULTS / "poster_summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
