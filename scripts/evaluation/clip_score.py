"""AI04 — CLIPScore cho ảnh poster đã sinh bởi eval-poster.js.

CLIPScore(ảnh, câu) = 2.5 × max(cos(E_ảnh, E_câu), 0) (Hessel và cộng sự, 2021), câu là clip_text viết tay trong
datasets/poster_prompts.json. Báo cáo trung bình trên mọi ảnh và trung bình ảnh tốt nhất của mỗi mô tả.

    pip install transformers torch pillow pandas
    python scripts/evaluation/clip_score.py --label base [--label lora]

Ghi results/poster_<label>_clip.csv và results/poster_summary.json.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
RESULTS = HERE / "results"


def main() -> None:
    import pandas as pd
    import torch
    from PIL import Image
    from transformers import CLIPModel, CLIPProcessor

    ap = argparse.ArgumentParser()
    ap.add_argument("--label", action="append", default=[])
    ap.add_argument("--clip", default="openai/clip-vit-large-patch14")
    args = ap.parse_args()
    labels = args.label or ["base"]

    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = CLIPModel.from_pretrained(args.clip).to(device).eval()
    proc = CLIPProcessor.from_pretrained(args.clip)

    summary = {"clip_model": args.clip, "labels": {}}
    for label in labels:
        gen = pd.read_csv(RESULTS / f"poster_{label}.csv").fillna("")
        rows = []
        for _, r in gen.iterrows():
            if not r.get("images"):
                continue
            for file in str(r["images"]).split("|"):
                img = Image.open(RESULTS / "posters" / label / file).convert("RGB")
                inputs = proc(text=[r["clip_text"]], images=img, return_tensors="pt", padding=True).to(device)
                with torch.no_grad():
                    out = model(**inputs)
                cos = torch.nn.functional.cosine_similarity(out.image_embeds, out.text_embeds).item()
                rows.append({"id": r["id"], "image": file, "clip_score": round(2.5 * max(cos, 0.0), 4)})
        df = pd.DataFrame(rows)
        df.to_csv(RESULTS / f"poster_{label}_clip.csv", index=False)
        secs = pd.to_numeric(gen.get("seconds_per_image"), errors="coerce")
        summary["labels"][label] = {
            "prompts": int(gen["images"].astype(bool).sum()),
            "images": len(df),
            "clip_score_mean": round(float(df["clip_score"].mean()), 4) if len(df) else None,
            "clip_score_best_per_prompt": (
                round(float(df.groupby("id")["clip_score"].max().mean()), 4) if len(df) else None
            ),
            "seconds_per_image": round(float(secs.mean()), 2) if secs.notna().any() else None,
        }
        print(label, summary["labels"][label])
    (RESULTS / "poster_summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
