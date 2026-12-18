"""The optional extras install from wheels on every target, and extras.json matches uv.lock."""

import json

import pytest

from extras_lock import ROOT, TARGETS, manifest, public


@pytest.fixture(scope="module")
def m() -> dict:
    return manifest()


@pytest.mark.parametrize("target", ["win-x64", "linux-x64", "darwin-arm64"])
@pytest.mark.parametrize("extra", ["formats", "umap", "llm"])
def test_every_package_has_a_wheel(m: dict, extra: str, target: str) -> None:
    t = m["extras"][extra]["targets"][target]
    assert t["missing"] == [], f"{extra} on {target}: no CPython 3.12 wheel for {t['missing']}"
    assert t["packages"] > 0 and t["download"] > 0


def test_named_wheels_of_the_big_packages(m: dict) -> None:
    win = m["extras"]["formats"]["targets"]["win-x64"]["wheels"]
    linux = m["extras"]["formats"]["targets"]["linux-x64"]["wheels"]
    assert win["ifcopenshell==0.9.0.post1"].endswith("py312-none-win_amd64.whl")
    assert "manylinux" in linux["ifcopenshell==0.9.0.post1"] and linux["ifcopenshell==0.9.0.post1"].endswith("_x86_64.whl")
    assert win["ezdxf==1.4.5"].endswith("win_amd64.whl")
    umap_win = m["extras"]["umap"]["targets"]["win-x64"]["wheels"]
    assert any(k.startswith("llvmlite==") and v.endswith("win_amd64.whl") for k, v in umap_win.items())


def test_extras_are_pinned_exactly() -> None:
    import tomllib

    py = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    for deps in py["project"]["optional-dependencies"].values():
        assert all("==" in d for d in deps), deps


def test_lock_has_hashes_for_every_wheel() -> None:
    import tomllib

    lock = tomllib.loads((ROOT / "uv.lock").read_text(encoding="utf-8"))
    for p in lock["package"]:
        for w in p.get("wheels", []):
            assert w.get("hash", "").startswith("sha256:"), p["name"]


def test_extras_json_is_up_to_date(m: dict) -> None:
    have = json.loads((ROOT / "extras.json").read_text(encoding="utf-8"))
    assert have == public(m), "run: uv run python tests/extras_lock.py --write"
    assert set(TARGETS) == set(have["extras"][0]["download"])
