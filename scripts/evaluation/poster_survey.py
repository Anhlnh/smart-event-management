"""P1.12 — tạo bản xem trực tiếp và in PDF để chấm cùng bộ ảnh AI04, không kèm điểm máy."""

from __future__ import annotations

import argparse
import hashlib
from html import escape
from pathlib import Path

import clip_score

STYLES = {"modern": "Hiện đại", "minimal": "Tối giản", "vibrant": "Sôi động", "academic": "Học thuật"}


def generate(label: str) -> Path:
    clip_score.validate_label(label)
    items = clip_score.load_prompts()
    prompts = {item["id"]: item["clip_text"] for item in items}
    valid, errors = clip_score.batches(label, prompts)
    if errors:
        raise ValueError(f"Chưa thể tạo khảo sát. Kiểm tra các lượt {', '.join(errors)}")

    directory = clip_score.RESULTS / "posters" / label
    digest = hashlib.sha256()
    pages = []
    for i, (item, (key, _, files, _)) in enumerate(zip(items, valid, strict=True), 1):
        title = escape(item["title"])
        detail = escape(item["description"])
        style = STYLES[item["style"]]
        color = escape(item["color"])
        digest.update(f"{key}\n{title}\n{detail}\n{style}\n{color}\n".encode())
        images = []
        for k, name in enumerate(files, 1):
            # Tên tệp đã được đối chiếu với p01_1.png … p20_4.png trong clip_score.batches.
            digest.update(hashlib.sha256((directory / name).read_bytes()).digest())
            images.append(f'<img src="{name}" alt="{title} · Phương án {k}" width="1024" height="576">')
        pages.append(
            f"<section><header><b>SEMS &nbsp; / &nbsp; {i:02} trên {len(items)}</b>"
            f"<span>{style} · {color}</span></header><h2>{title}</h2><p>{detail}</p>"
            f'<div class="pictures">{"".join(images)}</div></section>'
        )

    code = digest.hexdigest()[:10].upper()
    # Trang in nằm cạnh PNG gốc. Chỉ chia sẻ PDF, không chuyển thư mục chứa phiếu cho người tham gia.
    output = directory / "survey.html"
    output.write_text(
        f"""<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SEMS · Khảo sát ảnh bìa · {code}</title>
<link rel="stylesheet" href="../../../../../public/css/tokens.css">
<link rel="stylesheet" href="../../../poster_survey.css">
</head>
<body><main>
<section class="intro">
<header><b>SEMS &nbsp; / &nbsp; Khảo sát ảnh bìa</b><span>Bộ {code}</span></header>
<h1>Ảnh có phù hợp với sự kiện?</h1>
<p>Xem 20 mô tả và bốn phương án cho mỗi mô tả. Sau khi xem hết, hãy chấm
<strong>một lần cho cả bộ ảnh</strong> theo ba tiêu chí dưới đây, theo đúng thứ tự.</p>
<ol>
<li><strong>Đúng chủ đề</strong> · Ảnh thể hiện đúng nội dung, bối cảnh và phong cách yêu cầu đến mức nào?</li>
<li><strong>Thẩm mỹ</strong> · Bố cục, ánh sáng, màu sắc và chi tiết hình ảnh hài hòa đến mức nào?</li>
<li><strong>Dùng làm bìa</strong> · Ảnh phù hợp để đặt tên và thời gian sự kiện lên trên đến mức nào?</li>
</ol>
<p>Chọn một số nguyên cho mỗi tiêu chí, từ 1 (rất kém), 2 (kém), 3 (trung bình),
4 (tốt) đến 5 (rất tốt). Việc tham gia là tự nguyện.</p>
<p class="answer">Bộ {code} &nbsp; · &nbsp; Chủ đề ___ / 5 &nbsp; · &nbsp; Thẩm mỹ ___ / 5
&nbsp; · &nbsp; Dùng làm bìa ___ / 5</p>
<p>Gửi mã bộ và ba điểm cho người tổ chức khảo sát. Mỗi người gửi một lần.
Không ghi tên, email hoặc mã sinh viên. Chỉ kết quả tổng hợp được đưa vào báo cáo.</p>
</section>
{"".join(pages)}
</main></body></html>""",
        encoding="utf-8",
    )
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--label", default="base")
    args = parser.parse_args()
    try:
        print(generate(args.label))
    except (ValueError, OSError) as error:
        parser.error(str(error))
