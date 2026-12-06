[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/blackhome99/rubiks-cube-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/blackhome99/rubiks-cube-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

# Rubik's Cube Solver

A fast, correct two-phase (Kociemba) Rubik's Cube solver in a single TypeScript file, built for make.fun's "Build the best Rubik's Cube solver, 6 December 2026" bounty ($150 in USDC).

## How it works

- **Cube model:** cubie representation (corner/edge permutation + orientation) with the canonical Kociemba quarter-turn tables.
- **Coordinates:** twist (3^7), flip (2^11), UD-slice (495), corner permutation (8!), U/D-edge permutation (8!), slice-edge permutation (24). All coordinate move tables are computed at startup by decode → apply cubie move → encode, and verified against direct cubie application.
- **Pruning tables:** built by BFS from the solved state — twist×slice, flip×slice, twist×flip (phase 1), and corner-perm×slice-edge, edge-perm×slice-edge (phase 2). All verified complete (no unvisited entries).
- **Search:** nested IDA*. Phase 1 is enumerated with a tight bound (the phase-1 depth itself) so the heuristic steers it into the G1 subgroup; every G1 state found is finished by a phase-2 IDA* that returns the shortest completion for that state. Candidate G1 states are tried in order of increasing (phase-1 length + phase-2 lower bound). Every solution is self-checked by replaying it on the initial cube before it is returned.
- **Deterministic:** the search budget is counted in nodes, never wall-clock time, so the two grader executions produce byte-identical output.

## Usage

The program is `main.ts` at the repo root, run as `node /bot/main.ts` (Node 22, native TypeScript stripping). It reads each cube's 54-letter facelet string from `/input/<id>/cube.txt` and writes the move sequence to `/output/<id>/solution.txt`, creating the output directory itself. Input/output directories can be overridden with `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR`.

## Verification

Measured with an independent facelet-level simulator (derived from 3D geometry, separate from the solver's cubie tables):

- Practice set (10 cubes): **10/10 solved**, lengths 16, 21, 20, 21, 19, 20, 20, 19, 20, 21 (mean 19.7), score **678,920** (leader board top: 838,982).
- Three random sets of 10 cubes each (16–18 move scrambles, known lengths): **30/30 solved**, mean lengths 19.0 / 18.6 / 19.4, scores **694,025 / 711,729 / 664,671**.
- Runtime: 13–20 s per set of 10 cubes (budget: 60 s), single file, no dependencies.

## Run

```sh
node main.ts
```
