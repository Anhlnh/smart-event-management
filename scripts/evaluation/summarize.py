"""P1.12 — Gộp kết quả trong scripts/evaluation/results/ thành results/summary.md (5 bảng cho báo cáo).

    python scripts/evaluation/summarize.py

Bảng nào chưa có file kết quả thì ghi "chưa chạy".
"""

from __future__ import annotations

import csv
import hashlib
import json
import math
import re
from collections import Counter
from datetime import datetime
from pathlib import Path
from statistics import fmean

from charts import chart
from clip_score import load_prompts
from eval_search import metrics
from question_results import issue_rows, matches_summary, paired_counts

RESULTS = Path(__file__).resolve().parent / "results"


def read_csv(name: str) -> list[dict]:
    p = RESULTS / name
    if not p.exists():
        return []
    with p.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def read_json(name: str) -> dict:
    p = RESULTS / name
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


def table(headers: list[str], rows: list[list]) -> str:
    out = ["| " + " | ".join(headers) + " |", "|" + "|".join(" --- " for _ in headers) + "|"]
    out += ["| " + " | ".join(str(c) for c in r) + " |" for r in rows]
    return "\n".join(out)


def question_run(name: str) -> tuple[dict, list[dict], str]:
    """Có thể đọc tệp tổng hợp cũ đứng riêng. Khi có CSV, chỉ báo cáo số liệu đã đối chiếu."""
    detail = RESULTS / f"{name}.csv"
    result = RESULTS / f"{name}_summary.json"
    warning = (
        f"Chưa thể tổng hợp `{name}.csv`. Lần đo còn dở hoặc tệp kết quả không khớp. "
        "Kiểm tra cấu hình và hoàn tất bộ thử trước khi dùng điểm."
    )
    try:
        summary = read_json(result.name)
        if not detail.exists():
            return summary, [], "Thiếu CSV để đối chiếu từng câu." if summary else "_chưa chạy_"
        if not summary or detail.stat().st_mtime_ns > result.stat().st_mtime_ns:
            return {}, [], warning
        rows = read_csv(detail.name)
        if matches_summary(name, summary, rows):
            return summary, rows, ""
    except (KeyError, ValueError, TypeError, AttributeError, csv.Error):
        return {}, [], warning
    return {}, [], warning


def issues(rows: list[dict]) -> str:
    mistakes = issue_rows(rows)
    if mistakes:
        return "\n" + table(["Chế độ", "Lỗi đầu tiên mỗi lượt", "Số lượt", "Ví dụ theo mã câu"], mistakes)
    return "\nKhông có lượt mất điểm theo bộ chấm tự động." if rows else ""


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


def search_changes() -> str:
    """Đối chiếu xếp hạng của từng câu với kết quả hybrid cùng lần chạy."""
    dataset = (Path(__file__).with_name("datasets") / "search.json").read_bytes()
    digest = hashlib.sha256(dataset).hexdigest()
    items = json.loads(dataset.decode("utf-8-sig"))
    n = len(items)
    changes = []
    for path in sorted((RESULTS / "search_runs" / "details").glob("*.json")):
        try:
            detail = json.loads(path.read_text(encoding="utf-8"))
            if not n or detail["dataset_sha256"] != digest:
                continue
            totals = read_csv(f"search_runs/{path.stem}.csv")
            by_mode = {}
            for mode in ("hybrid", "hybrid_rerank"):
                rows = [r for r in detail["queries"] if r["mode"] == mode]
                rows.sort(key=lambda r: r["number"])
                if [r["number"] for r in rows] != list(range(1, n + 1)):
                    break
                points = [metrics(r["ids"], set(it["relevant"]))["ndcg@10"] for it, r in zip(items, rows, strict=True)]
                scores = [float(t["ndcg@10"]) for t in totals if t["mode"] == mode and int(t["queries"]) == n]
                if scores != [round(sum(points) / n, 4)]:
                    break
                by_mode[mode] = points
            if len(by_mode) != 2:
                continue
            delta = [a - b for a, b in zip(by_mode["hybrid_rerank"], by_mode["hybrid"], strict=True)]
            losses = sorted((diff, i) for i, diff in enumerate(delta, 1) if diff < 0)
            examples = ", ".join(str(i) for _, i in losses[:3]) or "–"
            changes.append([path.stem, sum(d > 0 for d in delta), len(losses), delta.count(0), examples])
        except (KeyError, ValueError, TypeError, csv.Error):
            continue
    if not changes:
        return ""
    return (
        "\n**Thay đổi nDCG@10 khi xếp hạng lại so với hybrid trên cùng bộ truy vấn**\n\n"
        + table(["Lần chạy", "Tăng", "Giảm", "Giữ nguyên", "Số thứ tự câu giảm nhiều nhất"], changes)
        + "\n\nĐối chiếu tối đa ba câu giảm nhiều nhất theo thứ tự đánh số từ 1 trong `search.json`."
    )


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


def poster_cases(label: str, run: dict) -> list[list]:
    """Chọn ca cần xem lại từ điểm từng ảnh, không dùng ảnh tốt nhất để đại diện cho cả lượt."""
    if run.get("errors") != {} or run.get("images") != 80 or run.get("prompts") != 20:
        return []
    name = f"poster_{label}_clip.csv"
    if not (RESULTS / name).is_file():
        return []
    scores = {}
    for row in read_csv(name):
        key = row["id"], row["image"]
        value = float(row["clip_score"])
        if key in scores or not 0 <= value <= 2.5:
            raise ValueError("Trùng ảnh hoặc điểm nằm ngoài thang CLIP")
        scores[key] = value
    if len(scores) != 80:
        raise ValueError("Thiếu hoặc thừa điểm ảnh")
    groups = []
    for item in load_prompts():
        key = item["id"]
        values = [scores[key, f"{key}_{k}.png"] for k in range(1, 5)]
        groups.append((fmean(values), key, min(values), max(values)))
    # CSV từng ảnh và JSON tổng hợp đều làm tròn độc lập đến bốn chữ số thập phân.
    for metric, mean in [
        ("clip_score_mean", fmean(scores.values())),
        ("clip_score_best_per_prompt", fmean(row[3] for row in groups)),
    ]:
        if not math.isclose(mean, float(run[metric]), abs_tol=0.000100001):
            raise ValueError("Điểm từng ảnh không khớp kết quả tổng hợp")
    return [[label, key, f"{mean:.4f}", f"{low:.4f}", f"{high:.4f}"] for mean, key, low, high in sorted(groups)[:3]]


def poster_survey(label: str, run: dict) -> list:
    """Một phiếu ẩn danh cho một người trên cùng bộ ảnh. Không xuất mã người chấm."""

    def pending(reason, n="–"):
        return [label, n, "–", "–", "–", "–", reason]

    if run.get("errors") != {} or run.get("images") != 80 or run.get("prompts") != 20:
        return pending("Chưa đủ ảnh")
    path = RESULTS / "posters" / label / "survey.csv"
    if not path.is_file():
        return pending("Chưa có phiếu")
    batch = RESULTS / f"poster_{label}.csv"
    if not batch.is_file() or path.stat().st_mtime_ns < batch.stat().st_mtime_ns:
        return pending("Cần đối chiếu lại bộ ảnh")
    codes = set()
    totals = [0, 0, 0]
    try:
        with path.open(encoding="utf-8-sig", newline="") as f:
            reader = csv.reader(f, strict=True)
            if next(reader, None) != ["respondent_id", "topic", "aesthetics", "cover"]:
                return pending("Sai tiêu đề CSV")
            for row in reader:
                if len(row) != 4 or any(v.strip() not in {"1", "2", "3", "4", "5"} for v in row[1:]):
                    return pending("Kiểm tra điểm 1–5")
                code = row[0].strip().casefold()
                if not code or code in codes:
                    return pending("Mã người chấm thiếu hoặc trùng")
                codes.add(code)
                for i, value in enumerate(row[1:]):
                    totals[i] += int(value)
    except (csv.Error, UnicodeError):
        return pending("Không đọc được CSV")
    n = len(codes)
    if n < 10:
        return pending("Chưa đủ 10 người", n)
    mean = sum(totals) / (3 * n)
    return [label, n, *(f"{t / n:.2f}" for t in totals), f"{mean:.2f}", "Đạt" if mean >= 3.5 else "Chưa đạt"]


def sentiment_names(row: dict) -> tuple[str, str]:
    model = row["system"]
    test = row["test"]
    return (
        "TF-IDF + LR" if model == "tfidf_lr" else model,
        {"uit_vsfc": "UIT-VSFC", "sems_events": "Sự kiện SEMS"}.get(test, test),
    )


def sentiment_pairs(rows: list[dict], confusion: dict) -> str:
    """So từng câu với TF-IDF, không suy ra số câu sửa đúng từ chênh lệch accuracy."""
    if not any(r["system"] != "tfidf_lr" for r in rows):
        return ""
    path = RESULTS / "sentiment_predictions.csv"
    warning = "\nChưa đối chiếu được từng câu AI05. Chạy lại eval_sentiment.py với tất cả mô hình cùng lúc."
    if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != confusion.get("predictions_sha256"):
        return warning
    labels = confusion["labels"]
    runs = {(r["system"], r["test"]): {} for r in rows}
    if len(runs) != len(rows):
        return warning
    try:
        for item in read_csv(path.name):
            run = runs[item["system"], item["test"]]
            idx = int(item["sample"])
            if idx in run:
                return warning
            run[idx] = (labels.index(item["gold"]), labels.index(item["predicted"]))
        for r in rows:
            system, test = r["system"], r["test"]
            run = runs[system, test]
            if run.keys() != set(range(1, int(r["n"]) + 1)):
                return warning
            matrix = [[0 for _ in labels] for _ in labels]
            for gold, guess in run.values():
                matrix[gold][guess] += 1
            if matrix != confusion["matrices"][f"{system}/{test}"]:
                return warning
    except (KeyError, TypeError, ValueError, csv.Error):
        return warning

    pairs = []
    for r in rows:
        if r["system"] == "tfidf_lr":
            continue
        base = runs.get(("tfidf_lr", r["test"]), {})
        other = runs[r["system"], r["test"]]
        if base.keys() != other.keys() or any(gold != other[i][0] for i, (gold, _) in base.items()):
            return warning
        outcomes = Counter()
        regressions = []
        for i, (gold, guess) in sorted(base.items()):
            old_ok = guess == gold
            new_ok = other[i][1] == gold
            outcomes[old_ok, new_ok] += 1
            if old_ok and not new_ok:
                regressions.append(str(i))
        pairs.append(
            [
                *sentiment_names(r),
                outcomes[True, True],
                outcomes[False, True],
                outcomes[True, False],
                outcomes[False, False],
                ", ".join(regressions[:3]) or "–",
            ]
        )
    return "\n\n**So sánh trên cùng câu với TF-IDF + LR**\n\n" + table(
        ["Mô hình", "Tập test", "Cả hai đúng", "Sửa đúng", "Sai thêm", "Cả hai sai", "Ví dụ sai thêm (STT từ 1)"],
        pairs,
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
        records = [r for r in classes if r["system"] == system and r["test"] == test]
        subset = {r["label"]: r for r in records}
        matrix = confusion.get("matrices", {}).get(f"{system}/{test}")
        if set(subset) != set(names) or set(labels) != set(names) or not matrix:
            continue
        if len(records) != 3 or len(labels) != 3 or len(matrix) != 3 or any(len(line) != 3 for line in matrix):
            continue
        if any(type(x) is not int or x < 0 for line in matrix for x in line):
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
        f1 = []
        for i in range(3):
            total = sum(matrix[i]) + sum(r[i] for r in matrix)
            f1.append(2 * matrix[i][i] / total if total else 0.0)
        if any(round(value, 4) != float(subset[label]["f1"]) for label, value in zip(labels, f1, strict=True)):
            continue
        if "macro_f1" in row and round(sum(f1) / 3, 4) != float(row["macro_f1"]):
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
    if len(groups) == len(sent):
        output += sentiment_pairs(sent, confusion)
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

    if search:
        parts.append(search_changes())
    agent, agent_rows, notice = question_run("agent")
    parts.append("\n## AI02 — Agent hỏi đáp\n")
    if notice:
        parts.append(notice)
    if agent:
        parts.append(
            f"Mô hình cấu hình `{agent.get('model') or 'chưa rõ'}` · {agent.get('items', '–')}/40 câu "
            f"· {agent['errors']} lượt còn lỗi. Kiểm tra `ai_logs` để xác nhận mô hình dự phòng.\n"
        )
        if agent_rows:
            correct = sum(r["tool_ok"] == "1" for r in agent_rows)
            verdict = "Chưa đủ 40 câu"
            if len(agent_rows) == 40:
                verdict = "Đạt" if correct >= 34 else "Chưa đạt"
            parts.append(f"{verdict} · chọn đúng hàm ở {correct}/{len(agent_rows)} câu. Mục tiêu từ 34/40.\n")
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
        parts.append(issues(agent_rows))
        parts.append("\nChỉ chấm lần chọn công cụ đầu tiên. Cần đọc thêm câu trả lời cuối để kiểm tra nội dung.")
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
    rag, rag_rows, notice = question_run("rag")
    parts.append("\n## AI03 — Trợ lý tài liệu\n")
    if notice:
        parts.append(notice)
    if rag:
        if "min_score" in rag and "rerank" in rag["modes"]:
            parts.append(f"Ngưỡng rerank của lần đo là {rag['min_score']}. Chế độ cosine không dùng ngưỡng này.\n")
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
        if rag_rows:
            coverage = []
            for mode, score in rag["modes"].items():
                pos, neg = score["answerable"], score["unanswerable"]
                right = sum(r["answer_ok"] == "1" for r in rag_rows if r["mode"] == mode)
                rejected = sum(r["refuse_ok"] == "1" for r in rag_rows if r["mode"] == mode)
                verdict = "Chưa đủ bộ"
                if (pos, neg) == (35, 6):
                    verdict = "Đạt" if right >= 28 and rejected >= 5 else "Chưa đạt"
                coverage.append([mode, f"{right}/{pos}" if pos else "–", f"{rejected}/{neg}" if neg else "–", verdict])
            parts.append("\n" + table(["Chế độ", "Đúng kèm nguồn", "Từ chối đúng", "Mốc 80% mỗi nhóm"], coverage))
            parts.append(issues(rag_rows))
            pairs = paired_counts(rag_rows)
            if pairs:
                parts.append(
                    "\n"
                    + table(
                        ["Nhóm", "Số cặp", "Cả hai đúng", "Chỉ rerank đúng", "Chỉ cosine đúng", "Cả hai mất điểm"],
                        pairs,
                    )
                )
            else:
                parts.append("\nChưa so sánh theo cặp vì hai chế độ chưa có cùng bộ câu hỏi.")
            parts.append(
                "\nMỗi lượt lỗi tính 0 điểm. Đọc lại câu phủ định và câu dùng từ đồng nghĩa vì bộ chấm so từ khóa. "
                "Mốc 4/5 trong đặc tả tương ứng ít nhất 5/6 câu ngoài tài liệu trong bộ hiện tại."
            )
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
    poster = read_json("poster_summary.json")
    parts.append("\n## AI04 — Sinh poster\n")
    cases = []
    if poster:
        for label in list(poster["labels"]):
            if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", label):
                del poster["labels"][label]
                parts.append("\nBỏ qua nhãn bộ ảnh không hợp lệ.")
                continue
            run = RESULTS / f"poster_{label}.csv"
            if run.exists() and run.stat().st_mtime_ns > (RESULTS / "poster_summary.json").stat().st_mtime_ns:
                del poster["labels"][label]
                parts.append(f"\nLần sinh `{label}` mới hơn điểm đã lưu. Hãy chạy lại clip_score.py.\n")
                continue
            try:
                cases.extend(poster_cases(label, poster["labels"][label]))
            except (KeyError, TypeError, ValueError, csv.Error):
                del poster["labels"][label]
                parts.append(f"\nĐiểm từng ảnh của {label} chưa khớp. Hãy chạy lại clip_score.py.\n")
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
        if cases:
            parts.append("\n**Ba mô tả có điểm trung bình thấp nhất mỗi bộ**\n")
            parts.append(table(["Cấu hình", "Mã mô tả", "TB 4 ảnh", "Thấp nhất", "Cao nhất"], cases))
            parts.append("\nXem lại cả bốn ảnh của từng mã. Điểm thấp chỉ gợi ý nơi cần kiểm tra bằng mắt.")
        parts.append("\n**Khảo sát poster** · Mỗi người chấm ba tiêu chí từ 1 đến 5.\n")
        parts.append(
            table(
                ["Cấu hình", "Số người", "Chủ đề", "Thẩm mỹ", "Dùng làm bìa", "TB", "Mốc 3,5/5"],
                [poster_survey(k, v) for k, v in poster["labels"].items()],
            )
        )
        parts.append("\nCần ít nhất 10 người cho mỗi bộ ảnh. Xác nhận riêng GPU T4 khi đối chiếu thời gian.")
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
        parts.append(
            "_chưa chạy_ · Chưa có bộ ảnh đã chấm CLIP để tổng hợp. Cần kiểm tra riêng thời gian trên T4 và khảo sát."
        )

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
        if all(r["system"] == "tfidf_lr" for r in sent):
            parts.append("Mới có mô hình so sánh TF-IDF + LR. Chưa có điểm của mô hình nhóm tinh chỉnh.\n")
        parts.append(sentiment_details(sent))
    RESULTS.mkdir(exist_ok=True)
    (RESULTS / "summary.md").write_text("\n".join(parts) + "\n", encoding="utf-8")
    print((RESULTS / "summary.md").read_text(encoding="utf-8"))


if __name__ == "__main__":
    main()
