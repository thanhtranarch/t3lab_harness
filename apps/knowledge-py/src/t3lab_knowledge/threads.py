"""How many CPU threads ONNX Runtime may use in the embedding and OCR sessions.

ONNX Runtime's own default (RapidOCR passes -1) is one intra-op thread per logical core, and
every thread spins while it waits. Measured on 4 vCPU (roadmap O07, chunks per second of a
synthetic e5-small-sized graph; OCR seconds per 1600 px tile): more threads than cores is
far slower (1 core: 28 chunks/s at 1 thread, 10 at 4), and on 4 cores 2 threads beat 4
(embed 52-62 against 26-42 chunks/s, OCR 1.6 s against 2.3 s) while using half the CPU time.
The default is therefore half of the physical cores this process may run on, at least 1 and
at most DEFAULT_CAP: the other half stays free for Revit and the Core, which share the PC.

Override, first match wins: T3_EMBED_THREADS or T3_OCR_THREADS (that session only), then
T3_ORT_THREADS (both). A value below 1 or not a number is ignored.
"""

from __future__ import annotations

import os
from pathlib import Path

#: More intra-op threads than this do not pay for the small e5 and PP-OCR graphs (not measured above 4 cores).
DEFAULT_CAP = 4


def logical_cores() -> int:
    """Cores this process may run on (honours taskset and container limits where the OS has them)."""
    try:
        return max(1, len(os.sched_getaffinity(0)))
    except (AttributeError, OSError):
        return max(1, os.cpu_count() or 1)


def physical_cores(cpuinfo: str | None = None) -> int:
    """Physical cores of the machine, or the logical count when the OS does not say (Windows, macOS)."""
    logical = logical_cores()
    text = cpuinfo
    if text is None:
        try:
            text = Path("/proc/cpuinfo").read_text(encoding="utf-8", errors="replace")
        except OSError:
            return logical
    cores = set()
    for block in text.split("\n\n"):
        fields = {k.strip(): v.strip() for k, _, v in (ln.partition(":") for ln in block.splitlines()) if k.strip()}
        if "core id" in fields:
            cores.add((fields.get("physical id", "0"), fields["core id"]))
    return max(1, min(logical, len(cores))) if cores else logical


def _env_int(name: str, env: dict[str, str] | os._Environ[str]) -> int | None:
    try:
        n = int(env.get(name, ""))
    except ValueError:
        return None
    return n if n >= 1 else None


def default_threads(kind: str, logical: int | None = None, physical: int | None = None, env: dict[str, str] | None = None) -> int:
    """Intra-op threads for the session of `kind` ("embed" or "ocr")."""
    e = os.environ if env is None else env
    forced = _env_int(f"T3_{kind.upper()}_THREADS", e) or _env_int("T3_ORT_THREADS", e)
    if forced:
        return forced
    lg = logical_cores() if logical is None else logical
    ph = physical_cores() if physical is None else physical
    return max(1, min(DEFAULT_CAP, min(ph, lg) // 2))
