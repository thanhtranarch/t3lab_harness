"""The vector map: PCA (always), UMAP (the "umap" extra), caching, query projection and quality hints."""

from pathlib import Path

import numpy as np
import pytest

from t3lab_knowledge.vecmap import kmeans, quality, unit, vecmap, vecmap_transform


def write(tmp: Path, x: np.ndarray) -> str:
    p = tmp / "v.f32"
    x.astype("<f4").tofile(p)
    return str(p)


def blobs(n_per: int = 20, dims: int = 16, seed: int = 1) -> np.ndarray:
    """Three tight groups around random directions, plus one exact duplicate and one stray vector."""
    rng = np.random.default_rng(seed)
    centers = unit(rng.normal(size=(3, dims)))
    x = np.concatenate([c + 0.05 * rng.normal(size=(n_per, dims)) for c in centers])
    x = np.concatenate([x, x[:1], -centers.sum(axis=0, keepdims=True) + 0.5 * rng.normal(size=(1, dims))])
    return unit(x).astype(np.float32)


def test_pca_shapes_explained_and_cache(tmp_path: Path) -> None:
    x = blobs()
    cache = tmp_path / "cache"
    r = vecmap(write(tmp_path, x), len(x), x.shape[1], "pca", str(cache))
    assert r["cached"] is False and r["n"] == len(x)
    assert np.asarray(r["coords"]).shape == (len(x), 2)
    assert len(r["clusters"]) == len(x) and len(r["mean"]) == 16 and np.asarray(r["axes"]).shape == (2, 16)
    assert 0 < r["explained"][1] <= r["explained"][0] < 1
    again = vecmap(write(tmp_path, x), len(x), x.shape[1], "pca", str(cache))
    assert again["cached"] is True and again["coords"] == r["coords"] and again["key"] == r["key"]
    # Another vector set gets another key.
    other = vecmap(write(tmp_path, blobs(seed=2)), len(x), x.shape[1], "pca", str(cache))
    assert other["key"] != r["key"] and other["cached"] is False


def test_pca_query_lands_next_to_its_neighbours(tmp_path: Path) -> None:
    x = blobs()
    cache = tmp_path / "c"
    r = vecmap(write(tmp_path, x), len(x), x.shape[1], "pca", str(cache))
    q = vecmap_transform(str(cache), r["key"], "pca", [x[5].tolist()])["coords"][0]
    assert np.allclose(q, r["coords"][5], atol=1e-3)


def test_quality_hints_duplicates_and_outliers() -> None:
    x = blobs()
    pairs, outliers, knn = quality(x)
    assert [0, 60] in [p[:2] for p in pairs]  # the copy of row 0
    assert 61 in outliers  # the stray vector
    assert knn.shape == (62,)


def test_kmeans_finds_the_groups() -> None:
    x = blobs()
    labels = kmeans(x[:60], 3)
    groups = [set(labels[i * 20 : (i + 1) * 20].tolist()) for i in range(3)]
    assert all(len(g) == 1 for g in groups) and len(set().union(*groups)) == 3


def test_bad_input(tmp_path: Path) -> None:
    x = blobs()
    with pytest.raises(ValueError, match="expected"):
        vecmap(write(tmp_path, x), len(x) + 1, x.shape[1], "pca")
    with pytest.raises(ValueError, match="pca or umap"):
        vecmap(write(tmp_path, x), len(x), x.shape[1], "tsne")


def test_umap_shapes_cache_and_transform(tmp_path: Path) -> None:
    pytest.importorskip("umap")
    x = blobs()
    cache = tmp_path / "u"
    r = vecmap(write(tmp_path, x), len(x), x.shape[1], "umap", str(cache))
    assert np.asarray(r["coords"]).shape == (len(x), 2) and r["method"] == "umap"
    assert (cache / f"{r['key']}-umap.pkl").exists()
    assert vecmap(write(tmp_path, x), len(x), x.shape[1], "umap", str(cache))["cached"] is True
    q = np.asarray(vecmap_transform(str(cache), r["key"], "umap", [x[3].tolist()])["coords"][0])
    group = np.asarray(r["coords"][:20])
    others = np.asarray(r["coords"][20:60])
    # The query (a member of the first group) is mapped closer to its group than to the others.
    assert np.linalg.norm(group - q, axis=1).min() < np.linalg.norm(others - q, axis=1).min()
