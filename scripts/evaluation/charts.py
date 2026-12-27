"""P1.12 — Biểu đồ SVG độc lập, dùng màu và phông chữ từ bộ token của SEMS."""

from __future__ import annotations

import os
import re
from pathlib import Path
from xml.etree import ElementTree as ET

TOKENS = Path(__file__).resolve().parents[2] / "public" / "css" / "tokens.css"


def value_of(raw, maximum):
    if raw in (None, "", "–"):
        return None
    text = str(raw).strip()
    value = float(text.removesuffix("%")) / (100 if text.endswith("%") else 1)
    if not 0 <= value <= maximum:
        raise ValueError(f"Chỉ số {raw} nằm ngoài thang điểm 0–{maximum}")
    return value


def chart(
    results: Path,
    key: str,
    title: str,
    columns: list[str],
    rows: list,
    note: str,
    *,
    maximum: float = 1,
    target: tuple[int, float] | None = None,
) -> str:
    """Mỗi dòng gồm tên, chú thích và các giá trị. Chỉ tạo hình khi có số đo."""
    data = [(name, detail, [value_of(v, maximum) for v in values]) for name, detail, values in rows]
    if not any(v is not None for _, _, values in data for v in values):
        return ""
    tokens = dict(re.findall(r"--ss-([\w-]+):\s*([^;]+);", TOKENS.read_text(encoding="utf-8")))
    # Một số trình đọc SVG chỉ xét phông đầu tiên. Ưu tiên phông hệ thống có sẵn trên Windows.
    fonts = [name.strip(" '") for name in tokens["font"].split(",")]
    if os.name == "nt" and "Segoe UI" in fonts:
        fonts.insert(0, fonts.pop(fonts.index("Segoe UI")))
    width, height = 1120, 192 + 82 * len(data)
    svg = ET.Element(
        "svg",
        xmlns="http://www.w3.org/2000/svg",
        viewBox=f"0 0 {width} {height}",
        width=str(width),
        height=str(height),
        role="img",
        **{"font-family": ", ".join(fonts), "aria-labelledby": "title description"},
    )
    ET.SubElement(svg, "title", id="title").text = title
    ET.SubElement(svg, "desc", id="description").text = note

    def rect(x, y, w, h, color):
        ET.SubElement(svg, "rect", x=str(x), y=str(y), width=str(w), height=str(h), fill=tokens[color])

    def text(x, y, content, size=16, color="ink", weight=400, limit=None):
        node = ET.SubElement(
            svg, "text", x=str(x), y=str(y), fill=tokens[color], **{"font-size": str(size), "font-weight": str(weight)}
        )
        node.text = content
        if limit and len(content) > limit:
            node.text = content[: limit - 1] + "…"
            ET.SubElement(node, "title").text = content

    rect(0, 0, width, height, "bg")
    rect(0, 0, width, 6, "primary")
    rect(32, 29, 74, 33, "ink")
    text(45, 52, key[:4].upper(), 18, "bg", 700)
    text(126, 55, title, 28, weight=700)
    rect(0, 86, width, 42, "bg-deep")
    text(32, 113, "Cấu hình", 16, "secondary", 600)
    gap = 790 // len(columns)
    for i, name in enumerate(columns):
        text(315 + gap * i, 113, name, 16, "secondary", 600)

    for j, (name, detail, values) in enumerate(data):
        top = 128 + 82 * j
        text(32, top + 34, name, 18, weight=600, limit=22)
        text(32, top + 59, detail, 15, "secondary", limit=29)
        for i, value in enumerate(values):
            x, bar = 315 + gap * i, gap - 28
            if value is None:
                text(x, top + 44, "–", 20)
                continue
            label = f"{value * 100:.2f}%" if maximum == 1 else f"{value:.4f}"
            text(x, top + 35, label.replace(".", ","), 20, weight=600)
            rect(x, top + 48, bar, 10, "surface-soft")
            rect(x, top + 48, round(bar * value / maximum, 2), 10, "primary")
            if target and i == target[0]:
                rect(x + round(bar * target[1] / maximum) - 1, top + 43, 3, 20, "ink")
        rect(32, top + 81, width - 64, 1, "border")
    text(32, height - 25, note, 16)
    path = results / "charts" / f"{key}.svg"
    path.parent.mkdir(parents=True, exist_ok=True)
    ET.ElementTree(svg).write(path, encoding="utf-8", xml_declaration=True)
    return f"\n![{title}](charts/{path.name})\n"
