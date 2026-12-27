"""AI01 — Đánh giá tìm kiếm ngữ nghĩa: so sánh 4 chế độ (ablation) trên bộ truy vấn có nhãn.

Dữ liệu: scripts/evaluation/datasets/search.json
    [{"query": "workshop AI miễn phí cuối tuần", "relevant": ["event:12", "event:30"], "types": ["event"]}, ...]
Yêu cầu: ai-service đang chạy và đã được Node nạp kho tìm kiếm (POST /search/index).

    python scripts/evaluation/eval_search.py --label embed-a
    python scripts/evaluation/eval_search.py --bm25-only --label bm25-cpu

Giữ kết quả mỗi lần chạy có nhãn trong results/search_runs/<label>.csv.
Chạy đủ 4 chế độ không có nhãn vẫn ghi results/search.csv như trước.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import os
import re
import time
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
MODES = ["bm25", "dense", "hybrid", "hybrid_rerank"]


def post(url: str, token: str, body: dict) -> dict:
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
    if token:
        req.add_unredirected_header("X-AI-Token", token)
    with urllib.request.urlopen(req, timeout=60) as res:
        return json.loads(res.read())


def metrics(ranked: list[str], relevant: set[str]) -> dict:
    if not relevant:
        raise ValueError("Truy vấn thiếu đáp án")
    if len(set(ranked[:10])) != len(ranked[:10]):
        raise ValueError("Kết quả tìm kiếm lặp ID trong 10 vị trí đầu")
    hits = [1 if r in relevant else 0 for r in ranked[:10]]
    dcg = sum(h / math.log2(i + 2) for i, h in enumerate(hits))
    idcg = sum(1 / math.log2(i + 2) for i in range(min(len(relevant), 10)))
    first = next((i for i, h in enumerate(hits) if h), None)
    return {
        "recall@5": sum(hits[:5]) / len(relevant),
        "recall@10": sum(hits) / len(relevant),
        "mrr@10": 1 / (first + 1) if first is not None else 0.0,
        "ndcg@10": dcg / idcg,
    }


def service_info(url: str) -> dict:
    with urllib.request.urlopen(f"{url.rstrip('/')}/health", timeout=15) as res:
        health = json.loads(res.read())
    count = health.get("indexed")
    if health.get("ok") is not True or type(count) is not int or count <= 0:
        raise ValueError("Chưa có chỉ mục AI01. Chạy node scripts/evaluation/build-index.js trước khi đo.")
    embed = health.get("embed_model")
    if not isinstance(embed, str) or not embed.strip() or embed.startswith("hash (") or not health.get("rerank_model"):
        raise ValueError("Cần mô hình embedding và rerank thật để đo đủ bốn chế độ. Dùng --bm25-only để đo từ khóa.")
    return {key: health[key] for key in ("indexed", "embed_model", "rerank_model")}


def evaluate(items: list[dict], mode: str, url: str, token: str, details: list | None = None) -> dict:
    if not items:
        raise ValueError("Bộ truy vấn trống")
    total = {"recall@5": 0.0, "recall@10": 0.0, "mrr@10": 0.0, "ndcg@10": 0.0}
    timings = []
    for i, it in enumerate(items, start=1):
        body = {"query": it["query"], "types": it.get("types"), "top_k": 10, "mode": mode}
        started = time.perf_counter()
        res = post(f"{url.rstrip('/')}/search", token, body)
        duration = time.perf_counter() - started
        timings.append(duration * 1000)
        if res.get("mode") != mode:
            raise ValueError(f"Câu {i} không nhận đúng chế độ {mode}")
        try:
            ranked = [r["id"] for r in res["results"]]
            scores = metrics(ranked, set(it["relevant"]))
        except ValueError as err:
            raise ValueError(f"{mode}, câu {i} — {err}") from err
        if details is not None:
            details.append({"number": i, "mode": mode, "ids": ranked[:10], "ms": round(duration * 1000, 2), **scores})
        for key in total:
            total[key] += scores[key]
    return {
        "mode": mode,
        "queries": len(items),
        **{k: round(v / len(items), 4) for k, v in total.items()},
        "ms_per_query": round(sum(timings) / len(items), 2),
        "p95_ms": round(sorted(timings)[math.ceil(0.95 * len(items)) - 1], 2),
        "over_1500ms": sum(ms > 1500 for ms in timings),
    }


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default=os.getenv("AI_SERVICE_URL") or "http://localhost:8000")
    ap.add_argument("--token", default=os.getenv("AI_SERVICE_TOKEN", ""))
    ap.add_argument("--data", type=Path, default=HERE / "datasets" / "search.json")
    ap.add_argument("--label", help="Tên lần đo riêng, ví dụ embed-a-cpu. Không ghi đè kết quả đã có.")
    ap.add_argument("--bm25-only", action="store_true", help="Chỉ đo BM25, không chạy các chế độ dùng vector.")
    args = ap.parse_args(argv)

    out = HERE / "results" / "search.csv"
    if args.bm25_only and args.label is None:
        args.label = "bm25"
    if args.label is not None:
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", args.label):
            ap.error("--label cần 1–64 ký tự a-z, 0-9, _ hoặc -, bắt đầu bằng chữ hoặc số")
        out = out.parent / "search_runs" / f"{args.label}.csv"
        if out.exists():
            ap.error(f"Đã có {out.name}. Chọn --label khác để giữ kết quả trước.")

    detail_file = out.parent / "details" / f"{out.stem}.json"
    if args.label and detail_file.exists():
        ap.error(f"Đã có {detail_file.name}. Chọn --label khác để giữ kết quả trước.")
    dataset = args.data.read_bytes()
    items = json.loads(dataset.decode("utf-8-sig"))
    modes = ["bm25"] if args.bm25_only else MODES
    service = None if args.bm25_only else service_info(args.url)
    details = [] if args.label else None
    rows = []
    for mode in modes:
        row = evaluate(items, mode, args.url, args.token, details)
        rows.append(row)
        print(row, flush=True)
    if service and service_info(args.url) != service:
        raise ValueError("Mô hình hoặc số tài liệu thay đổi trong lúc đo, cần chạy lại.")

    # Chỉ tạo file sau khi chạy đủ các chế độ đã chọn.
    out.parent.mkdir(parents=True, exist_ok=True)
    if details is not None:
        detail_file.parent.mkdir(parents=True, exist_ok=True)
        report = {"dataset_sha256": hashlib.sha256(dataset).hexdigest(), "service": service, "queries": details}
        with detail_file.open("x", encoding="utf-8") as file:
            json.dump(report, file, ensure_ascii=False, indent=2)
    with out.open("x" if args.label else "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    print(f"Đã ghi {out}")


if __name__ == "__main__":
    main()
