"""DXF, IFC and PDF table extraction (needs the "formats" extra: uv sync --extra formats)."""

import json
import subprocess
import sys
from pathlib import Path

import pytest

pytest.importorskip("ezdxf")
pytest.importorskip("ifcopenshell")
pytest.importorskip("pdfplumber")

from fixtures import GLOBAL_WALL, make_dxf, make_ifc, make_table_pdf  # noqa: E402

from t3lab_knowledge.dxf import NotDxfError, dxf_extract  # noqa: E402
from t3lab_knowledge.ifc import ifc_extract  # noqa: E402
from t3lab_knowledge.tables import clean_rows, extract_tables  # noqa: E402


@pytest.fixture(scope="module")
def files(tmp_path_factory: pytest.TempPathFactory) -> dict[str, Path]:
    d = tmp_path_factory.mktemp("formats")
    return {"dxf": make_dxf(d / "A-101.dxf"), "ifc": make_ifc(d / "Model.ifc"), "pdf": make_table_pdf(d / "schedule.pdf")}


def test_dxf_layers_blocks_texts_dimensions(files: dict[str, Path]) -> None:
    steps: list[dict] = []
    r = dxf_extract(str(files["dxf"]), steps.append)
    assert r["format"] == "dxf" and r["units"] == "Millimeters"
    layers = {x["name"]: x for x in r["layers"]}
    assert {"A-WALL", "A-ANNO", "A-DIMS", "TITLE"} <= layers.keys()
    assert layers["A-DOOR"]["on"] is False and layers["A-DOOR"]["entities"] == 3
    blocks = {b["name"]: b for b in r["blocks"]}
    assert blocks["DOOR-900"]["count"] == 3 and blocks["DOOR-900"]["attdefs"][0]["tag"] == "MARK"
    model = next(x for x in r["layouts"] if x["kind"] == "model")
    texts = {t["text"]: t for t in model["texts"]}
    assert texts["PLANT ROOM"]["layer"] == "A-ANNO" and texts["PLANT ROOM"]["at"] == [2000.0, 3000.0]
    assert any("NOTE 4" in t and "SELF CLOSING" in t for t in texts)  # MTEXT as plain text
    assert model["dimensions"][0]["value"] == 10000 and model["dimensions"][0]["layer"] == "A-DIMS"
    assert sorted(i["attribs"]["MARK"] for i in model["inserts"]) == ["D-101", "D-102", "D-103"]
    assert steps and steps[0]["stage"].startswith("layout")


def test_dxf_title_block_and_summary_per_layout(files: dict[str, Path]) -> None:
    r = dxf_extract(str(files["dxf"]))
    a1 = next(x for x in r["layouts"] if x["name"] == "A1")
    assert a1["kind"] == "paper" and a1["paper"] == "841 x 594 mm"
    tb = a1["titleBlocks"][0]
    assert tb["block"] == "TITLEBLOCK-A1" and tb["attribs"]["DWG_NO"] == "A-101" and tb["attribs"]["TITLE"] == "GROUND FLOOR PLAN"
    assert "Layout A1" in a1["summary"] and "DWG_NO=A-101" in a1["summary"]
    model = next(x for x in r["layouts"] if x["kind"] == "model")
    assert model["summary"].startswith("Model space:")


def test_dwg_is_refused_with_a_way_out(tmp_path: Path) -> None:
    p = tmp_path / "plan.dwg"
    p.write_bytes(b"AC1032\x00\x00binary")
    with pytest.raises(NotDxfError, match="DWG is not supported.*DXF"):
        dxf_extract(str(p))


def test_ifc_spatial_counts_psets_quantities(files: dict[str, Path]) -> None:
    steps: list[dict] = []
    r = ifc_extract(str(files["ifc"]), steps.append)
    assert r["schema"] == "IFC4" and r["project"]["name"] == "Clinic"
    assert [s["name"] for s in r["storeys"]] == ["Level 1", "Level 2"]
    assert r["counts"]["IfcWall"] == 3 and r["counts"]["IfcDoor"] == 1 and r["counts"]["IfcSpace"] == 1
    wall = next(e for e in r["elements"] if e["id"] == GLOBAL_WALL)
    assert wall["cls"] == "IfcWall" and wall["storey"] == "Level 1" and wall["type"] == "Basic Wall:Ext 300"
    assert wall["psets"]["Pset_WallCommon"]["FireRating"] == "EI60"
    assert wall["qtos"]["Qto_WallBaseQuantities"]["Length"] == 5.0
    space = next(e for e in r["elements"] if e["cls"] == "IfcSpace")
    assert space["storey"] == "Level 1"
    site = r["spatial"]["children"][0]
    building = site["children"][0]
    l1 = building["children"][0]
    assert (site["cls"], building["name"], l1["name"], l1["classes"]["IfcWall"]) == ("IfcSite", "Block A", "Level 1", 2)
    assert steps[-1]["stage"] == "done" and steps[-1]["done"] == 5


def test_ifc_element_cap(files: dict[str, Path]) -> None:
    r = ifc_extract(str(files["ifc"]), max_elements=2)
    assert len(r["elements"]) == 2 and r["truncated"] is True and r["total"] == 5


def test_tables_from_a_text_layer_pdf(files: dict[str, Path]) -> None:
    r = extract_tables(str(files["pdf"]))
    assert r["pages"] == 2 and r["scanned"] == []
    assert len(r["tables"]) == 1
    t = r["tables"][0]
    assert t["page"] == 1 and t["rows"][0] == ["Mark", "Size", "Fire rating"] and t["rows"][1] == ["D-101", "900 x 2100", "EI 60"]
    assert len(t["rows"]) == 4 and t["box"]["w"] > 100


def test_scanned_pages_are_listed_not_guessed(tmp_path: Path) -> None:
    from PIL import Image

    p = tmp_path / "scan.pdf"
    Image.new("L", (600, 800), 255).save(p, "PDF", resolution=72)
    r = extract_tables(str(p))
    assert r["tables"] == [] and r["scanned"] == [1]


def test_clean_rows_drops_empty_rows_and_columns() -> None:
    assert clean_rows([["a", None, "b\nc"], [None, None, None], ["d", "", "e"]]) == [["a", "b c"], ["d", "e"]]


def test_worker_reports_progress_then_result(files: dict[str, Path]) -> None:
    lines = "\n".join(json.dumps(m) for m in [
        {"id": 1, "method": "extras"},
        {"id": 2, "method": "ifc_extract", "params": {"path": str(files["ifc"])}},
        {"id": 3, "method": "dxf_extract", "params": {"path": str(files["dxf"]).replace(".dxf", ".dwg")}},
    ]) + "\n"
    p = subprocess.run([sys.executable, "-m", "t3lab_knowledge"], input=lines, capture_output=True, text=True, timeout=120, check=True)
    out = [json.loads(x) for x in p.stdout.splitlines() if x.strip()]
    assert out[0]["ready"] is True
    assert out[1]["result"]["formats"]["ezdxf"] == "1.4.5"
    progress = [m for m in out if m.get("id") == 2 and "progress" in m]
    assert progress and progress[-1]["progress"]["stage"] == "done"
    assert next(m for m in out if m.get("id") == 2 and "result" in m)["result"]["counts"]["IfcWall"] == 3
    assert "file not found" in next(m for m in out if m.get("id") == 3)["error"]["message"]
