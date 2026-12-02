import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

type Line = { cells: number[]; clues: number[] };
type Puzzle = { w: number; h: number; rows: number[][]; cols: number[][] };

function parse(text: string): Puzzle {
  const lines = text.trimEnd().split(/\r?\n/);
  const [w, h] = lines[0]!.trim().split(/\s+/).map(Number);
  const read = (s: string) => s.trim() === '0' || !s.trim() ? [] : s.trim().split(/\s+/).map(Number);
  return { w: w!, h: h!, rows: lines.slice(1, 1 + h!).map(read), cols: lines.slice(1 + h!, 1 + h! + w!).map(read) };
}

// A compact run automaton per line. State B[k] is before clue k (dots may
// continue); R[k,r] is r filled cells into clue k. After a completed run,
// exactly one empty cell is required before the next run.
const automatonCache = new Map<string, ReturnType<typeof buildAutomaton>>();
function buildAutomaton(clues: number[]) {
  const b: number[] = [];
  const run: number[][] = [];
  let count = clues.length + 1;
  for (let k = 0; k <= clues.length; k++) b[k] = k;
  for (let k = 0; k < clues.length; k++) {
    run[k] = [];
    for (let r = 1; r <= clues[k]!; r++) run[k]![r] = count++;
  }
  const dot = new Int32Array(count).fill(-1), fill = new Int32Array(count).fill(-1);
  for (let k = 0; k <= clues.length; k++) dot[b[k]!] = b[k]!;
  for (let k = 0; k < clues.length; k++) {
    fill[b[k]!] = run[k]![1]!;
    for (let r = 1; r <= clues[k]!; r++) {
      const s = run[k]![r]!;
      if (r < clues[k]!) fill[s] = run[k]![r + 1]!;
      else dot[s] = b[k + 1]!;
    }
  }
  const accept = new Uint8Array(count);
  accept[b[clues.length]!] = 1;
  if (clues.length) accept[run[clues.length - 1]![clues[clues.length - 1]!]!] = 1;
  return { dot, fill, accept, start: b[0]!, states: count };
}
function automaton(clues: number[]) {
  const key = clues.join(',');
  let a = automatonCache.get(key);
  if (!a) { a = buildAutomaton(clues); automatonCache.set(key, a); }
  return a;
}

// Domain bits: 1 empty, 2 filled, 3 unknown. Return per-cell allowed values
// and the number of compatible line strings (saturated for branching).
function analyze(line: Line, withWays = false): { allowed: Uint8Array; ways: number; emptyWays?: number[]; fillWays?: number[] } {
  const n = line.cells.length, a = automaton(line.clues), S = a.states;
  const f = Array.from({ length: n + 1 }, () => new Uint8Array(S));
  f[0]![a.start] = 1;
  for (let i = 0; i < n; i++) {
    const d = line.cells[i]!;
    const cur = f[i]!, next = f[i + 1]!;
    for (let s = 0; s < S; s++) if (cur[s]) {
      if ((d & 1) && a.dot[s]! >= 0) next[a.dot[s]!] = 1;
      if ((d & 2) && a.fill[s]! >= 0) next[a.fill[s]!] = 1;
    }
  }
  const b = Array.from({ length: n + 1 }, () => new Uint8Array(S));
  for (let s = 0; s < S; s++) b[n]![s] = a.accept[s]!;
  for (let i = n - 1; i >= 0; i--) {
    const d = line.cells[i]!;
    for (let s = 0; s < S; s++) {
      b[i]![s] = +(((d & 1) && a.dot[s]! >= 0 && b[i + 1]![a.dot[s]!]!) || ((d & 2) && a.fill[s]! >= 0 && b[i + 1]![a.fill[s]!]!));
    }
  }
  let ways = 0;
  for (let s = 0; s < S; s++) if (f[n]![s] && a.accept[s]) ways++;
  // Reachable accepting-path count is useful as an ordering estimate. Use a
  // count DP only when requested so ordinary propagation stays inexpensive.
  let fw: number[] | undefined, bw: number[] | undefined, emptyWays: number[] | undefined, fillWays: number[] | undefined;
  if (withWays) {
    const cap = 1e9;
    fw = Array(S).fill(0); fw[a.start] = 1;
    for (let i = 0; i < n; i++) {
      const nw = Array<number>(S).fill(0), d = line.cells[i]!;
      for (let s = 0; s < S; s++) if (fw[s]) {
        if ((d & 1) && a.dot[s]! >= 0) nw[a.dot[s]!] = Math.min(cap, nw[a.dot[s]!]! + fw[s]!);
        if ((d & 2) && a.fill[s]! >= 0) nw[a.fill[s]!] = Math.min(cap, nw[a.fill[s]!]! + fw[s]!);
      }
      fw = nw;
    }
    bw = Array(S).fill(0);
    for (let s = 0; s < S; s++) if (a.accept[s]) bw[s] = 1;
    for (let i = n - 1; i >= 0; i--) {
      const nw = Array<number>(S).fill(0), d = line.cells[i]!;
      for (let s = 0; s < S; s++) {
        let v = 0;
        if ((d & 1) && a.dot[s]! >= 0) v += bw[a.dot[s]!]!;
        if ((d & 2) && a.fill[s]! >= 0) v += bw[a.fill[s]!]!;
        nw[s] = Math.min(cap, v);
      }
      bw = nw;
    }
    emptyWays = []; fillWays = [];
    for (let i = 0; i < n; i++) {
      let e = 0, x = 0, d = line.cells[i]!;
      for (let s = 0; s < S; s++) if (fw[s]) {
        if ((d & 1) && a.dot[s]! >= 0) e = Math.min(cap, e + fw[s]! * bw[a.dot[s]!]!);
        if ((d & 2) && a.fill[s]! >= 0) x = Math.min(cap, x + fw[s]! * bw[a.fill[s]!]!);
      }
      emptyWays.push(e); fillWays.push(x);
    }
    ways = 0;
    for (let s = 0; s < S; s++) if (a.accept[s]) ways = Math.min(cap, ways + fw[s]!);
  }
  const allowed = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let e = 0, x = 0, d = line.cells[i]!;
    for (let s = 0; s < S; s++) if (f[i]![s]) {
      if ((d & 1) && a.dot[s]! >= 0 && b[i + 1]![a.dot[s]!]) e = 1;
      if ((d & 2) && a.fill[s]! >= 0 && b[i + 1]![a.fill[s]!]) x = 1;
    }
    allowed[i] = (e ? 1 : 0) | (x ? 2 : 0);
  }
  return { allowed, ways, emptyWays, fillWays };
}

function solve(p: Puzzle): string[] {
  const { w, h } = p, size = w * h;
  const initial = new Uint8Array(size).fill(3);
  const all: Line[] = [];
  for (let r = 0; r < h; r++) all.push({ cells: Array.from({ length: w }, (_, c) => r * w + c), clues: p.rows[r]! });
  for (let c = 0; c < w; c++) all.push({ cells: Array.from({ length: h }, (_, r) => r * w + c), clues: p.cols[c]! });

  const side = Math.max(w, h);
  let budget = side <= 30 ? 1000 : side <= 50 ? 150 : 60;
  let nodes = 0;
  function propagate(dom: Uint8Array, seed?: number): boolean {
    const q: number[] = [], queued = new Uint8Array(h + w);
    let head = 0, tail = 0;
    const push = (id: number) => { if (!queued[id]) { queued[id] = 1; q[tail++] = id; } };
    if (seed === undefined) for (let i = 0; i < h + w; i++) push(i); else push(seed);
    while (head < tail) {
      const id = q[head++]!; queued[id] = 0;
      const line = all[id]!, cells = line.cells.map(i => dom[i]!);
      const result = analyze({ cells, clues: line.clues });
      for (let j = 0; j < cells.length; j++) {
        const cell = line.cells[j]!, val = result.allowed[j]!;
        if (!val) return false;
        const next = dom[cell]! & val;
        if (!next) return false;
        if (next !== dom[cell]) {
          dom[cell] = next;
          push(id);
          // The opposite line is the only line not just processed for this cell.
          const other = id < h ? h + (cell % w) : Math.floor(cell / w);
          push(other);
        }
      }
    }
    return true;
  }

  function choose(dom: Uint8Array): number {
    let bestCell = -1, bestCount = Infinity, bestDensity = -1;
    for (let id = 0; id < h + w; id++) {
      const line = all[id]!;
      let unknown = 0;
      for (const cell of line.cells) if (dom[cell] === 3) unknown++;
      if (unknown === 0) continue;
      const density = line.clues.reduce((a, b) => a + b, 0) / line.cells.length;
      if (unknown < bestCount || (unknown === bestCount && density > bestDensity)) {
        bestCount = unknown; bestDensity = density;
        bestCell = line.cells.find(cell => dom[cell] === 3)!;
      }
    }
    return bestCell;
  }

  function dfs(dom: Uint8Array, depth = 0): Uint8Array | null {
    if (++nodes > budget) return null;
    if (!propagate(dom)) return null;
    let unknown = 0;
    for (let i = 0; i < size; i++) if (dom[i] === 3) unknown++;
    if (!unknown) return dom;

    // Failed-literal probing over a bounded, deterministic set of candidates.
    // A contradiction under either value immediately fixes the other value.
    for (let probe = 0; depth === 0 && probe < 2 && nodes < budget; probe++) {
      const cell = choose(dom);
      if (cell < 0) break;
      let contradiction = 0;
      for (const val of [1, 2]) {
        const trial = dom.slice(); trial[cell] = val;
        if (nodes >= budget) break;
        nodes++;
        if (!propagate(trial)) contradiction |= val;
      }
      if (contradiction === 1 || contradiction === 2) {
        dom[cell] = contradiction === 1 ? 2 : 1;
        if (!propagate(dom)) return null;
        probe = -1;
      } else break;
    }
    const cell = choose(dom);
    if (cell < 0) return null;
    const row = all[Math.floor(cell / w)]!;
    const first = row.clues.reduce((a, b) => a + b, 0) * 2 >= w ? 2 : 1;
    for (const val of [first, first === 1 ? 2 : 1]) {
      const branch = dom.slice(); branch[cell] = val;
      const answer = dfs(branch, depth + 1);
      if (answer) return answer;
    }
    return null;
  }

  const result = dfs(initial);
  const grid = result ?? initial;
  return Array.from({ length: h }, (_, r) => Array.from({ length: w }, (_, c) => (grid[r * w + c]! & 2) ? '#' : '.').join(''));
}

for (const id of readdirSync(INPUT).sort()) {
  const puzzle = parse(readFileSync(join(INPUT, id, 'puzzle.txt'), 'utf8'));
  const rows = solve(puzzle);
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'solution.txt'), rows.join('\n') + '\n');
}
