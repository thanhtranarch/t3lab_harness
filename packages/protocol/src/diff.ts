/**
 * A small line diff for the change set review (5.8). Common start and end lines are
 * cut first, then the middle is compared with Myers' O(ND) algorithm (D = number of
 * changed lines), so time grows with the edits, not with the file size.
 * Safety cap: when D passes MAX_D (a middle that is almost entirely different, where the
 * saved trace grows as D squared), the middle is shown as all removed, then all added.
 * Within a changed run, removed lines come before added lines.
 */
export interface DiffLine {
  kind: "same" | "add" | "del";
  text: string;
  /** Line number before (same, del) and after (same, add), from 1. */
  a?: number;
  b?: number;
}

const MAX_D = 4000;

export function splitLines(text: string | null): string[] {
  if (text === null || text === "") return [];
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/**
 * Myers shortest edit script of a[s..s+n) against b[s..s+m). Returns ops in order
 * (0 same, 1 delete from a, 2 insert from b), or null when D passes MAX_D.
 */
function myers(a: string[], b: string[], s: number, n: number, m: number): Uint8Array | null {
  // Intern lines to integers so the inner loop compares numbers.
  const ids = new Map<string, number>();
  const id = (t: string): number => {
    let v = ids.get(t);
    if (v === undefined) ids.set(t, (v = ids.size));
    return v;
  };
  const x = new Int32Array(n);
  const y = new Int32Array(m);
  for (let i = 0; i < n; i++) x[i] = id(a[s + i]!);
  for (let j = 0; j < m; j++) y[j] = id(b[s + j]!);

  const max = Math.min(n + m, MAX_D);
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= max && found < 0; d++) {
    // trace[d] is v before round d, indexed k + d + 1.
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let px = k === -d || (k !== d && v[off + k - 1]! < v[off + k + 1]!) ? v[off + k + 1]! : v[off + k - 1]! + 1;
      let py = px - k;
      while (px < n && py < m && x[px] === y[py]) {
        px++;
        py++;
      }
      v[off + k] = px;
      if (px >= n && py >= m) {
        found = d;
        break;
      }
    }
  }
  if (found < 0) return null;

  const rev: number[] = [];
  let px = n;
  let py = m;
  for (let d = found; d > 0; d--) {
    const prev = trace[d]!;
    const k = px - py;
    const down = k === -d || (k !== d && prev[k - 1 + d + 1]! < prev[k + 1 + d + 1]!);
    const pk = down ? k + 1 : k - 1;
    const sx = prev[pk + d + 1]!;
    const sy = sx - pk;
    const mx = down ? sx : sx + 1;
    while (px > mx) {
      rev.push(0);
      px--;
      py--;
    }
    rev.push(down ? 2 : 1);
    px = sx;
    py = sy;
  }
  while (px > 0) {
    rev.push(0);
    px--;
  }
  const ops = new Uint8Array(rev.length);
  for (let i = 0; i < rev.length; i++) ops[i] = rev[rev.length - 1 - i]!;
  return ops;
}

export function lineDiff(before: string | null, after: string | null): DiffLine[] {
  const a = splitLines(before);
  const b = splitLines(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const out: DiffLine[] = [];
  for (let i = 0; i < start; i++) out.push({ kind: "same", text: a[i]!, a: i + 1, b: i + 1 });

  const n = endA - start;
  const m = endB - start;
  const ops = n === 0 && m === 0 ? new Uint8Array(0) : myers(a, b, start, n, m);
  if (ops === null) {
    for (let i = start; i < endA; i++) out.push({ kind: "del", text: a[i]!, a: i + 1 });
    for (let j = start; j < endB; j++) out.push({ kind: "add", text: b[j]!, b: j + 1 });
  } else {
    let i = start;
    let j = start;
    let dels: DiffLine[] = [];
    let adds: DiffLine[] = [];
    const flush = () => {
      for (const l of dels) out.push(l);
      for (const l of adds) out.push(l);
      dels = [];
      adds = [];
    };
    for (const op of ops) {
      if (op === 0) {
        flush();
        out.push({ kind: "same", text: a[i]!, a: i + 1, b: j + 1 });
        i++;
        j++;
      } else if (op === 1) {
        dels.push({ kind: "del", text: a[i]!, a: i + 1 });
        i++;
      } else {
        adds.push({ kind: "add", text: b[j]!, b: j + 1 });
        j++;
      }
    }
    flush();
  }

  for (let k = 0; k < a.length - endA; k++) out.push({ kind: "same", text: a[endA + k]!, a: endA + k + 1, b: endB + k + 1 });
  return out;
}

/** Lines added and removed. */
export function diffStats(lines: DiffLine[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of lines) {
    if (l.kind === "add") added++;
    else if (l.kind === "del") removed++;
  }
  return { added, removed };
}

/**
 * Groups a diff into hunks with `context` unchanged lines around each change.
 * Unchanged runs between hunks become { skipped: n }.
 */
export function diffHunks(lines: DiffLine[], context = 3): (DiffLine | { skipped: number })[] {
  const keep = new Array<boolean>(lines.length).fill(false);
  lines.forEach((l, i) => {
    if (l.kind === "same") return;
    for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) keep[k] = true;
  });
  const out: (DiffLine | { skipped: number })[] = [];
  let skipped = 0;
  lines.forEach((l, i) => {
    if (keep[i]) {
      if (skipped) out.push({ skipped });
      skipped = 0;
      out.push(l);
    } else skipped++;
  });
  if (skipped) out.push({ skipped });
  return out;
}
