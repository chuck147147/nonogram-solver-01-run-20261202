import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';

type Line = { cells: number[]; clues: number[] };
type Puzzle = { w: number; h: number; rows: number[][]; cols: number[][] };

function parse(path: string): Puzzle {
  const t = readFileSync(path, 'utf8').trim().split(/\s+/).map(Number);
  let p = 0;
  const w = t[p++], h = t[p++];
  const take = (n: number) => Array.from({ length: n }, () => {
    const k = t[p++]; return Array.from({ length: k }, () => t[p++]);
  });
  return { w, h, rows: take(h), cols: take(w) };
}

function placements(cells: number[], clues: number[]): { possible: Uint8Array; forced: Uint8Array; count: number } {
  const n = cells.length, possible = new Uint8Array(n), common = new Uint8Array(n);
  const starts: number[] = [];
  let count = 0;
  const suffix = new Int16Array(clues.length + 1);
  for (let i = clues.length - 1; i >= 0; i--) suffix[i] = suffix[i + 1] + clues[i] + (i + 1 < clues.length ? 1 : 0);
  function walk(ci: number, pos: number): void {
    if (ci === clues.length) {
      for (let q = pos; q < n; q++) if (cells[q] === 1) return;
      count++;
      const filled = new Uint8Array(n);
      for (let j = 0; j < starts.length; j++) for (let q = starts[j]; q < starts[j] + clues[j]; q++) filled[q] = 1;
      for (let q = 0; q < n; q++) { if (filled[q]) possible[q] = 1; if (count === 1) common[q] = filled[q]; else common[q] &= filled[q]; }
      return;
    }
    const len = clues[ci], max = n - suffix[ci];
    for (let s = pos; s <= max; s++) {
      let ok = true;
      for (let q = pos; q < s; q++) if (cells[q] === 1) { ok = false; break; }
      if (!ok) break;
      for (let q = s; q < s + len; q++) if (cells[q] === 0) { ok = false; break; }
      if (!ok) continue;
      starts.push(s); walk(ci + 1, s + len + 1); starts.pop();
    }
  }
  walk(0, 0);
  return { possible, forced: common, count };
}

function solve(puz: Puzzle): number[][] | null {
  const { w, h, rows, cols } = puz;
  const lines: Line[] = [];
  for (let y = 0; y < h; y++) lines.push({ cells: Array.from({ length: w }, (_, x) => y * w + x), clues: rows[y] });
  for (let x = 0; x < w; x++) lines.push({ cells: Array.from({ length: h }, (_, y) => y * w + x), clues: cols[x] });
  const root = new Int8Array(w * h); root.fill(-1);
  const budget = w <= 30 ? 1000 : w <= 50 ? 150 : 60;
  let nodes = 0;

  function propagate(state: Int8Array): boolean {
    let changed = true;
    while (changed) {
      changed = false;
      for (const line of lines) {
        const a = new Int8Array(line.cells.length);
        for (let i = 0; i < a.length; i++) a[i] = state[line.cells[i]];
        const r = placements(a, line.clues);
        if (!r.count) return false;
        for (let i = 0; i < a.length; i++) {
          const v = r.forced[i] ? 1 : r.possible[i] ? -1 : 0, cell = line.cells[i];
          if (v !== -1) {
            if (state[cell] !== -1 && state[cell] !== v) return false;
            if (state[cell] === -1) { state[cell] = v; changed = true; }
          }
        }
      }
    }
    return true;
  }
  function choose(state: Int8Array): number {
    let best = -1, bestScore = -1;
    // Favor unknown cells in lines with the fewest legal placements.
    const scores = new Float64Array(state.length);
    for (const line of lines) {
      let unknown = 0; const a = new Int8Array(line.cells.length);
      for (let i = 0; i < a.length; i++) { a[i] = state[line.cells[i]]; if (a[i] < 0) unknown++; }
      if (!unknown) continue;
      const count = placements(a, line.clues).count;
      const score = 100000 / Math.max(1, count) + (line.cells.length - unknown) * 0.01;
      for (const cell of line.cells) if (state[cell] < 0) scores[cell] += Math.min(30000, score);
    }
    for (let i = 0; i < state.length; i++) if (state[i] < 0 && scores[i] > bestScore) { best = i; bestScore = scores[i]; }
    return best;
  }
  function search(state: Int8Array): Int8Array | null {
    if (nodes >= budget) return null;
    nodes++;
    if (!propagate(state)) return null;
    const cell = choose(state);
    if (cell < 0) return state;
    for (const v of [1, 0]) {
      const next = state.slice(); next[cell] = v;
      const result = search(next);
      if (result) return result;
      if (nodes >= budget) break;
    }
    return null;
  }

  // Root failed-literal probes are deterministic and consume no DFS node budget.
  if (propagate(root)) {
    let probes = 0;
    for (let c = 0; c < root.length && probes < 2; c++) if (root[c] < 0) {
      probes++;
      for (const v of [1, 0]) { const trial = root.slice(); trial[c] = v; if (!propagate(trial)) { root[c] = 1 - v; if (!propagate(root)) return null; break; } }
    }
  } else return null;
  const answer = search(root);
  if (!answer) return null;
  const grid: number[][] = [];
  for (let y = 0; y < h; y++) grid.push(Array.from(answer.slice(y * w, (y + 1) * w)));
  return grid;
}

const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (let i = 1; i <= 10; i++) {
  const id = `i${String(i).padStart(3, '0')}`;
  try {
    const puzzle = parse(`${inputDir}/${id}/puzzle.txt`), answer = solve(puzzle);
    if (answer) {
      mkdirSync(`${outputDir}/${id}`, { recursive: true });
      writeFileSync(`${outputDir}/${id}/solution.txt`, answer.map(row => row.map(v => v ? '#' : '.').join('')).join('\n') + '\n');
    }
  } catch { /* absent input or unsolved puzzle */ }
}
