"""P1.12 — Gộp kết quả trong scripts/evaluation/results/ thành results/summary.md (5 bảng cho báo cáo).

    python scripts/evaluation/summarize.py

Bảng nào chưa có file kết quả thì ghi "chưa chạy".
"""

from __future__ import annotations

import csv
import json
from datetime import datetime
from pathlib import Path

RESULTS = Path(__file__).resolve().parent / "results"


def read_csv(name: str) -> list[dict]:
    p = RESULTS / name
    if not p.exists():
        return []
    with p.open(encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


def read_json(name: str) -> dict:
    p = RESULTS / name
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


def table(headers: list[str], rows: list[list]) -> str:
    out = ["| " + " | ".join(headers) + " |", "|" + "|".join(" --- " for _ in headers) + "|"]
    out += ["| " + " | ".join(str(c) for c in r) + " |" for r in rows]
    return "\n".join(out)


def search_rows() -> list[list]:
    runs = [("Mặc định", "search.csv")]
    for path in sorted((RESULTS / "search_runs").glob("*.csv")):
        if path.is_file():
            runs.append((path.stem, f"search_runs/{path.name}"))
    return [
        [
            label,
            r.get("queries") or "–",
            r["mode"],
            r["recall@5"],
            r["recall@10"],
            r["mrr@10"],
            r["ndcg@10"],
            r["ms_per_query"],
        ]
        for label, name in runs
        for r in read_csv(name)
    ]


def poster_row(label: str, run: dict) -> list:
    def number(key):
        return run[key] if run.get(key) is not None else "–"

    # File cũ chưa xác minh số lượng và kích thước ảnh của từng lượt.
    checked = "errors" in run
    status = {True: "Đạt", False: "Chưa đạt", None: "Chưa đủ ảnh"}.get(run.get("clip_target_met"))
    return [
        label,
        number("prompts") if checked else "–",
        number("images"),
        number("within_20s"),
        number("seconds_per_image"),
        number("clip_score_mean"),
        number("clip_score_best_per_prompt"),
        status if checked else "Chưa xác minh",
    ]


def main() -> None:
    parts = [f"# Kết quả đánh giá AI của SEMS\n\nTạo lúc {datetime.now():%H:%M %d/%m/%Y}.\n"]

    search = search_rows()
    parts.append("## AI01 — Tìm kiếm ngữ nghĩa\n")
    parts.append(
        table(
            ["Lần chạy", "Số truy vấn", "Chế độ", "Recall@5", "Recall@10", "MRR@10", "nDCG@10", "ms/truy vấn"],
            search,
        )
        if search
        else "_chưa chạy_"
    )

    agent = read_json("agent_summary.json")
    parts.append("\n## AI02 — Agent hỏi đáp (40 câu)\n")
    if agent:
        parts.append(f"Mô hình: `{agent.get('model')}` · lỗi gọi API: {agent.get('errors')}\n")
        parts.append(
            table(
                ["Chỉ số", "Giá trị"],
                [
                    ["Chọn đúng hàm ở lần gọi đầu", agent["tool_accuracy"]],
                    ["Đúng cả hàm và tham số", agent["tool_and_args_accuracy"]],
                    ["Chọn đúng hàm (bỏ câu lỗi API)", agent.get("tool_accuracy_answered", "–")],
                    ["Đúng cả hàm và tham số (bỏ câu lỗi API)", agent.get("tool_and_args_accuracy_answered", "–")],
                    ["Thời gian trung bình / lượt", f"{agent['avg_ms']} ms"],
                ],
            )
        )
        per_tool = [[k, v["n"], v["ok"]] for k, v in agent["per_tool"].items()]
        parts.append("\n" + table(["Hàm mong đợi", "Số câu", "Đúng"], per_tool))
    else:
        parts.append("_chưa chạy_")

    rag = read_json("rag_summary.json")
    parts.append("\n## AI03 — Trợ lý tài liệu (35 câu có đáp án, 6 câu không)\n")
    if rag:
        parts.append(
            table(
                ["Chế độ", "Truy hồi đúng đoạn", "Trả lời đúng", "Trích đúng nguồn", "Từ chối đúng", "Lượt lỗi"],
                [
                    [
                        m,
                        v["retrieval_hit"],
                        v["answer_accuracy"],
                        v["citation_accuracy"],
                        v["refuse_accuracy"],
                        v.get("errors", "–"),
                    ]
                    for m, v in rag["modes"].items()
                ],
            )
        )
        parts.append("\nTỉ lệ trả lời đúng và từ chối đúng tính trên toàn bộ câu hỏi của từng nhóm, kể cả lượt lỗi.")
    else:
        parts.append("_chưa chạy_")

    poster = read_json("poster_summary.json")
    parts.append("\n## AI04 — Sinh poster\n")
    if poster:
        parts.append(f"Mô hình CLIP dùng để chấm là `{poster.get('clip_model')}`. Mỗi lượt cần đủ 4 ảnh.\n")
        parts.append(
            table(
                [
                    "Cấu hình",
                    "Lượt đủ / 20",
                    "Ảnh",
                    "Lượt ≤ 20 s",
                    "Giây / ảnh",
                    "CLIP TB",
                    "TB ảnh tốt nhất",
                    "CLIP ≥ 0,28",
                ],
                [poster_row(k, v) for k, v in poster["labels"].items()],
            )
        )
        parts.append("\nCần xác nhận GPU T4 khi đối chiếu thời gian và khảo sát ít nhất 10 người để đánh giá AI04.")
    else:
        parts.append("_chưa chạy_")

    sent = read_csv("sentiment.csv")
    parts.append("\n## AI05 — Cảm xúc phản hồi\n")
    parts.append(
        table(
            ["Hệ thống", "Tập test", "n", "Accuracy", "Macro-F1", "ms/câu"],
            [[r["system"], r["test"], r["n"], r["accuracy"], r["macro_f1"], r["ms_per_text"]] for r in sent],
        )
        if sent
        else "_chưa chạy_"
    )

    RESULTS.mkdir(exist_ok=True)
    (RESULTS / "summary.md").write_text("\n".join(parts) + "\n", encoding="utf-8")
    print((RESULTS / "summary.md").read_text(encoding="utf-8"))


if __name__ == "__main__":
    main()
