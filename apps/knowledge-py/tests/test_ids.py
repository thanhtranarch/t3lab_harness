"""IDS 1.0 reader and checker (card BK14): our own IDS file on our own IFC fixture gives the known results."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

from ids_fixtures import EXPECTED, IDS, make_ids
from t3lab_knowledge.ids import ids_parse, ids_read, value_matches


def test_read_parses_specifications_and_values(tmp_path: Path) -> None:
    r = ids_read(str(make_ids(tmp_path / "req.ids")))
    assert r["title"] == "T3Lab test requirements"
    assert len(r["sha256"]) == 64
    names = [s["name"] for s in r["specifications"]]
    assert names == list(EXPECTED)
    ext = r["specifications"][1]
    assert ext["minOccurs"] == 0 and ext["maxOccurs"] is None
    assert ext["applicability"][1] == {"facet": "property", "propertySet": {"simple": "Pset_WallCommon"}, "baseName": {"simple": "IsExternal"}, "value": {"simple": "true"}}
    assert ext["requirements"][0]["value"] == {"base": "xs:string", "enumeration": ["EI60", "EI90"]}
    assert r["specifications"][8]["maxOccurs"] == 0
    assert r["specifications"][10]["ifcVersion"] == ["IFC2X3"]
    assert r["specifications"][13]["requirements"] == [{"facet": "geometry", "unknown": True}]


def test_read_rejects_what_is_not_ids() -> None:
    with pytest.raises(ValueError, match="not valid XML"):
        ids_parse(b"<ids")
    with pytest.raises(ValueError, match="root element is <html>"):
        ids_parse(b"<html/>")
    with pytest.raises(ValueError, match="no <specifications>"):
        ids_parse(b'<ids xmlns="http://standards.buildingsmart.org/IDS"><info/></ids>')


def test_value_matching() -> None:
    assert value_matches({"simple": "EI60"}, "EI60")
    assert value_matches({"simple": "true"}, True) and not value_matches({"simple": "true"}, False)
    assert value_matches({"simple": "3"}, 3.0)
    assert value_matches({"base": "xs:double", "minInclusive": "1", "maxExclusive": "2"}, 1.5)
    assert not value_matches({"base": "xs:double", "minInclusive": "1", "maxExclusive": "2"}, 2)
    assert value_matches({"base": "xs:string", "pattern": ["D-[0-9]{3}"]}, "D-101")
    assert not value_matches({"base": "xs:string", "pattern": ["D-[0-9]{3}"]}, "D-1011")
    assert value_matches({"base": "xs:string", "minLength": "2", "maxLength": "3"}, "abc")
    assert not value_matches({"base": "xs:string", "length": "2"}, "abc")


ifcopenshell = pytest.importorskip("ifcopenshell")

from fixtures import make_ifc  # noqa: E402
from t3lab_knowledge.ids import ids_check  # noqa: E402


@pytest.fixture(scope="module")
def result(tmp_path_factory: pytest.TempPathFactory) -> dict:
    d = tmp_path_factory.mktemp("ids")
    return ids_check(str(make_ids(d / "req.ids")), str(make_ifc(d / "Model.ifc")))


@pytest.mark.parametrize("name", list(EXPECTED))
def test_known_pass_and_fail(result: dict, name: str) -> None:
    spec = next(s for s in result["specifications"] if s["name"] == name)
    status, failed = EXPECTED[name]
    assert (spec["status"], spec["failed_count"]) == (status, failed), spec


def test_failures_name_the_element_and_the_reason(result: dict) -> None:
    spec = next(s for s in result["specifications"] if s["name"] == "Every wall is EI60")
    (f,) = spec["failed"]
    assert f["name"] == "Wall 3" and f["ifc_class"] == "IfcWall" and len(f["guid"]) == 22
    assert f["reasons"] == ["property Pset_WallCommon.FireRating = EI60: Pset_WallCommon.FireRating = 'EI30'"]
    slab = next(s for s in result["specifications"] if s["name"] == "At least one slab")
    assert slab["occurs_problem"] == "0 applicable element(s), at least 1 required"
    unknown = next(s for s in result["specifications"] if s["name"] == "Unknown facet")
    assert unknown["unsupported"] == ["facet <geometry>"]


def test_lengths_are_compared_in_si_units(result: dict) -> None:
    assert result["length_unit_m"] == pytest.approx(0.001)
    spec = next(s for s in result["specifications"] if s["name"] == "Wall length 5 to 6.5 mm")
    assert spec["applicable"] == 3 and spec["failed"][0]["name"] == "Wall 3"


def test_counts_and_source(result: dict) -> None:
    assert result["counts"] == {"pass": 7, "fail": 5, "not_checked": 1, "skipped": 1}
    assert result["checker"].startswith("t3lab-ids/1")
    assert result["ifc_schema"] == "IFC4"


def test_worker_methods(tmp_path: Path) -> None:
    ids = make_ids(tmp_path / "req.ids")
    ifc = make_ifc(tmp_path / "Model.ifc")
    reqs = [
        {"id": 1, "method": "ids_read", "params": {"path": str(ids)}},
        {"id": 2, "method": "ids_check", "params": {"path": str(ids), "ifc": str(ifc)}},
        {"id": 3, "method": "ids_check", "params": {"path": str(ids), "ifc": str(tmp_path / "missing.ifc")}},
    ]
    out = subprocess.run([sys.executable, "-m", "t3lab_knowledge"], input="\n".join(json.dumps(r) for r in reqs) + "\n", capture_output=True, text=True, timeout=120)
    lines = [json.loads(x) for x in out.stdout.splitlines() if x.strip()]
    replies = {x["id"]: x for x in lines if "id" in x and "progress" not in x}
    assert len(replies[1]["result"]["specifications"]) == len(EXPECTED)
    assert replies[2]["result"]["counts"]["fail"] == 5
    assert "IFC file not found" in replies[3]["error"]["message"]


def test_ids_text_is_our_own() -> None:
    # The test file is T3Lab's: no buildingSMART example text is copied (their files are CC BY-ND).
    assert "buildingSMART International" not in IDS


#: The Core's IDS writer output (apps/core/test/ids.test.ts keeps this file equal to what idsWrite gives).
WRITTEN = Path(__file__).resolve().parents[2] / "core" / "test" / "fixtures" / "ids" / "eir.ids"


def test_the_core_writers_ids_reads_and_checks(tmp_path: Path) -> None:
    doc = ids_read(str(WRITTEN))
    assert [s["name"] for s in doc["specifications"]] == ["IFCWALL at Stage 4", "IFCDOOR", "IFCDOOR at Stage 4"]
    assert doc["specifications"][0]["requirements"][0]["value"] == {"base": "xs:string", "enumeration": ["EI30", "EI60"]}
    r = ids_check(str(WRITTEN), str(make_ifc(tmp_path / "Model.ifc")))
    assert [(s["status"], s["failed_count"]) for s in r["specifications"]] == [("pass", 0), ("pass", 0), ("fail", 1)]
