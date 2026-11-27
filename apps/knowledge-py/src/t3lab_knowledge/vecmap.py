"""The vector map of a knowledge base (docs/architecture.md 8.4, "Knowledge – chunks and vectors").

The Core writes the base's vectors (float32, little endian, one row per chunk) to a file and
asks for a 2D map: PCA (numpy only, always available) or UMAP (the optional "umap" extra:
umap-learn with numba). Results are cached in `cache_dir` by a hash of the vector set, so
opening the map again is instant; a query vector is projected into the same map with
`vecmap_transform` (PCA: the stored mean and axes; UMAP: the fitted model's transform).

With the map come quality hints: near-duplicate chunks (cosine above 0.98), outliers (far
from their nearest neighbours) and clusters (k-means on the unit vectors), for colouring.
"""

from __future__ import annotations

import hashlib
import json
import os
import pickle
import time
from pathlib import Path
from typing import Any

import numpy as np

DUPLICATE = 0.98
MAX_DUPLICATES = 500
MAX_OUTLIERS = 200
#: UMAP needs a few neighbours; smaller bases use PCA.
MIN_UMAP = 10
SEED = 42


def load(path: str, n: int, dims: int) -> np.ndarray:
    x = np.fromfile(path, dtype="<f4")
    if x.size != n * dims:
        raise ValueError(f"expected {n} x {dims} numbers, the file has {x.size}")
    return x.reshape(n, dims).astype(np.float32)


def unit(x: np.ndarray) -> np.ndarray:
    return x / np.clip(np.linalg.norm(x, axis=1, keepdims=True), 1e-12, None)


def vector_hash(x: np.ndarray) -> str:
    return hashlib.sha256(np.ascontiguousarray(x, dtype="<f4").tobytes()).hexdigest()[:32]


def pca(x: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray, list[float]]:
    """Coordinates, mean and the two main axes (rows), from the covariance (dims x dims, cheap for many rows)."""
    mean = x.mean(axis=0)
    xc = x - mean
    cov = (xc.T @ xc) / max(1, len(x) - 1)
    w, v = np.linalg.eigh(cov.astype(np.float64))
    order = np.argsort(w)[::-1][:2]
    axes = v[:, order].T.astype(np.float32)
    # A fixed sign, so the map does not flip between runs.
    for i in range(axes.shape[0]):
        j = int(np.argmax(np.abs(axes[i])))
        if axes[i, j] < 0:
            axes[i] = -axes[i]
    total = float(w.sum()) or 1.0
    return xc @ axes.T, mean, axes, [round(float(w[k]) / total, 4) for k in order]


def kmeans(x: np.ndarray, k: int, iters: int = 30) -> np.ndarray:
    """Labels of k-means on unit vectors (cosine), k-means++ start with a fixed seed."""
    n = len(x)
    k = max(1, min(k, n))
    rng = np.random.default_rng(SEED)
    centers = [x[rng.integers(n)]]
    for _ in range(1, k):
        d = np.min(1 - np.stack([x @ c for c in centers], axis=1), axis=1).clip(0)
        p = d / d.sum() if d.sum() > 0 else None
        centers.append(x[rng.choice(n, p=p)])
    c = np.stack(centers)
    labels = np.zeros(n, dtype=np.int64)
    for it in range(iters):
        new = np.argmax(x @ c.T, axis=1)
        if it > 0 and np.array_equal(new, labels):
            break
        labels = new
        for j in range(k):
            m = x[labels == j]
            if len(m):
                c[j] = unit(m.mean(axis=0, keepdims=True))[0]
    return labels


def quality(x: np.ndarray, block: int = 1024) -> tuple[list[list[float]], list[int], np.ndarray]:
    """Near-duplicate pairs (i, j, cosine), outlier rows and each row's mean cosine to its 5 nearest neighbours."""
    n = len(x)
    pairs: list[list[float]] = []
    knn = np.zeros(n, dtype=np.float32)
    kk = min(5, n - 1)
    for s in range(0, n, block):
        sims = x[s : s + block] @ x.T
        for r in range(sims.shape[0]):
            sims[r, s + r] = -2  # not itself
        if kk > 0:
            top = np.partition(sims, -kk, axis=1)[:, -kk:]
            knn[s : s + block] = top.mean(axis=1)
        if len(pairs) < MAX_DUPLICATES:
            ii, jj = np.nonzero(sims > DUPLICATE)
            for a, b in zip(ii.tolist(), jj.tolist()):
                i, j = s + a, b
                if i < j:
                    pairs.append([i, j, round(float(sims[a, b]), 4)])
                    if len(pairs) >= MAX_DUPLICATES:
                        break
    outliers: list[int] = []
    if n >= 8 and kk > 0:
        med = float(np.median(knn))
        mad = float(np.median(np.abs(knn - med))) or 1e-6
        z = (med - knn) / (1.4826 * mad)
        outliers = [int(i) for i in np.argsort(-z) if z[i] > 3.5][:MAX_OUTLIERS]
    return pairs, outliers, knn


def _cache(cache_dir: str, key: str, method: str) -> Path:
    return Path(cache_dir) / f"{key}-{method}"


def vecmap(path: str, n: int, dims: int, method: str = "pca", cache_dir: str | None = None, key: str | None = None) -> dict[str, Any]:
    if method not in ("pca", "umap"):
        raise ValueError(f"method must be pca or umap, not {method!r}")
    t0 = time.perf_counter()
    x = unit(load(path, n, dims))
    key = key or vector_hash(x)
    base = _cache(cache_dir, key, method) if cache_dir else None
    if base and base.with_suffix(".json").exists():
        out = json.loads(base.with_suffix(".json").read_text(encoding="utf-8"))
        return {**out, "cached": True, "ms": int((time.perf_counter() - t0) * 1000)}
    if n < 2:
        raise ValueError("The map needs at least 2 vectors")
    extra: dict[str, Any] = {}
    if method == "pca":
        coords, mean, axes, explained = pca(x)
        extra = {"explained": explained, "mean": mean.round(7).tolist(), "axes": axes.round(7).tolist()}
    else:
        if n < MIN_UMAP:
            raise ValueError(f"UMAP needs at least {MIN_UMAP} vectors; use PCA for this base")
        try:
            import umap  # noqa: PLC0415
        except ImportError as err:
            raise RuntimeError("UMAP is not installed. Turn on UMAP in Connections, Knowledge worker, or use PCA.") from err
        model = umap.UMAP(n_components=2, n_neighbors=min(15, n - 1), min_dist=0.1, metric="cosine", random_state=SEED, n_jobs=1, compatibility_layout=True)
        coords = model.fit_transform(x)
        if base:
            os.makedirs(cache_dir, exist_ok=True)  # type: ignore[arg-type]
            with open(base.with_suffix(".pkl"), "wb") as fh:
                pickle.dump(model, fh)
    k = int(np.clip(round((n / 2) ** 0.5), 2, 12)) if n >= 6 else 1
    labels = kmeans(x, k)
    pairs, outliers, _ = quality(x)
    out = {
        "key": key,
        "method": method,
        "n": n,
        "dims": dims,
        "coords": np.asarray(coords, dtype=np.float64).round(5).tolist(),
        "clusters": labels.tolist(),
        "duplicates": pairs,
        "outliers": outliers,
        **extra,
    }
    if base:
        os.makedirs(cache_dir, exist_ok=True)  # type: ignore[arg-type]
        tmp = base.with_suffix(".json.part")
        tmp.write_text(json.dumps(out), encoding="utf-8")
        os.replace(tmp, base.with_suffix(".json"))
    return {**out, "cached": False, "ms": int((time.perf_counter() - t0) * 1000)}


_models: dict[str, Any] = {}


def vecmap_transform(cache_dir: str, key: str, method: str, vectors: list[list[float]]) -> dict[str, Any]:
    """Map coordinates of new vectors (a query) in a map made earlier."""
    base = _cache(cache_dir, key, method)
    q = unit(np.asarray(vectors, dtype=np.float32))
    if method == "pca":
        p = base.with_suffix(".json")
        if not p.exists():
            raise FileNotFoundError("The map is not cached; open the map first")
        m = json.loads(p.read_text(encoding="utf-8"))
        coords = (q - np.asarray(m["mean"], dtype=np.float32)) @ np.asarray(m["axes"], dtype=np.float32).T
    else:
        model = _models.get(str(base))
        if model is None:
            p = base.with_suffix(".pkl")
            if not p.exists():
                raise FileNotFoundError("The UMAP model is not cached; open the map first")
            with open(p, "rb") as fh:
                model = pickle.load(fh)  # our own file, written by vecmap above
            _models.clear()
            _models[str(base)] = model
        coords = model.transform(q)
    return {"coords": np.asarray(coords, dtype=np.float64).round(5).tolist()}
