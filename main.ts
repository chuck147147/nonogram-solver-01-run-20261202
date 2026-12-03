import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

type Puzzle = { w: number; h: number; rows: number[][]; cols: number[][] };
type Line = { cells: number[]; clues: number[] };

function parse(path: string): Puzzle {
  const lines = readFileSync(path, 'utf8').trim().split(/\r?\n/).map(line => line.trim().split(/\s+/).map(Number));
  let at = 0;
  const [w, h] = lines[at++];
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) throw new Error('invalid dimensions');
  function readClues(n: number): number[][] {
    const result: number[][] = [];
    for (let i = 0; i < n; i++) {
      const encoded = lines[at++];
      if (!encoded || encoded.some(v => !Number.isInteger(v))) throw new Error('invalid clue');
      // The practice set stores each clue as the list of segment lengths.
      const clue = encoded;
      if (clue.some(v => v < 1)) throw new Error('invalid clue');
      result.push(clue);
    }
    return result;
  }
  const rows = readClues(h), cols = readClues(w);
  if (at !== lines.length) throw new Error('unexpected trailing input');
  return { w, h, rows, cols };
}

// Count legal placements by dynamic programming and derive the same per-cell
// masks as enumerating every placement individually.
function placements(cells: ArrayLike<number>, clues: number[]) {
  const n = cells.length;
  const canBeBlack = new Uint8Array(n);
  const forcedBlack = new Uint8Array(n);
  const m = clues.length;
  const minRequired = new Int32Array(m + 1);
  for (let i = m - 1; i >= 0; i--) minRequired[i] = minRequired[i + 1] + clues[i] + (i + 1 < m ? 1 : 0);
  const prefixWhite = new Int32Array(n + 1), prefixBlack = new Int32Array(n + 1);
  for (let p = 0; p < n; p++) {
    prefixWhite[p + 1] = prefixWhite[p] + (cells[p] === 0 ? 1 : 0);
    prefixBlack[p + 1] = prefixBlack[p] + (cells[p] === 1 ? 1 : 0);
  }
  const ways = Array.from({ length: m + 1 }, () => new Float64Array(n + 2));
  for (let pos = 0; pos <= n; pos++) ways[m][pos] = prefixBlack[n] === prefixBlack[pos] ? 1 : 0;
  for (let ci = m - 1; ci >= 0; ci--) {
    const len = clues[ci], row = ways[ci], next = ways[ci + 1];
    for (let pos = n; pos >= 0; pos--) {
      const last = n - minRequired[ci];
      let total = 0;
      for (let start = pos; start <= last; start++) {
        if (prefixBlack[start] !== prefixBlack[pos]) break;
        const end = start + len;
        if (prefixWhite[end] !== prefixWhite[start]) continue;
        if (end < n && cells[end] === 1) continue;
        total += next[Math.min(n, end + 1)];
      }
      row[pos] = total;
    }
  }
  const count = ways[0][0];
  if (count > 0) {
    const prefixes = Array.from({ length: m + 1 }, () => new Float64Array(n + 1));
    prefixes[0][0] = 1;
    for (let ci = 0; ci < m; ci++) {
      const len = clues[ci], last = n - minRequired[ci];
      for (let pos = 0; pos <= n; pos++) {
        const before = prefixes[ci][pos];
        if (before === 0) continue;
        for (let start = pos; start <= last; start++) {
          if (prefixBlack[start] !== prefixBlack[pos]) break;
          const end = start + len;
          if (prefixWhite[end] !== prefixWhite[start] || (end < n && cells[end] === 1)) continue;
          prefixes[ci + 1][Math.min(n, end + 1)] += before;
        }
      }
    }
    const coveredWays = new Float64Array(n);
    for (let ci = 0; ci < m; ci++) {
      const len = clues[ci], last = n - minRequired[ci];
      for (let pos = 0; pos <= last; pos++) {
        const prefixCount = prefixes[ci][pos];
        if (prefixCount === 0) continue;
        for (let start = pos; start <= last; start++) {
          if (prefixBlack[start] !== prefixBlack[pos]) break;
          const end = start + len;
          if (prefixWhite[end] !== prefixWhite[start] || (end < n && cells[end] === 1)) continue;
          const suffixes = ways[ci + 1][Math.min(n, end + 1)];
          if (suffixes === 0) continue;
          const arrangements = prefixCount * suffixes;
          for (let p = start; p < end; p++) {
            canBeBlack[p] = 1;
            coveredWays[p] += arrangements;
          }
        }
      }
    }
    for (let p = 0; p < n; p++) if (coveredWays[p] === count) forcedBlack[p] = 1;
  }
  return { canBeBlack, forcedBlack, count };
}

function solve(puzzle: Puzzle): number[][] | null {
  const { w, h, rows, cols } = puzzle;
  const lines: Line[] = [];
  for (let y = 0; y < h; y++) lines.push({ cells: Array.from({ length: w }, (_, x) => y * w + x), clues: rows[y] });
  for (let x = 0; x < w; x++) lines.push({ cells: Array.from({ length: h }, (_, y) => y * w + x), clues: cols[x] });
  const budget = Math.max(w, h) <= 30 ? 1000 : Math.max(w, h) <= 50 ? 150 : 60;

  function propagate(state: Int8Array): boolean {
    let changed = true;
    while (changed) {
      changed = false;
      for (const line of lines) {
        const lineState = new Int8Array(line.cells.length);
        for (let i = 0; i < line.cells.length; i++) lineState[i] = state[line.cells[i]];
        const result = placements(lineState, line.clues);
        if (result.count === 0) return false;
        for (let i = 0; i < line.cells.length; i++) {
          const cell = line.cells[i];
          const value = result.forcedBlack[i] ? 1 : result.canBeBlack[i] ? -1 : 0;
          if (value < 0) continue;
          if (state[cell] >= 0 && state[cell] !== value) return false;
          if (state[cell] < 0) { state[cell] = value; changed = true; }
        }
      }
    }
    return true;
  }

  function choose(state: Int8Array): number {
    let bestCell = -1, bestCount = Number.POSITIVE_INFINITY;
    for (const line of lines) {
      const lineState = new Int8Array(line.cells.length);
      let unknown = 0;
      for (let i = 0; i < line.cells.length; i++) {
        lineState[i] = state[line.cells[i]];
        if (lineState[i] < 0) unknown++;
      }
      if (unknown === 0) continue;
      const count = placements(lineState, line.clues).count;
      if (count < bestCount) {
        bestCount = count;
        let distance = Number.POSITIVE_INFINITY;
        for (let i = 0; i < line.cells.length; i++) if (state[line.cells[i]] < 0) {
          const d = Math.abs(i - (line.cells.length - 1) / 2);
          if (d < distance) { distance = d; bestCell = line.cells[i]; }
        }
      }
    }
    return bestCell;
  }

  let nodes = 0;
  function search(state: Int8Array): Int8Array | null {
    if (nodes >= budget) return null;
    nodes++;
    if (!propagate(state)) return null;
    const cell = choose(state);
    if (cell < 0) return state;
    for (const value of [1, 0]) {
      const next = state.slice();
      next[cell] = value;
      const answer = search(next);
      if (answer) return answer;
      if (nodes >= budget) break;
    }
    return null;
  }

  const root = new Int8Array(w * h);
  root.fill(-1);
  if (!propagate(root)) return null;
  let probes = 0;
  for (let cell = 0; cell < root.length && probes < 2; cell++) {
    if (root[cell] >= 0) continue;
    probes++;
    for (const value of [1, 0]) {
      const trial = root.slice();
      trial[cell] = value;
      if (!propagate(trial)) {
        root[cell] = 1 - value;
        if (!propagate(root)) return null;
        break;
      }
    }
  }
  const answer = search(root);
  if (!answer) return null;
  return Array.from({ length: h }, (_, y) => Array.from(answer.slice(y * w, (y + 1) * w)));
}

const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (let i = 1; i <= 10; i++) {
  const id = `i${String(i).padStart(3, '0')}`;
  try {
    const puzzle = parse(`${inputDir}/${id}/puzzle.txt`);
    const answer = solve(puzzle);
    if (answer) {
      mkdirSync(`${outputDir}/${id}`, { recursive: true });
      writeFileSync(`${outputDir}/${id}/solution.txt`, answer.map(row => row.map(v => v === 1 ? '#' : '.').join('')).join('\n') + '\n');
    }
  } catch {
    // Missing, malformed, or unsolved puzzle: leave its output absent.
  }
}
