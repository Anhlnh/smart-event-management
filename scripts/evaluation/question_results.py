"""P1.12 — đối chiếu tệp tổng hợp với từng câu AI02 và AI03 trước khi phân tích lỗi."""

from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path


def agrees(value: str, rows: list[dict], key: str) -> bool:
    if not rows:
        return value == "–"
    count = sum(row[key] == "1" for row in rows)
    # Node làm tròn đến 0,1 điểm phần trăm. Hàng lỗi vẫn nằm trong mẫu số.
    return value.endswith("%") and abs(float(value[:-1]) - 100 * count / len(rows)) <= 0.050001


def matches_agent(summary: dict, rows: list[dict], expected: dict) -> bool:
    tools = {}
    for r in rows:
        item = expected[r["id"]]
        wanted = item["expect"]["tool"]
        choices = wanted if isinstance(wanted, list) else [wanted]
        label = " / ".join(tool or "null" for tool in choices)
        if (
            "mode" in r
            or r["message"] != item["message"]
            or r["user"] != item["user"]
            or r["expected_tool"] != label
            or (r["tool_ok"], r["args_ok"]) not in {("0", "0"), ("1", "0"), ("1", "1")}
            or (r["error"] and r["tool_ok"] == "1")
        ):
            return False
        tool = tools.setdefault(label, {"n": 0, "ok": 0})
        tool["n"] += 1
        tool["ok"] += int(r["tool_ok"])
    answered = [r for r in rows if not r["error"]]
    return (
        len(rows) == summary["items"]
        and tools == summary["per_tool"]
        and summary["errors"] == len(rows) - len(answered)
        and agrees(summary["tool_accuracy"], rows, "tool_ok")
        and agrees(summary["tool_and_args_accuracy"], rows, "args_ok")
        and agrees(summary["tool_accuracy_answered"], answered, "tool_ok")
        and agrees(summary["tool_and_args_accuracy_answered"], answered, "args_ok")
    )


def matches_summary(name: str, summary: dict, rows: list[dict]) -> bool:
    dataset = Path(__file__).with_name("datasets") / f"{name}.json"
    expected = {item["id"]: item for item in json.loads(dataset.read_text(encoding="utf-8"))}
    if not rows or len({(r["id"], r.get("mode")) for r in rows}) != len(rows):
        return False
    if name == "agent":
        return matches_agent(summary, rows, expected)

    if {r["mode"] for r in rows} != set(summary["modes"]) or not summary["modes"].keys() <= {"cosine", "rerank"}:
        return False
    for r in rows:
        item = expected[r["id"]]
        outcome, unused = ("answer_ok", "refuse_ok") if item["found"] else ("refuse_ok", "answer_ok")
        if (
            "tool_ok" in r
            or r["question"] != item["question"]
            or r["expected_found"] != str(int(item["found"]))
            or r.get("run_signature") != summary.get("run_signature")
            or r[unused] != ""
            or r[outcome] not in {"0", "1"}
            or (r["error"] and r[outcome] == "1")
            or (not r["error"] and r["got_found"] not in {"0", "1"})
        ):
            return False
        if item["found"] and not r["error"]:
            checks = [r["got_found"], r["keys_ok"], r["source_ok"]]
            if r["retrieval_hit"] not in {"0", "1"} or not set(checks) <= {"0", "1"}:
                return False
            if (r[outcome] == "1") != all(value == "1" for value in checks):
                return False
        if not item["found"] and not r["error"] and r[outcome] == r["got_found"]:
            return False
    for mode, scores in summary["modes"].items():
        subset = [r for r in rows if r["mode"] == mode]
        pos = [r for r in subset if r["expected_found"] == "1"]
        neg = [r for r in subset if r["expected_found"] == "0"]
        if not (
            len(pos) == scores["answerable"]
            and len(neg) == scores["unanswerable"]
            and scores["errors"] == sum(bool(r["error"]) for r in subset)
            and agrees(scores["answer_accuracy"], pos, "answer_ok")
            and agrees(scores["citation_accuracy"], pos, "source_ok")
            and agrees(scores["retrieval_hit"], pos, "retrieval_hit")
            and agrees(scores["refuse_accuracy"], neg, "refuse_ok")
        ):
            return False
    return True


def issue(row: dict) -> str | None:
    """Mỗi lượt chỉ thuộc một nhóm. Không đưa tin nhắn, phản hồi hay thông báo lỗi vào báo cáo."""
    if row["error"]:
        return "Lỗi khi chạy"
    if "tool_ok" in row:
        if row["tool_ok"] == "0":
            return "Chọn sai công cụ đầu tiên"
        return "Đúng công cụ nhưng sai tham số" if row["args_ok"] == "0" else None
    if row["expected_found"] == "0":
        return "Trả lời câu ngoài tài liệu" if row["refuse_ok"] == "0" else None
    if row["answer_ok"] == "1":
        return None
    if row["retrieval_hit"] == "0":
        return "Không lấy được đúng nguồn"
    if row["got_found"] == "0":
        return "Từ chối dù đã lấy được nguồn"
    if row["source_ok"] == "0":
        return "Không trích đúng tài liệu hoặc trang"
    return "Không khớp đủ từ khóa đáp án"


def issue_rows(rows: list[dict]) -> list[list]:
    groups = defaultdict(list)
    for row in rows:
        label = issue(row)
        if label:
            groups[row.get("mode", "AI02"), label].append(row["id"])
    return [
        [mode, label, len(ids), ", ".join(sorted(ids)[:5]) + ("…" if len(ids) > 5 else "")]
        for (mode, label), ids in sorted(groups.items())
    ]


def paired_counts(rows: list[dict]) -> list[list]:
    """So đúng cùng câu hỏi giữa hai chế độ. Không lấy giao hai tập thiếu khác nhau."""
    groups = {mode: {r["id"]: r for r in rows if r["mode"] == mode} for mode in ("rerank", "cosine")}
    if not groups["rerank"] or groups["rerank"].keys() != groups["cosine"].keys():
        return []
    out = []
    for flag, label, key in [("1", "Có đáp án", "answer_ok"), ("0", "Ngoài tài liệu", "refuse_ok")]:
        pairs = [(r[key], groups["cosine"][i][key]) for i, r in groups["rerank"].items() if r["expected_found"] == flag]
        if pairs:
            out.append(
                [label, len(pairs), *(pairs.count(pair) for pair in [("1", "1"), ("1", "0"), ("0", "1"), ("0", "0")])]
            )
    return out
