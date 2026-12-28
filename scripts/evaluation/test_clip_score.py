"""P1.10 — kiểm tra thống kê AI04 ngoại tuyến, không tải trọng số."""

import csv
import json

import clip_score
import poster_survey
import pytest
import summarize


@pytest.fixture
def run(tmp_path, monkeypatch):
    monkeypatch.setattr(clip_score, "RESULTS", tmp_path)
    prompts = json.loads((clip_score.HERE / "datasets" / "poster_prompts.json").read_text(encoding="utf-8"))
    rows = [
        {
            "id": p["id"],
            "label": "base",
            "clip_text": p["clip_text"],
            "images": "|".join(f"{p['id']}_{i}.png" for i in range(1, 5)),
            "seconds_total": "20.000",
            "error": "",
        }
        for p in prompts
    ]

    def execute():
        with (tmp_path / "poster_base.csv").open("w", newline="", encoding="utf-8-sig") as file:
            writer = csv.DictWriter(file, fieldnames=list(rows[0]))
            writer.writeheader()
            writer.writerows(rows)
        clip_score.main([])
        return json.loads((tmp_path / "poster_summary.json").read_text(encoding="utf-8"))["labels"]["base"]

    monkeypatch.setattr(clip_score, "check_image", lambda path: None)
    monkeypatch.setattr(clip_score, "load_scorer", lambda name: pytest.fail("Không tải CLIP khi thiếu ảnh"))
    return rows, execute


def test_full_set_uses_mean_before_rounding(run, monkeypatch):
    rows, execute = run
    rows[0]["seconds_total"] = "20.001"
    monkeypatch.setattr(clip_score, "load_scorer", lambda name: lambda path, text: 0.27996)
    result = execute()
    assert result["images"] == 80
    assert result["within_20s"] == 19
    assert result["clip_score_mean"] == 0.28
    assert result["clip_target_met"] is False
    assert summarize.poster_row("base", result)[-1] == "Chưa đạt"


def test_poster_cases_use_all_four_scores_and_reject_mixed_runs(run, monkeypatch, tmp_path):
    _, execute = run
    monkeypatch.setattr(summarize, "RESULTS", tmp_path)

    def score(path, text):
        if path.name.startswith("p04_"):
            return 0.9 if path.name.endswith("_4.png") else 0.1
        return 0.35 if path.name.startswith("p07_") else 0.7

    monkeypatch.setattr(clip_score, "load_scorer", lambda name: score)
    result = execute()
    cases = summarize.poster_cases("base", result)
    assert cases[0] == ["base", "p04", "0.3000", "0.1000", "0.9000"]
    assert [row[1] for row in cases] == ["p04", "p07", "p01"]
    assert not summarize.poster_cases("base", {**result, "images": 79})
    path = tmp_path / "poster_base_clip.csv"
    csv_data = path.read_text(encoding="utf-8")
    for old, new in [("p07_1.png", "p07_2.png"), ("p07_1.png", "p07_5.png"), ("0.35", "nan"), ("0.35", "0.72")]:
        path.write_text(csv_data.replace(old, new), encoding="utf-8")
        summarize.main()
        report = (tmp_path / "summary.md").read_text(encoding="utf-8")
        assert "Điểm từng ảnh của base chưa khớp" in report
        assert "charts/ai04.svg" not in report and "p04" not in report


def test_incomplete_generation_skips_scoring(run, monkeypatch):
    rows, execute = run
    rows.pop()
    rows[0]["images"] = "p01_1.png|" * 3 + "p01_1.png"
    rows[1]["seconds_total"] = "nan"
    rows[2]["clip_text"] = "khác câu gốc"
    rows[3]["error"] = "Lỗi sinh"

    def check(path):
        if path.name == "p05_1.png":
            raise OSError("Chưa đọc được PNG")

    monkeypatch.setattr(clip_score, "check_image", check)
    result = execute()
    assert set(result["errors"]) == {"p01", "p02", "p03", "p04", "p05", "p20"}
    assert result["images"] == 56
    assert result["clip_score_mean"] is None
    assert result["clip_target_met"] is None
    assert summarize.poster_row("base", result)[-1] == "Chưa đủ ảnh"


def test_legacy_csv_with_only_failed_requests(run):
    rows, execute = run
    for row in rows:
        row.pop("images")
        row.pop("seconds_total")
        row["error"] = "AI_UNAVAILABLE"
    result = execute()
    assert result["images"] == result["within_20s"] == 0
    assert len(result["errors"]) == 20
    assert result["seconds_per_image"] is None
    assert summarize.poster_row("base", {"images": 80})[-1] == "Chưa xác minh"


def test_duplicate_id_rejected(run):
    rows, execute = run
    rows.append(rows[0])
    with pytest.raises(ValueError, match="lặp lại"):
        execute()


def test_printable_survey_uses_the_complete_batch_without_ratings(run, tmp_path, monkeypatch):
    rows, execute = run
    monkeypatch.setattr(clip_score, "load_scorer", lambda name: lambda path, text: 0.4831)
    execute()
    folder = tmp_path / "posters" / "base"
    folder.mkdir(parents=True)
    for row in rows:
        for name in row["images"].split("|"):
            (folder / name).write_bytes(name.encode())
    survey = folder / "survey.csv"
    survey.write_text("Không sửa phiếu đã thu", encoding="utf-8")
    prompts = clip_score.load_prompts()
    prompts[0]["title"] = '<b>Tiêu đề & "mô tả"</b>'
    monkeypatch.setattr(clip_score, "load_prompts", lambda: prompts)
    html = poster_survey.generate("base").read_text(encoding="utf-8")
    assert html.count("<img ") == 80 and html.count("<h2>") == 20
    assert "0.4831" not in html and "Không sửa phiếu" not in html
    assert html.index("p01_1.png") < html.index("p20_4.png")
    assert "&lt;b&gt;Tiêu đề &amp;" in html and "<script" not in html
    (folder / "p01_1.png").write_bytes(b"another batch")
    assert poster_survey.generate("base").read_text(encoding="utf-8") != html
    assert survey.read_text(encoding="utf-8") == "Không sửa phiếu đã thu"
    rows[0]["error"] = "Lỗi sinh"
    execute()
    with pytest.raises(ValueError, match="p01"):
        poster_survey.generate("base")
    with pytest.raises(ValueError, match="Nhãn không hợp lệ"):
        poster_survey.generate("../base")
