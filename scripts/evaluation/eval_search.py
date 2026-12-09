"""AI01 — Đánh giá tìm kiếm ngữ nghĩa: so sánh 4 chế độ (ablation) trên bộ truy vấn có nhãn.

Dữ liệu: scripts/evaluation/datasets/search.json
    [{"query": "workshop AI miễn phí cuối tuần", "relevant": ["event:12", "event:30"], "types": ["event"]}, ...]
Yêu cầu: ai-service đang chạy và đã được Node nạp kho tìm kiếm (POST /search/index).

    python scripts/evaluation/eval_search.py --url http://localhost:8000 --token <AI_SERVICE_TOKEN>

In bảng Recall@5, Recall@10, MRR@10, nDCG@10 cho bm25 | dense | hybrid | hybrid_rerank và ghi CSV vào
scripts/evaluation/results/search.csv (không commit).
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import time
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
MODES = ["bm25", "dense", "hybrid", "hybrid_rerank"]


def post(url: str, token: str, body: dict) -> dict:
    req = urllib.request.Request(
        url, data=json.dumps(body).encode(), headers={"Content-Type": "application/json", "X-AI-Token": token}
    )
    with urllib.request.urlopen(req, timeout=60) as res:
        return json.loads(res.read())


def metrics(ranked: list[str], relevant: set[str]) -> dict:
    hits = [1 if r in relevant else 0 for r in ranked[:10]]
    dcg = sum(h / math.log2(i + 2) for i, h in enumerate(hits))
    idcg = sum(1 / math.log2(i + 2) for i in range(min(len(relevant), 10)))
    first = next((i for i, h in enumerate(hits) if h), None)
    return {
        "recall@5": sum(hits[:5]) / len(relevant),
        "recall@10": sum(hits) / len(relevant),
        "mrr@10": 1 / (first + 1) if first is not None else 0.0,
        "ndcg@10": dcg / idcg if idcg else 0.0,
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://localhost:8000")
    ap.add_argument("--token", default="")
    ap.add_argument("--data", default=str(HERE / "datasets" / "search.json"))
    args = ap.parse_args()

    items = json.loads(Path(args.data).read_text(encoding="utf-8"))
    rows = []
    for mode in MODES:
        total = {"recall@5": 0.0, "recall@10": 0.0, "mrr@10": 0.0, "ndcg@10": 0.0}
        started = time.time()
        for it in items:
            res = post(
                f"{args.url}/search",
                args.token,
                {"query": it["query"], "types": it.get("types"), "top_k": 10, "mode": mode},
            )
            m = metrics([r["id"] for r in res["results"]], set(it["relevant"]))
            for k in total:
                total[k] += m[k]
        row = {"mode": mode, **{k: round(v / len(items), 4) for k, v in total.items()}}
        row["ms_per_query"] = round((time.time() - started) * 1000 / len(items))
        rows.append(row)
        print(row)

    out = HERE / "results" / "search.csv"
    out.parent.mkdir(exist_ok=True)
    with out.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    print(f"Đã ghi {out}")


if __name__ == "__main__":
    main()
