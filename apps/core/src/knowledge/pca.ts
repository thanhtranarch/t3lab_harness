/**
 * The vector map without the knowledge worker (docs/architecture.md 8.4): PCA, k-means
 * clusters and quality hints in plain TypeScript, so the map works on a PC where the Python
 * worker is not installed. The output has the worker's shape (vecmap.py), and it is cached
 * under the same file name (`<key>-pca.json`), so either side reuses what the other computed.
 *
 * PCA: the two main axes of the covariance of the unit vectors, found by subspace iteration
 * on products with the centred data (the dims x dims covariance is never formed, which keeps
 * 3072-dim models cheap), then a Rayleigh-Ritz step on the small subspace. Large sets use a
 * fixed number of randomised power iterations with oversampling (Halko, Martinsson and Tropp,
 * 2011) instead of iterating to convergence. Axes get the worker's sign rule (the largest
 * component positive), so both give the same map.
 */

export interface CoreMap {
  key: string;
  method: "pca";
  n: number;
  dims: number;
  coords: [number, number][];
  clusters: number[];
  duplicates: [number, number, number][];
  outliers: number[];
  explained: number[];
  mean: number[];
  axes: number[][];
  /** Computed in the Core, not the worker. */
  engine: "core";
  /** Duplicates and outliers were not computed: the set is too large for the Core (the worker does them). */
  hintsSkipped?: boolean;
}

export const DUPLICATE = 0.98;
const MAX_DUPLICATES = 500;
const MAX_OUTLIERS = 200;
const SEED = 42;
/** n * n * dims / 2 multiply-adds the Core spends on duplicates and outliers at most. */
const QUALITY_BUDGET = 1.2e9;
/** n * k * dims * iterations the Core spends on k-means at most; larger sets fit on a sample. */
const KMEANS_BUDGET = 1.5e9;

/** A small seeded generator (mulberry32), so maps are the same run after run. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Rows scaled to length 1 (float32, like the worker). */
export function unitRows(data: Float32Array, n: number, dims: number): Float32Array {
  const out = new Float32Array(n * dims);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = 0; j < dims; j++) s += data[i * dims + j]! ** 2;
    const inv = 1 / Math.max(Math.sqrt(s), 1e-12);
    for (let j = 0; j < dims; j++) out[i * dims + j] = data[i * dims + j]! * inv;
  }
  return out;
}

function orthonormalize(q: Float64Array[], dims: number): void {
  for (let a = 0; a < q.length; a++) {
    const v = q[a]!;
    for (let pass = 0; pass < 2; pass++) {
      for (let b = 0; b < a; b++) {
        const u = q[b]!;
        let d = 0;
        for (let j = 0; j < dims; j++) d += v[j]! * u[j]!;
        for (let j = 0; j < dims; j++) v[j] = v[j]! - d * u[j]!;
      }
    }
    let s = 0;
    for (let j = 0; j < dims; j++) s += v[j]! ** 2;
    const norm = Math.sqrt(s);
    if (norm < 1e-300) {
      v.fill(0);
      v[a % dims] = 1;
    } else for (let j = 0; j < dims; j++) v[j] = v[j]! / norm;
  }
}

/** C v for the covariance C of the centred rows: Xcᵀ (Xc v) / (n - 1). */
function covTimes(x: Float32Array, n: number, dims: number, mean: Float64Array, v: Float64Array): Float64Array {
  let mv = 0;
  for (let j = 0; j < dims; j++) mv += mean[j]! * v[j]!;
  const out = new Float64Array(dims);
  let sumW = 0;
  for (let i = 0; i < n; i++) {
    const o = i * dims;
    let w = -mv;
    for (let j = 0; j < dims; j++) w += x[o + j]! * v[j]!;
    sumW += w;
    for (let j = 0; j < dims; j++) out[j] = out[j]! + x[o + j]! * w;
  }
  const scale = 1 / Math.max(1, n - 1);
  for (let j = 0; j < dims; j++) out[j] = (out[j]! - mean[j]! * sumW) * scale;
  return out;
}

/** Eigen-decomposition of a small symmetric matrix (cyclic Jacobi). Values descending, vectors as columns. */
export function jacobiEigen(a: number[][]): { values: number[]; vectors: number[][] } {
  const k = a.length;
  const m = a.map((r) => [...r]);
  const v: number[][] = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < k; p++) for (let q = p + 1; q < k; q++) off += m[p]![q]! ** 2;
    if (off < 1e-30) break;
    for (let p = 0; p < k; p++)
      for (let q = p + 1; q < k; q++) {
        const apq = m[p]![q]!;
        if (Math.abs(apq) < 1e-300) continue;
        const theta = (m[q]![q]! - m[p]![p]!) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let r = 0; r < k; r++) {
          const mrp = m[r]![p]!;
          const mrq = m[r]![q]!;
          m[r]![p] = c * mrp - s * mrq;
          m[r]![q] = s * mrp + c * mrq;
        }
        for (let r = 0; r < k; r++) {
          const mpr = m[p]![r]!;
          const mqr = m[q]![r]!;
          m[p]![r] = c * mpr - s * mqr;
          m[q]![r] = s * mpr + c * mqr;
        }
        for (let r = 0; r < k; r++) {
          const vrp = v[r]![p]!;
          const vrq = v[r]![q]!;
          v[r]![p] = c * vrp - s * vrq;
          v[r]![q] = s * vrp + c * vrq;
        }
      }
  }
  const order = Array.from({ length: k }, (_, i) => i).sort((x, y) => m[y]![y]! - m[x]![x]!);
  return { values: order.map((i) => m[i]![i]!), vectors: order.map((i) => v.map((row) => row[i]!)) };
}

/** The two main axes of unit rows `x`, their share of the variance, the mean and the coordinates. */
export function pca2(x: Float32Array, n: number, dims: number): { coords: [number, number][]; mean: Float64Array; axes: Float64Array[]; explained: number[] } {
  const mean = new Float64Array(dims);
  for (let i = 0; i < n; i++) for (let j = 0; j < dims; j++) mean[j] = mean[j]! + x[i * dims + j]!;
  for (let j = 0; j < dims; j++) mean[j] = mean[j]! / n;
  let total = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < dims; j++) total += (x[i * dims + j]! - mean[j]!) ** 2;
  total /= Math.max(1, n - 1);

  const large = n * dims > 4_000_000;
  const k = Math.min(dims, large ? 10 : 6);
  const r = rng(SEED);
  let q = Array.from({ length: k }, () => Float64Array.from({ length: dims }, () => r() * 2 - 1));
  orthonormalize(q, dims);
  let prev = [Infinity, Infinity];
  const maxIter = large ? 6 : 300;
  for (let it = 0; it < maxIter; it++) {
    q = q.map((v) => covTimes(x, n, dims, mean, v));
    // Rayleigh quotients of the first two before re-orthonormalising (norms of C q).
    const est = q.slice(0, 2).map((v) => Math.sqrt(v.reduce((s, a) => s + a * a, 0)));
    orthonormalize(q, dims);
    if (!large && est.every((e, i) => Math.abs(e - prev[i]!) <= 1e-12 * Math.max(1, Math.abs(e)))) break;
    prev = est;
  }
  // Rayleigh-Ritz on the subspace.
  const cq = q.map((v) => covTimes(x, n, dims, mean, v));
  const t = q.map((a) => cq.map((b) => a.reduce((s, ai, j) => s + ai * b[j]!, 0)));
  for (let a = 0; a < k; a++) for (let b = a + 1; b < k; b++) t[a]![b] = t[b]![a] = (t[a]![b]! + t[b]![a]!) / 2;
  const eig = jacobiEigen(t);
  const axes = [0, 1].slice(0, Math.min(2, k)).map((c) => {
    const y = eig.vectors[c]!;
    const axis = new Float64Array(dims);
    for (let a = 0; a < k; a++) for (let j = 0; j < dims; j++) axis[j] = axis[j]! + y[a]! * q[a]![j]!;
    let big = 0;
    for (let j = 1; j < dims; j++) if (Math.abs(axis[j]!) > Math.abs(axis[big]!)) big = j;
    if (axis[big]! < 0) for (let j = 0; j < dims; j++) axis[j] = -axis[j]!;
    return axis;
  });
  while (axes.length < 2) axes.push(new Float64Array(dims));
  const coords: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    let c0 = 0;
    let c1 = 0;
    for (let j = 0; j < dims; j++) {
      const v = x[i * dims + j]! - mean[j]!;
      c0 += v * axes[0]![j]!;
      c1 += v * axes[1]![j]!;
    }
    coords.push([c0, c1]);
  }
  const share = (val: number | undefined) => Math.round(((val ?? 0) / (total || 1)) * 10000) / 10000;
  return { coords, mean, axes, explained: [share(eig.values[0]), share(eig.values[1])] };
}

function dot(x: Float32Array, a: number, y: Float32Array | Float64Array, b: number, dims: number): number {
  let s = 0;
  for (let j = 0; j < dims; j++) s += x[a + j]! * y[b + j]!;
  return s;
}

/** Labels of k-means on unit rows (cosine), k-means++ start with a fixed seed; large sets fit on a sample. */
export function kmeans(x: Float32Array, n: number, dims: number, kIn: number, iters = 30): number[] {
  const k = Math.max(1, Math.min(kIn, n));
  const r = rng(SEED);
  const fitN = Math.min(n, Math.max(500, Math.floor(KMEANS_BUDGET / Math.max(1, k * dims * iters))));
  const pick = fitN < n ? Array.from({ length: fitN }, (_, i) => Math.floor((i * n) / fitN)) : Array.from({ length: n }, (_, i) => i);
  const c = new Float64Array(k * dims);
  const first = pick[Math.floor(r() * pick.length)]!;
  for (let j = 0; j < dims; j++) c[j] = x[first * dims + j]!;
  const best = new Float64Array(pick.length).fill(Infinity);
  for (let m = 1; m < k; m++) {
    let sum = 0;
    pick.forEach((i, pi) => {
      const d = Math.max(0, 1 - dot(x, i * dims, c, (m - 1) * dims, dims));
      if (d < best[pi]!) best[pi] = d;
      sum += best[pi]!;
    });
    let target = r() * sum;
    let chosen = pick[pick.length - 1]!;
    for (let pi = 0; pi < pick.length; pi++) {
      target -= best[pi]!;
      if (target <= 0 && sum > 0) {
        chosen = pick[pi]!;
        break;
      }
    }
    if (sum <= 0) chosen = pick[Math.floor(r() * pick.length)]!;
    for (let j = 0; j < dims; j++) c[m * dims + j] = x[chosen * dims + j]!;
  }
  const assign = (i: number) => {
    let b = 0;
    let bs = -Infinity;
    for (let m = 0; m < k; m++) {
      const s = dot(x, i * dims, c, m * dims, dims);
      if (s > bs) (bs = s), (b = m);
    }
    return b;
  };
  let labels = new Int32Array(pick.length);
  for (let it = 0; it < iters; it++) {
    const next = Int32Array.from(pick, assign);
    if (it > 0 && next.every((v, i) => v === labels[i])) break;
    labels = next;
    const sum = new Float64Array(k * dims);
    const cnt = new Int32Array(k);
    pick.forEach((i, pi) => {
      const m = labels[pi]!;
      cnt[m] = cnt[m]! + 1;
      for (let j = 0; j < dims; j++) sum[m * dims + j] = sum[m * dims + j]! + x[i * dims + j]!;
    });
    for (let m = 0; m < k; m++) {
      if (!cnt[m]) continue;
      let s = 0;
      for (let j = 0; j < dims; j++) s += sum[m * dims + j]! ** 2;
      const inv = 1 / Math.max(Math.sqrt(s), 1e-12);
      for (let j = 0; j < dims; j++) c[m * dims + j] = sum[m * dims + j]! * inv;
    }
  }
  return Array.from({ length: n }, (_, i) => assign(i));
}

/** Near-duplicate pairs (cosine above 0.98) and outliers (far from their 5 nearest neighbours), as the worker finds them. */
export function quality(x: Float32Array, n: number, dims: number): { duplicates: [number, number, number][]; outliers: number[] } | undefined {
  if ((n * n * dims) / 2 > QUALITY_BUDGET) return undefined;
  const kk = Math.min(5, n - 1);
  const tops = Array.from({ length: n }, () => [] as number[]);
  const push = (t: number[], s: number) => {
    if (t.length < kk) {
      t.push(s);
      t.sort((a, b) => a - b);
    } else if (kk > 0 && s > t[0]!) {
      t[0] = s;
      t.sort((a, b) => a - b);
    }
  };
  const duplicates: [number, number, number][] = [];
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const s = dot(x, i * dims, x, j * dims, dims);
      push(tops[i]!, s);
      push(tops[j]!, s);
      if (s > DUPLICATE && duplicates.length < MAX_DUPLICATES) duplicates.push([i, j, Math.round(s * 10000) / 10000]);
    }
  const outliers: number[] = [];
  if (n >= 8 && kk > 0) {
    const knn = tops.map((t) => t.reduce((a, b) => a + b, 0) / t.length);
    const median = (v: number[]) => {
      const s = [...v].sort((a, b) => a - b);
      const h = s.length >> 1;
      return s.length % 2 ? s[h]! : (s[h - 1]! + s[h]!) / 2;
    };
    const med = median(knn);
    const mad = median(knn.map((v) => Math.abs(v - med))) || 1e-6;
    const z = knn.map((v) => (med - v) / (1.4826 * mad));
    outliers.push(...z.map((v, i) => [v, i] as const).filter(([v]) => v > 3.5).sort((a, b) => b[0] - a[0]).slice(0, MAX_OUTLIERS).map(([, i]) => i));
  }
  return { duplicates, outliers };
}

const r5 = (v: number) => Math.round(v * 100000) / 100000;
const r7 = (v: number) => Math.round(v * 1e7) / 1e7;

/** The whole map of one vector set, in the worker's shape. */
export function coreVecmap(data: Float32Array, n: number, dims: number, key: string): CoreMap {
  if (n < 2) throw new Error("The map needs at least 2 vectors");
  const x = unitRows(data, n, dims);
  const p = pca2(x, n, dims);
  const k = n >= 6 ? Math.min(12, Math.max(2, Math.round(Math.sqrt(n / 2)))) : 1;
  const clusters = kmeans(x, n, dims, k);
  const q = quality(x, n, dims);
  return {
    key, method: "pca", n, dims,
    coords: p.coords.map(([a, b]) => [r5(a), r5(b)]),
    clusters,
    duplicates: q?.duplicates ?? [],
    outliers: q?.outliers ?? [],
    explained: p.explained,
    mean: Array.from(p.mean, r7),
    axes: p.axes.map((a) => Array.from(a, r7)),
    engine: "core",
    ...(q ? {} : { hintsSkipped: true }),
  };
}
