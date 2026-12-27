"""P1.12 — Gộp kết quả trong scripts/evaluation/results/ thành results/summary.md (5 bảng cho báo cáo).

    python scripts/evaluation/summarize.py

Bảng nào chưa có file kết quả thì ghi "chưa chạy".
"""

from __future__ import annotations

import csv
import json
from datetime import datetime
from pathlib import Path

from charts import chart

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
            r.get("p95_ms") or "–",
            r.get("over_1500ms") or "–",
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


def sentiment_names(row: dict) -> tuple[str, str]:
    model = row["system"]
    test = row["test"]
    return (
        "TF-IDF + LR" if model == "tfidf_lr" else model,
        {"uit_vsfc": "UIT-VSFC", "sems_events": "Sự kiện SEMS"}.get(test, test),
    )


def sentiment_details(sent: list[dict]) -> str:
    """Chỉ ghép bảng theo lớp với lần đo có cùng số câu và số dự đoán đúng."""
    names = {"negative": "Tiêu cực", "neutral": "Trung tính", "positive": "Tích cực"}
    classes = read_csv("sentiment_classes.csv")
    confusion = read_json("sentiment_confusion.json")
    labels = confusion.get("labels", [])
    groups, mistakes = [], []
    for row in sent:
        system, test = row["system"], row["test"]
        subset = {r["label"]: r for r in classes if r["system"] == system and r["test"] == test}
        matrix = confusion.get("matrices", {}).get(f"{system}/{test}")
        if set(subset) != set(names) or set(labels) != set(names) or not matrix:
            continue
        if len(labels) != 3 or len(matrix) != 3 or any(len(line) != 3 for line in matrix):
            continue
        n = int(row["n"])
        if not n or n != sum(map(sum, matrix)):
            continue
        if any(
            int(subset[label]["support"]) != sum(matrix[i])
            or int(subset[label]["predicted"]) != sum(r[i] for r in matrix)
            or int(subset[label]["correct"]) != matrix[i][i]
            for i, label in enumerate(labels)
        ):
            continue
        if round(sum(matrix[i][i] for i in range(len(labels))) / n, 4) != float(row["accuracy"]):
            continue
        groups.append((*sentiment_names(row), [subset[label]["f1"] for label in names]))
        count, i, j = max((count, i, j) for i, r in enumerate(matrix) for j, count in enumerate(r) if i != j)
        if count:
            mistakes.append([*sentiment_names(row), names[labels[i]], names[labels[j]], f"{count}/{sum(matrix[i])}"])
    output = chart(
        RESULTS,
        "ai05-classes",
        "F1 theo từng nhãn cảm xúc",
        list(names.values()),
        groups,
        "F1 kết hợp độ chính xác và độ bao phủ của từng nhãn. Điểm càng cao càng tốt.",
    )
    if mistakes:
        output += "\n**Cặp nhãn bị nhầm nhiều nhất theo số câu**\n\n"
        output += table(["Hệ thống", "Tập test", "Nhãn thật", "Dự đoán", "Số câu nhầm / số câu có nhãn thật"], mistakes)
    return output


def main() -> None:
    parts = [f"# Kết quả đánh giá AI của SEMS\n\nTạo lúc {datetime.now():%H:%M %d/%m/%Y}.\n"]

    search = search_rows()
    parts.append("## AI01 — Tìm kiếm ngữ nghĩa\n")
    parts.append(
        table(
            [
                "Lần chạy",
                "Số truy vấn",
                "Chế độ",
                "Recall@5",
                "Recall@10",
                "MRR@10",
                "nDCG@10",
                "ms/truy vấn",
                "p95 (ms)",
                "Số câu trên 1.500 ms",
            ],
            search,
        )
        if search
        else "_chưa chạy_"
    )

    parts.append(
        chart(
            RESULTS,
            "ai01",
            "Chất lượng tìm kiếm",
            ["Recall@5", "Recall@10", "MRR@10", "nDCG@10"],
            [(r[0], f"{r[2]} · {r[1]} câu", r[3:7]) for r in search],
            "Các chỉ số được quy đổi sang phần trăm. Chỉ so sánh những lần đo dùng cùng bộ truy vấn và kho tài liệu.",
        )
    )

    agent = read_json("agent_summary.json")
    parts.append("\n## AI02 — Agent hỏi đáp\n")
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
        parts.append(
            chart(
                RESULTS,
                "ai02",
                "Lựa chọn hàm của trợ lý",
                ["Đúng hàm", "Đúng hàm và tham số"],
                [
                    (
                        str(agent.get("model") or "Chưa rõ mô hình"),
                        f"{agent.get('items', '–')} câu · {agent['errors']} lỗi",
                        [agent["tool_accuracy"], agent["tool_and_args_accuracy"]],
                    )
                ],
                "Vạch đậm đánh dấu mục tiêu chọn đúng hàm 85% trên bộ 40 câu. Lượt lỗi vẫn nằm trong mẫu số.",
                target=(0, 0.85),
            )
        )
    else:
        parts.append("_chưa chạy_")

    rag = read_json("rag_summary.json")
    parts.append("\n## AI03 — Trợ lý tài liệu\n")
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
        parts.append(
            chart(
                RESULTS,
                "ai03",
                "Trả lời theo tài liệu",
                ["Truy hồi", "Trả lời đúng", "Trích nguồn", "Từ chối đúng"],
                [
                    (
                        m,
                        f"{v.get('answerable', '–')} có / {v.get('unanswerable', '–')} ngoài tài liệu",
                        [v["retrieval_hit"], v["answer_accuracy"], v["citation_accuracy"], v["refuse_accuracy"]],
                    )
                    for m, v in rag["modes"].items()
                ],
                "Vạch đậm là mốc 80% trả lời đúng kèm nguồn. Tỉ lệ từ chối tính riêng cho câu ngoài tài liệu.",
                target=(1, 0.8),
            )
        )
    else:
        parts.append("_chưa chạy_")

    poster = read_json("poster_summary.json")
    parts.append("\n## AI04 — Sinh poster\n")
    if poster:
        for label in list(poster["labels"]):
            run = RESULTS / f"poster_{label}.csv"
            if run.exists() and run.stat().st_mtime_ns > (RESULTS / "poster_summary.json").stat().st_mtime_ns:
                del poster["labels"][label]
                parts.append(f"\nLần sinh `{label}` mới hơn điểm đã lưu. Hãy chạy lại clip_score.py.\n")
    if poster.get("labels"):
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
        parts.append(
            chart(
                RESULTS,
                "ai04",
                "Độ phù hợp của poster",
                ["CLIPScore trung bình", "Trung bình ảnh tốt nhất"],
                [
                    (k, f"{v['images']} ảnh", [v["clip_score_mean"], v["clip_score_best_per_prompt"]])
                    for k, v in poster["labels"].items()
                    if v.get("clip_target_met") is not None
                ],
                "Thang CLIPScore từ 0 đến 2,5. Vạch đậm đánh dấu mục tiêu 0,28 cho trung bình cả 80 ảnh.",
                maximum=2.5,
                target=(0, 0.28),
            )
        )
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

    parts.append(
        chart(
            RESULTS,
            "ai05",
            "Phân loại cảm xúc",
            ["Độ chính xác", "Macro-F1"],
            [(*sentiment_names(r), [r["accuracy"], r["macro_f1"]]) for r in sent],
            "Vạch đậm đánh dấu mục tiêu Macro-F1 từ 80%. Mỗi nhãn có trọng số như nhau trong Macro-F1.",
            target=(1, 0.8),
        )
    )
    if sent:
        parts.append(sentiment_details(sent))
    RESULTS.mkdir(exist_ok=True)
    (RESULTS / "summary.md").write_text("\n".join(parts) + "\n", encoding="utf-8")
    print((RESULTS / "summary.md").read_text(encoding="utf-8"))


if __name__ == "__main__":
    main()
