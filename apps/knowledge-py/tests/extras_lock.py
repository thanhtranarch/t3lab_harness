"""What each optional extra adds, read from uv.lock: packages, wheels per target platform, download size.

    uv run python tests/extras_lock.py          # prints the table
    uv run python tests/extras_lock.py --write  # writes extras.json (read by the Core, shown in Connections)

tests/test_extras.py checks that every package of every extra has a wheel for each target (so
the user's PC never builds from source) and that extras.json matches the lock file.
"""

from __future__ import annotations

import json
import sys
import tomllib
from pathlib import Path

from packaging.markers import Marker
from packaging.utils import parse_wheel_filename

ROOT = Path(__file__).resolve().parents[1]
PROJECT = "t3lab-knowledge"
PYTHON = "3.12"

#: Targets of the app (runtime.json): marker environment and the wheel platform tags accepted.
TARGETS = {
    "win-x64": {"env": {"sys_platform": "win32", "platform_system": "Windows", "platform_machine": "AMD64", "os_name": "nt"}, "platform": lambda p: p in ("win_amd64", "any")},
    "linux-x64": {"env": {"sys_platform": "linux", "platform_system": "Linux", "platform_machine": "x86_64", "os_name": "posix"}, "platform": lambda p: p == "any" or (p.startswith("manylinux") and p.endswith("_x86_64"))},
    "darwin-arm64": {"env": {"sys_platform": "darwin", "platform_system": "Darwin", "platform_machine": "arm64", "os_name": "posix"}, "platform": lambda p: p == "any" or (p.startswith("macosx") and (p.endswith("_arm64") or p.endswith("_universal2")))},
}

#: Disk used once installed, in MB, measured on linux-x64 with `uv sync --extra <id>` (2026-11-27).
#: Not derived from the lock: measure again when the extras change.
DISK_MB = {"formats": 267, "umap": 336, "llm": 38}

LABELS = {
    "formats": "CAD/IFC formats and PDF tables",
    "umap": "UMAP for the vector map",
    "llm": "Built-in local chat model runtime",
}


def lock() -> dict:
    return tomllib.loads((ROOT / "uv.lock").read_text(encoding="utf-8"))


def _env(target: str) -> dict[str, str]:
    return {"python_version": PYTHON, "python_full_version": f"{PYTHON}.12", "implementation_name": "cpython", "platform_python_implementation": "CPython", **TARGETS[target]["env"]}


def _ok(marker: str | None, env: dict[str, str]) -> bool:
    return marker is None or Marker(marker).evaluate({**env, "extra": ""})


def _tag_ok(t, target: str) -> bool:
    """A wheel tag CPython 3.12 on the target accepts."""
    if not TARGETS[target]["platform"](t.platform):
        return False
    if t.abi == "abi3":
        return t.interpreter.startswith("cp3") and int(t.interpreter[3:] or 99) <= 12
    return t.interpreter in ("cp312", "py312", "py3") and t.abi in ("cp312", "none")


def closure(packages: dict[tuple[str, str], dict], roots: list[dict], env: dict[str, str]) -> set[tuple[str, str]]:
    by_name: dict[str, list[dict]] = {}
    for p in packages.values():
        by_name.setdefault(p["name"], []).append(p)
    seen: set[tuple[str, str]] = set()
    todo = [d for d in roots if _ok(d.get("marker"), env)]
    while todo:
        d = todo.pop()
        cands = by_name.get(d["name"], [])
        p = next((c for c in cands if "version" not in d or c["version"] == d["version"]), None)
        if p is None:
            raise KeyError(f"{d['name']} is not in uv.lock")
        key = (p["name"], p["version"])
        if key in seen:
            continue
        seen.add(key)
        todo.extend(x for x in p.get("dependencies", []) if _ok(x.get("marker"), env))
    return seen


def wheel_for(pkg: dict, target: str) -> dict | None:
    """The wheel uv would pick for CPython 3.12 on the target (the largest matching file, to be safe)."""
    best = None
    for w in pkg.get("wheels", []):
        name = w["url"].rsplit("/", 1)[-1]
        _, _, _, tags = parse_wheel_filename(name)
        if any(_tag_ok(t, target) for t in tags):
            if best is None or w.get("size", 0) > best.get("size", 0):
                best = {"file": name, "size": w.get("size", 0)}
    return best


def manifest() -> dict:
    data = lock()
    packages = {(p["name"], p["version"]): p for p in data["package"]}
    me = next(p for p in data["package"] if p["name"] == PROJECT)
    out: dict = {"python": PYTHON, "extras": {}}
    for extra, deps in me.get("optional-dependencies", {}).items():
        entry: dict = {"id": extra, "label": LABELS.get(extra, extra), "packages": sorted(d["name"] for d in deps), "targets": {}}
        for target in TARGETS:
            env = _env(target)
            base = closure(packages, me.get("dependencies", []), env)
            added = sorted(closure(packages, deps, env) - base)
            missing, size, wheels = [], 0, {}
            for key in added:
                w = wheel_for(packages[key], target)
                if w is None:
                    missing.append(f"{key[0]}=={key[1]}")
                else:
                    size += w["size"]
                    wheels[f"{key[0]}=={key[1]}"] = w["file"]
            entry["targets"][target] = {"download": size, "packages": len(added), "missing": missing, "wheels": wheels}
        out["extras"][extra] = entry
    return out


def public(m: dict) -> dict:
    """extras.json: what the Core shows (size per target), without the wheel file names."""
    return {
        "note": "Generated by tests/extras_lock.py --write from uv.lock; checked by tests/test_extras.py.",
        "python": m["python"],
        "extras": [
            {"id": e["id"], "label": e["label"], "packages": e["packages"], "download": {t: v["download"] for t, v in e["targets"].items()}, "diskMb": DISK_MB.get(e["id"]), "dependencies": {t: v["packages"] for t, v in e["targets"].items()}}
            for e in m["extras"].values()
        ],
    }


if __name__ == "__main__":
    m = manifest()
    for e in m["extras"].values():
        for t, v in e["targets"].items():
            print(f"{e['id']:8} {t:13} {v['packages']:3} packages {v['download'] / 1e6:7.1f} MB  missing: {', '.join(v['missing']) or '-'}")
    if "--write" in sys.argv:
        (ROOT / "extras.json").write_text(json.dumps(public(m), indent=2) + "\n", encoding="utf-8")
        print("wrote extras.json")
