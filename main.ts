// Rubik's Cube solver: Kociemba two-phase, optimal by iterative deepening.
//
// Reads /input/<id>/cube.txt (54-letter Kociemba facelet string, faces U R F D L B)
// and writes /output/<id>/solution.txt (moves separated by spaces, half-turn metric).
// Every cube here is a random 16-18 move scramble, so the optimal solution is short.
// The search is nested IDA*: phase 1 is enumerated with a tight bound (the phase-1
// depth itself), and each G1 state it reaches is finished by a phase-2 IDA* that
// finds its shortest completion. Phase-1 depths are tried from the lower bound
// upward, most promising G1 states first, keeping the best total found; when the
// search completes without hitting a node/path cap, that best is proven optimal.
//
// Deterministic: all budgets are node counts, never the wall clock; no randomness,
// no clock reads, fixed move order. Runs on Node 22 native TypeScript
// (erasable syntax only: no enums, namespaces or parameter properties).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const F = 'URFDLB';
// Basic quarter turns in cubie form [cp, co, ep, eo], faces U R F D L B
// (Kociemba / cubejs canonical tables).
const BCP = [
  [3, 0, 1, 2, 4, 5, 6, 7], [4, 1, 2, 0, 7, 5, 6, 3], [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4], [0, 2, 6, 3, 4, 1, 5, 7], [0, 1, 3, 7, 4, 5, 2, 6]];
const BCO = [
  [0, 0, 0, 0, 0, 0, 0, 0], [2, 0, 0, 1, 1, 0, 0, 2], [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0], [0, 1, 2, 0, 0, 2, 1, 0], [0, 0, 1, 2, 0, 0, 2, 1]];
const BEP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7]];
const BEO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1]];
// Facelet indices of each corner / edge position (face*9 + n - 1).
const CF = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EF = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CC = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EC = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK[n] = [];
  for (let k = 0; k <= 4; k++) {
    let r = 1;
    for (let i = 0; i < k; i++) r = r * (n - i) / (i + 1);
    CNK[n][k] = r;
  }
}

type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

// Compose two cubie moves: a then b.
function compose(a: Cubie, b: Cubie): Cubie {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = a.cp[b.cp[i]]; co[i] = (a.co[b.cp[i]] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = a.ep[b.ep[i]]; eo[i] = (a.eo[b.ep[i]] + b.eo[i]) % 2; }
  return { cp, co, ep, eo };
}

// The 18 moves (face*3 + power: 0 quarter, 1 half, 2 counter-quarter).
const MV: Cubie[] = [];
for (let f = 0; f < 6; f++) {
  let cur: Cubie = { cp: BCP[f].slice(), co: BCO[f].slice(), ep: BEP[f].slice(), eo: BEO[f].slice() };
  for (let p = 0; p < 3; p++) {
    MV[f * 3 + p] = { cp: cur.cp.slice(), co: cur.co.slice(), ep: cur.ep.slice(), eo: cur.eo.slice() };
    cur = compose(cur, { cp: BCP[f], co: BCO[f], ep: BEP[f], eo: BEO[f] });
  }
}
const INV = MV.map((_, m) => ((m / 3) | 0) * 3 + (2 - (m % 3)));
const moveName = (m: number): string => F[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---- facelet string <-> cubie ----
function toFacelets(st: Cubie): string {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = F[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++)
    out[CF[i][(n + st.co[i]) % 3]] = CC[st.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++)
    out[EF[i][(n + st.eo[i]) % 2]] = EC[st.ep[i]][n];
  return out.join('');
}
function fromFacelets(s: string): Cubie | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== F[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set<number>(), seenE = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CF[i][ori]] !== 'U' && s[CF[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c1 = s[CF[i][(ori + 1) % 3]], c2 = s[CF[i][(ori + 2) % 3]];
    const j = CC.findIndex((cc) => cc[0] === s[CF[i][ori]] && cc[1] === c1 && cc[2] === c2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EF[i][0]], b = s[EF[i][1]];
    let j = EC.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EC.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  const st = { cp, co, ep, eo };
  if (toFacelets(st) !== s) return null;
  return st;
}

// ---- coordinates ----
function twistOf(co: number[]): number { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; }
function twistToCo(t: number, co: number[]): void {
  let s = 0;
  for (let i = 0; i < 7; i++) { co[i] = t % 3; t = (t / 3) | 0; s += co[i]; }
  co[7] = (3 - (s % 3)) % 3;
}
function flipOf(eo: number[]): number { let f = 0; for (let i = 10; i >= 0; i--) f = f * 2 + eo[i]; return f; }
function flipToEo(f: number, eo: number[]): void {
  let s = 0;
  for (let i = 0; i < 11; i++) { eo[i] = f & 1; f >>= 1; s += eo[i]; }
  eo[11] = s % 2;
}
// Rank of the 4 positions holding the UD-slice edges (cubies 8..11); solved = 494.
function sliceRank(ep: number[]): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return CNK[pos[0]][1] + CNK[pos[1]][2] + CNK[pos[2]][3] + CNK[pos[3]][4];
}
function sliceToEp(r: number, ep: number[]): void {
  let p4 = 11; while (CNK[p4][4] > r) p4--; r -= CNK[p4][4];
  let p3 = p4 - 1; while (CNK[p3][3] > r) p3--; r -= CNK[p3][3];
  let p2 = p3 - 1; while (CNK[p2][2] > r) p2--; r -= CNK[p2][2];
  let p1 = p2 - 1; while (CNK[p1][1] > r) p1--; r -= CNK[p1][1];
  let a = 0, b = 8;
  for (let i = 0; i < 12; i++) {
    if (i === p1 || i === p2 || i === p3 || i === p4) ep[i] = b++;
    else ep[i] = a++;
  }
}
function permRank(p: number[], n: number): number {
  let r = 0;
  for (let i = 0; i < n - 1; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    r += c * FACT[n - 1 - i];
  }
  return r;
}
function permUnrank(r: number, n: number, out: number[]): void {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i], idx = (r / f) | 0;
    r %= f;
    out[i] = avail.splice(idx, 1)[0];
  }
}
const spTmp = [0, 0, 0, 0];
function spRank(ep: number[]): number {
  for (let i = 0; i < 4; i++) spTmp[i] = ep[8 + i] - 8;
  return permRank(spTmp, 4);
}

// ---- move + pruning tables (built once, deterministically, at startup) ----
let TW: Uint16Array, FL: Uint16Array, SL: Uint16Array;
let CP2: Uint16Array, EP2: Uint16Array, SP2: Uint16Array;
let pTS: Uint8Array, pFS: Uint8Array, pCS: Uint8Array, pES: Uint8Array, pTF: Uint8Array;
// Phase-2 moves (G1 = <U,D,R2,L2,F2,B2>): U U2 U' D D2 D' R2 L2 F2 B2.
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const OPP = [3, 4, 5, 0, 1, 2];
const NON_G1 = [3, 5, 6, 8, 12, 14, 15, 17];

const S: Cubie = {
  cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
  ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};
const T: Cubie = {
  cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12),
};
function applyScratch(m: number): void {
  const mv = MV[m];
  for (let i = 0; i < 8; i++) { T.cp[i] = S.cp[mv.cp[i]]; T.co[i] = (S.co[mv.cp[i]] + mv.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { T.ep[i] = S.ep[mv.ep[i]]; T.eo[i] = (S.eo[mv.ep[i]] + mv.eo[i]) % 2; }
  for (let i = 0; i < 8; i++) { S.cp[i] = T.cp[i]; S.co[i] = T.co[i]; }
  for (let i = 0; i < 12; i++) { S.ep[i] = T.ep[i]; S.eo[i] = T.eo[i]; }
}
function resetScratch(co: number[] | null, eo: number[] | null, ep: number[] | null, cp: number[] | null): void {
  for (let i = 0; i < 8; i++) { S.cp[i] = cp ? cp[i] : i; S.co[i] = co ? co[i] : 0; }
  for (let i = 0; i < 12; i++) { S.ep[i] = ep ? ep[i] : i; S.eo[i] = eo ? eo[i] : 0; }
}
function buildPrune(n1: number, n2: number, root2: number,
  T1: Uint16Array, T2: Uint16Array, nm: number): Uint8Array {
  const t = new Uint8Array(n1 * n2).fill(255);
  const q = new Int32Array(n1 * n2);
  t[root2] = 0; q[0] = root2;
  let qh = 0, qt = 1;
  while (qh < qt) {
    const idx = q[qh++], d = t[idx], c1 = (idx / n2) | 0, c2 = idx % n2;
    const b1 = c1 * nm, b2 = c2 * nm;
    for (let m = 0; m < nm; m++) {
      const ni = T1[b1 + m] * n2 + T2[b2 + m];
      if (t[ni] === 255) { t[ni] = d + 1; q[qt++] = ni; }
    }
  }
  return t;
}
function buildTables(): void {
  TW = new Uint16Array(2187 * 18);
  FL = new Uint16Array(2048 * 18);
  SL = new Uint16Array(495 * 18);
  CP2 = new Uint16Array(40320 * 10);
  EP2 = new Uint16Array(40320 * 10);
  SP2 = new Uint16Array(24 * 10);
  const co = new Array(8), eo = new Array(12), ep = new Array(12), cp = new Array(8), tmp = new Array(8);
  for (let t = 0; t < 2187; t++) {
    twistToCo(t, co);
    for (let m = 0; m < 18; m++) { resetScratch(co, null, null, null); applyScratch(m); TW[t * 18 + m] = twistOf(S.co); }
  }
  for (let f = 0; f < 2048; f++) {
    flipToEo(f, eo);
    for (let m = 0; m < 18; m++) { resetScratch(null, eo, null, null); applyScratch(m); FL[f * 18 + m] = flipOf(S.eo); }
  }
  for (let s = 0; s < 495; s++) {
    sliceToEp(s, ep);
    for (let m = 0; m < 18; m++) { resetScratch(null, null, ep, null); applyScratch(m); SL[s * 18 + m] = sliceRank(S.ep); }
  }
  for (let r = 0; r < 40320; r++) {
    permUnrank(r, 8, cp);
    for (let k = 0; k < 10; k++) { resetScratch(null, null, null, cp); applyScratch(P2[k]); CP2[r * 10 + k] = permRank(S.cp, 8); }
    permUnrank(r, 8, tmp);
    for (let i = 0; i < 8; i++) ep[i] = tmp[i];
    for (let i = 8; i < 12; i++) ep[i] = i;
    for (let k = 0; k < 10; k++) { resetScratch(null, null, ep, null); applyScratch(P2[k]); EP2[r * 10 + k] = permRank(S.ep, 8); }
  }
  for (let r = 0; r < 24; r++) {
    permUnrank(r, 4, tmp);
    for (let i = 0; i < 8; i++) ep[i] = i;
    for (let i = 0; i < 4; i++) ep[8 + i] = tmp[i] + 8;
    for (let k = 0; k < 10; k++) { resetScratch(null, null, ep, null); applyScratch(P2[k]); SP2[r * 10 + k] = spRank(S.ep); }
  }
  pTS = buildPrune(2187, 495, 494, TW, SL, 18);
  pFS = buildPrune(2048, 495, 494, FL, SL, 18);
  pTF = buildPrune(2187, 2048, 0, TW, FL, 18);
  pCS = buildPrune(40320, 24, 0, CP2, SP2, 10);
  pES = buildPrune(40320, 24, 0, EP2, SP2, 10);
}

// ---- search ----
let Wcp: number[], Wco: number[], Wep: number[], Weo: number[];
let path1: number[] = [], path2: number[] = [];
let nodes = 0, budget = 0, aborted = false;
const NODE_BUDGET = 25000000;
const MAX_P1_PATHS = 2500;

function applyW(m: number): void {
  const mv = MV[m];
  for (let i = 0; i < 8; i++) { T.cp[i] = Wcp[mv.cp[i]]; T.co[i] = (Wco[mv.cp[i]] + mv.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { T.ep[i] = Wep[mv.ep[i]]; T.eo[i] = (Weo[mv.ep[i]] + mv.eo[i]) % 2; }
  for (let i = 0; i < 8; i++) { Wcp[i] = T.cp[i]; Wco[i] = T.co[i]; }
  for (let i = 0; i < 12; i++) { Wep[i] = T.ep[i]; Weo[i] = T.eo[i]; }
}

function dfs2(depth: number, maxD: number, prev: number, c: number, e: number, s: number): boolean {
  nodes++;
  if (nodes > budget) { aborted = true; return false; }
  if (c === 0 && e === 0 && s === 0) return true;
  const h2 = Math.max(pCS[c * 24 + s], pES[e * 24 + s]);
  if (depth + h2 > maxD) return false;
  for (let k = 0; k < 10; k++) {
    const m = P2[k], face = (m / 3) | 0;
    if (face === prev) continue;
    if (prev >= 0 && OPP[face] === prev && face < prev) continue;
    path2.push(m);
    if (dfs2(depth + 1, maxD, face, CP2[c * 10 + k], EP2[e * 10 + k], SP2[s * 10 + k])) return true;
    path2.pop();
    if (aborted) return false;
  }
  return false;
}

// Shortest phase-2 solution (length <= maxD) for a G1 state, or null.
// Iterates the phase-2 depth from its lower bound upward, so the first
// solution found is the shortest one for this state.
function phase2(c: number, e: number, s: number, maxD: number): number[] | null {
  const h2 = Math.max(pCS[c * 24 + s], pES[e * 24 + s]);
  for (let d2 = h2; d2 <= maxD; d2++) {
    path2 = [];
    if (dfs2(0, d2, -1, c, e, s)) return path2.slice();
    if (aborted) return null;
  }
  return null;
}

type P1Hit = { moves: number[]; c: number; e: number; s: number; h2: number };
let hits: P1Hit[] = [];

// Enumerate phase-1 paths (bound d1) that reach G1. Every G1 visit is recorded
// with its G1 coordinates and phase-2 lower bound; from a G1 node the search
// continues with non-G1 moves only (a G1 move there is phase 2's job, already
// tried at this node). The tight bound steers the search to G1, which a flat
// search on total length cannot do: the phase-1 heuristic (max 9) never bites
// against a loose total bound, so that search wanders and finds nothing.
function enumP1(depth: number, d1: number, prev: number, tw: number, fl: number, sl: number): void {
  nodes++;
  if (nodes > budget) { aborted = true; return; }
  if (hits.length >= MAX_P1_PATHS) return;
  const h1 = Math.max(pTS[tw * 495 + sl], pFS[fl * 495 + sl], pTF[tw * 2048 + fl]);
  if (depth + h1 > d1) return;
  if (h1 === 0) {
    const c = permRank(Wcp, 8), e = permRank(Wep, 8), s = spRank(Wep);
    hits.push({ moves: path1.slice(), c, e, s, h2: Math.max(pCS[c * 24 + s], pES[e * 24 + s]) });
    if (depth >= d1 || hits.length >= MAX_P1_PATHS) return;
    for (const m of NON_G1) {
      const face = (m / 3) | 0;
      if (face === prev) continue;
      if (prev >= 0 && OPP[face] === prev && face < prev) continue;
      applyW(m); path1.push(m);
      enumP1(depth + 1, d1, face, TW[tw * 18 + m], FL[fl * 18 + m], SL[sl * 18 + m]);
      path1.pop(); applyW(INV[m]);
      if (aborted || hits.length >= MAX_P1_PATHS) return;
    }
    return;
  }
  if (depth >= d1) return;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prev) continue;
    if (prev >= 0 && OPP[face] === prev && face < prev) continue;
    applyW(m); path1.push(m);
    enumP1(depth + 1, d1, face, TW[tw * 18 + m], FL[fl * 18 + m], SL[sl * 18 + m]);
    path1.pop(); applyW(INV[m]);
    if (aborted || hits.length >= MAX_P1_PATHS) return;
  }
}

function verifySolve(st: Cubie, moves: number[]): boolean {
  const cp = st.cp.slice(), co = st.co.slice(), ep = st.ep.slice(), eo = st.eo.slice();
  for (const m of moves) {
    const mv = MV[m];
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let i = 0; i < 8; i++) { ncp[i] = cp[mv.cp[i]]; nco[i] = (co[mv.cp[i]] + mv.co[i]) % 3; }
    for (let i = 0; i < 12; i++) { nep[i] = ep[mv.ep[i]]; neo[i] = (eo[mv.ep[i]] + mv.eo[i]) % 2; }
    for (let i = 0; i < 8; i++) { cp[i] = ncp[i]; co[i] = nco[i]; }
    for (let i = 0; i < 12; i++) { ep[i] = nep[i]; eo[i] = neo[i]; }
  }
  for (let i = 0; i < 8; i++) if (cp[i] !== i || co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (ep[i] !== i || eo[i] !== 0) return false;
  return true;
}

function solveOne(facelets: string): { moves: number[]; optimal: boolean } | null {
  const st = fromFacelets(facelets);
  if (!st) return null;
  Wcp = st.cp.slice(); Wco = st.co.slice(); Wep = st.ep.slice(); Weo = st.eo.slice();
  const tw = twistOf(Wco), fl = flipOf(Weo), sl = sliceRank(Wep);
  const lb = Math.max(pTS[tw * 495 + sl], pFS[fl * 495 + sl], pTF[tw * 2048 + fl]);
  nodes = 0; budget = NODE_BUDGET; aborted = false;
  let best: number[] | null = null, bestLen = 99, complete = true;
  for (let d1 = lb; d1 <= 12 && d1 < bestLen; d1++) {
    hits = []; path1 = [];
    enumP1(0, d1, -1, tw, fl, sl);
    if (aborted) { complete = false; break; }
    if (hits.length >= MAX_P1_PATHS) complete = false;
    // Most promising G1 states first (shortest lower bound on the total).
    hits.sort((a, b) => (a.moves.length + a.h2) - (b.moves.length + b.h2));
    for (const h of hits) {
      const d1len = h.moves.length;
      if (d1len + h.h2 >= bestLen) break; // sorted: no later hit can beat best
      const sol2 = phase2(h.c, h.e, h.s, Math.min(18, bestLen - 1 - d1len));
      if (aborted) { complete = false; break; }
      if (sol2) {
        const total = d1len + sol2.length;
        if (total < bestLen) { bestLen = total; best = h.moves.concat(sol2); }
      }
    }
    if (aborted) { complete = false; break; }
  }
  if (best && verifySolve(st, best)) return { moves: best, optimal: complete };
  return best ? { moves: best, optimal: false } : null;
}

// ---- main ----
const IN = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
buildTables();
for (const id of readdirSync(IN).sort()) {
  let text = '';
  try { text = readFileSync(join(IN, id, 'cube.txt'), 'utf8').trim(); } catch { text = ''; }
  const res = text ? solveOne(text) : null;
  const moves = res ? res.moves : [];
  mkdirSync(join(OUT, id), { recursive: true });
  writeFileSync(join(OUT, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
