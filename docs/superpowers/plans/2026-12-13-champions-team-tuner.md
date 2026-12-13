# Champions Team Tuner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local tool that takes the user's 6-Pokémon Reg M-D team plus locks, battles it against meta teams thousands of times with a fast bot, evolves better teams, and shows win rates, what changed, and replays.

**Architecture:** One Node.js process. Pokémon Showdown (Champions mod) is the battle engine and validator; a heuristic doubles bot plays both sides; worker threads run battles in parallel; a genetic search mutates unlocked parts of the team; a small HTTP server serves a local web page with progress (Server-Sent Events) and results.

**Tech Stack:** TypeScript, Node.js 22, `pokemon-showdown` from GitHub (pinned commit), `vitest`, `tsx`, `cheerio` (HTML parsing), Node `worker_threads`, plain HTML/JS front end (no framework).

**Spec:** `/mnt/project-files/specs/2026-12-13-champions-team-tuner-design.md`

## Global Constraints
- Format id: `gen9championsvgc2026regmd` (`[Gen 9 Champions] VGC 2026 Reg M-D`), doubles, bring 6 pick 4, level 50, Open Team Sheets.
- The npm release `pokemon-showdown@0.11.11` does NOT contain Reg M-D (only M-A/M-B). Depend on `github:smogon/pokemon-showdown#24c80eefdadc02bbcac1d3a3e69c9f89dad244f7` (master on 2026-12-13) and build it in `postinstall`.
- Stat points (Showdown's `evs` field in Champions): max 32 per stat, total capped by the validator (66). Every team that enters a battle must pass `TeamValidator` for the format.
- Win rates are estimates against a bot. The UI must show the sentence: "Win rates are estimates from bot-vs-bot simulations, not your real ladder win rate."
- Runs locally; no accounts, no hosting. Search must produce a useful result within the user-chosen time budget (default 30 min).
- Meta data: Reg M-D first. pokemon-zone tournament pages are the primary source; Pikalytics is secondary; user-pasted teams third. Cache fetched data on disk; at most 1 request/second per site.
- Claude review mode is out of scope for this plan (spec marks it a later add-on).

## Review Focus
1. User's pasted team has an illegal Pokémon/move/item for M-D → run refuses to start and shows the validator's messages per Pokémon (Task 2).
2. Scraped tournament set names don't match Showdown ids (Mega stones, forms, typos) → that team is skipped with a warning, never crashes the import (Task 5).
3. A battle never ends (stall, bot loop) → hard cap at 100 turns counts as a draw (0.5) (Task 3).
4. All 6 Pokémon fully locked → search skips mutation and just reports the baseline evaluation (Task 8).
5. Meta site unreachable or HTML changed → falls back to the last cache and shows the cache date; with no cache, the user can still run against pasted teams (Task 5).

---

### Task 1: Project setup and engine wrapper

**Files:**
- Create: `package.json`, `tsconfig.json`, `src/engine/showdown.ts`
- Test: `test/engine/showdown.test.ts`, fixture `test/fixtures/legal-team.txt` (the METAVGC ARENA #7 winner team: Heatran / Floette / Regieleki / Staraptor / Basculegion / Regidrago with sets from the spec's source page, stat points filled in legally)

**Interfaces:**
- Produces: `FORMAT_ID = 'gen9championsvgc2026regmd'`; `validateTeam(team: PokemonSet[]): string[]` (empty = legal); re-exports `Dex`, `Teams`, `BattleStream` typed from Showdown.

- [ ] Step 1: `npm init`, add deps (Showdown pinned as in Global Constraints, `postinstall` runs Showdown's `node build`), `vitest`, `tsx`, `typescript`. Run `npm install`; expected: `node_modules/pokemon-showdown/dist/data/mods/champions` exists and `dist/config/formats.js` contains `Reg M-D`.
- [ ] Step 2: Failing tests: `validateTeam(legal)` → `[]`; same team with Heatran `evs.spa = 33` → one message containing `more than 32 Stat Points`; team with 5 Pokémon → non-empty.
- [ ] Step 3: Run `npx vitest run test/engine` → FAIL (module missing).
- [ ] Step 4: Implement with `TeamValidator.get(FORMAT_ID).validateTeam(team) ?? []`.
- [ ] Step 5: Run → PASS. `git init` (first task only), commit.

### Task 2: Team model, paste import/export, locks

**Files:**
- Create: `src/team/team.ts`
- Test: `test/team/team.test.ts`

**Interfaces:**
- Consumes: `validateTeam`, `Teams`.
- Produces:
  - `type LockMode = 'none' | 'species' | 'full'` (`species`: keep the Pokémon, tune its set; `full`: never change it).
  - `interface TunerTeam { sets: PokemonSet[]; locks: LockMode[] /* length 6 */ }`
  - `parsePaste(text: string): { team?: PokemonSet[]; errors: string[] }` — errors include validator messages; also an error if not exactly 6.
  - `toPaste(sets: PokemonSet[]): string`
  - `teamKey(sets: PokemonSet[]): string` — stable hash of the packed team (order-independent), used for de-duplication and caching.

- [ ] Step 1: Failing tests: round-trip `toPaste(parsePaste(fixture).team)` re-parses equal; illegal move in paste → `errors` contains the Pokémon name; `teamKey` same for two orderings of the same 6 sets.
- [ ] Step 2: Run → FAIL. Step 3: implement (`Teams.import`/`Teams.export`). Step 4: Run → PASS. Step 5: Commit.

### Task 3: Battle runner

**Files:**
- Create: `src/battle/runner.ts`, `src/battle/player.ts` (bot interface + `RandomBot` for tests)
- Test: `test/battle/runner.test.ts`

**Interfaces:**
- Produces:
  - `interface Bot { teamPreview(req: AnyObject, own: PokemonSet[], foe: PokemonSet[]): string; choose(req: AnyObject, view: BattleView): string }` — returns Showdown choice strings (e.g. `team 1234`, `move 1 2, move 2 -1`).
  - `interface BattleView` — the bot's knowledge parsed from the player stream: both actives (species, hp %, status, boosts), field (weather, terrain, Trick Room, Tailwind per side), and full foe sets (Open Team Sheets).
  - `runBattle(a: PokemonSet[], b: PokemonSet[], botA: Bot, botB: Bot, seed: number[], opts?: { keepLog?: boolean; maxTurns?: number /* default 100 */ }): Promise<{ result: 1 | 0 | 0.5; turns: number; log?: string }>` — result is from side A's view; turn cap → 0.5.

- [ ] Step 1: Failing tests: two `RandomBot`s finish a battle with legal fixture teams; same seed twice → identical `turns` and `result`; `maxTurns: 1` → `result === 0.5`; `keepLog: true` returns a log starting with `|` lines containing `|win|` or `|tie`.
- [ ] Step 2: Run → FAIL. Step 3: implement on `BattleStream` + `getPlayerStreams`, format `FORMAT_ID`, seed passed to `>start {"formatid":..., "seed": ...}`. Step 4: PASS. Step 5: Commit.

### Task 4: Heuristic doubles bot

**Files:**
- Create: `src/bot/heuristic.ts`, `src/bot/damage.ts`
- Test: `test/bot/heuristic.test.ts`

**Interfaces:**
- Consumes: `Bot`, `BattleView`, `runBattle`.
- Produces: `class HeuristicBot implements Bot`; `estimateDamage(attacker, defender, move, field): { min: number; max: number }` (percent of defender max HP; uses `@smogon/calc` if it supports the Champions stat formula, otherwise Showdown's own `battle.actions.getDamage` on a cloned battle — builder decides after checking, and records the choice in a comment).

Behaviour the tests pin:
- Team preview picks the 4 with the best summed expected damage vs the foe's 6; leads are the two fastest of those unless the bot's team has Trick Room, then the two slowest.
- Each turn, for each active, score every (move, target): expected % damage × KO bonus (×2 if likely KO) × accuracy; spread moves count both foes ×0.75; never targets its ally with a damaging move unless ally is immune.
- Protect when the Pokémon is threatened with a likely KO by a faster foe and didn't Protect last turn.
- Uses Mega Evolution the first turn it's available; sets up Tailwind/Trick Room turn 1 if it has it and it benefits.
- Switches only when every move's score is < 10% and a bench Pokémon resists both foes' best moves.

- [ ] Step 1: Failing tests (build `BattleView` fixtures directly): picks Earth Power into a Heatran-weak foe over a resisted move; chooses Protect in the threatened-and-slower case; never returns a choice Showdown rejects over 200 battles (count `|error|` lines = 0); `HeuristicBot` beats `RandomBot` in ≥ 80% of 200 battles with the fixture team on both sides.
- [ ] Step 2: Run → FAIL. Step 3: implement. Step 4: PASS. Step 5: Commit.

### Task 5: Meta data import

**Files:**
- Create: `src/meta/pokemonzone.ts`, `src/meta/pikalytics.ts`, `src/meta/store.ts`, `src/meta/spreads.ts`
- Test: `test/meta/*.test.ts` with saved HTML fixtures in `test/fixtures/pz-tournament.html` (save the METAVGC ARENA #7 page once) and a Pikalytics usage page.

**Interfaces:**
- Produces:
  - `interface MetaTeam { id: string; source: 'pokemon-zone' | 'pikalytics' | 'user'; label: string /* "aerxdri #1 METAVGC ARENA #7" */; sets: PokemonSet[]; weight: number; date: string }`
  - `interface UsageTable { [speciesId: string]: { items: Record<string, number>; moves: Record<string, number>; abilities: Record<string, number>; natures: Record<string, number>; spreads: Record<string, number> } }` (values are usage fractions 0-1)
  - `parsePokemonZoneTournament(html: string): { teams: MetaTeam[]; warnings: string[] }`
  - `fillStatPoints(set: PokemonSet, usage: UsageTable): PokemonSet` — most common spread for that species; else 32 in the stronger attacking stat (by nature/moves), 32 Speed, 2 HP.
  - `refreshMeta(opts: { maxTournaments: number }): Promise<{ teams: MetaTeam[]; usage: UsageTable; warnings: string[]; cachedAt: string }>` — fetches the M-D tournament list from `https://www.pokemon-zone.com/champions/tournaments/`, then each tournament; 1 req/s; writes `data/meta-cache.json`; on any fetch failure returns the cache with a warning.
  - `loadMeta(): { teams: MetaTeam[]; usage: UsageTable; cachedAt: string } | null`
  - `addUserTeam(paste: string, weight: number): MetaTeam` (validated via `parsePaste`).
- Weighting: `weight = placingFactor` where 1st-4th = 1.0, 5th-8th = 0.7, 9th-16th = 0.5, below = 0.3; keep top 16 per tournament; de-duplicate by `teamKey`, summing weights; user teams use their chosen weight.

- [ ] Step 1: Failing tests: fixture parse yields ≥ 16 teams, first team's Heatran has `item 'Life Orb'`, nature `Modest`, 4 moves; a set with an unknown move id is skipped and listed in `warnings`; every parsed team after `fillStatPoints` passes `validateTeam`; `refreshMeta` with fetch mocked to throw returns cache + warning.
- [ ] Step 2: FAIL. Step 3: implement with `cheerio`. Step 4: PASS. Step 5: Commit.

### Task 6: Parallel evaluator

**Files:**
- Create: `src/eval/evaluate.ts`, `src/eval/worker.ts`
- Test: `test/eval/evaluate.test.ts`

**Interfaces:**
- Consumes: `runBattle`, `HeuristicBot`, `MetaTeam`.
- Produces:
  - `interface EvalResult { teamKey: string; winRate: number /* weighted by MetaTeam.weight */; ci95: [number, number]; perOpponent: { metaId: string; winRate: number; games: number }[] }`
  - `class Evaluator { constructor(threads?: number /* default os.availableParallelism() - 1, min 1 */); evaluate(team: PokemonSet[], meta: MetaTeam[], gamesPerOpponent: number, seedBase: number): Promise<EvalResult>; close(): Promise<void> }`
  - Same `seedBase` → same result (common random numbers so candidate teams are compared on the same seeds). Cache results by `teamKey + gamesPerOpponent + seedBase`.
  - CI: Wilson interval on total games.

- [ ] Step 1: Failing tests: identical team vs itself ×1 meta team, 100 games → winRate within 0.35-0.65; two calls with same seedBase equal; perOpponent length = meta length; 2 threads and 1 thread give identical results.
- [ ] Step 2: FAIL. Step 3: implement (`worker_threads`, jobs = one battle each, batched). Step 4: PASS. Step 5: Commit.

### Task 7: Mutation operators

**Files:**
- Create: `src/search/mutate.ts`
- Test: `test/search/mutate.test.ts`

**Interfaces:**
- Consumes: `TunerTeam`, `UsageTable`, `validateTeam`, `PRNG`.
- Produces:
  - `type Change = { slot: number; kind: 'species' | 'item' | 'ability' | 'move' | 'nature' | 'statPoints'; from: string; to: string }`
  - `mutate(team: TunerTeam, usage: UsageTable, meta: MetaTeam[], rng: PRNG): { team: TunerTeam; changes: Change[] }` — 1-2 changes per call. Candidates come from `usage` with probability 0.9, else any legal option from `Dex`. `species` replacement takes a whole set from a meta team (keeps sets realistic). `statPoints` moves 4-8 points between two stats.
  - `crossover(a: TunerTeam, b: TunerTeam, rng: PRNG): TunerTeam` — per unlocked slot pick a's or b's set, respecting Species and Item Clause.
- Rules: `full` slots never change; `species` slots never change `species`. Output always passes `validateTeam`; retry up to 20 times, else return the input unchanged with `changes: []`.

- [ ] Step 1: Failing tests: over 500 mutations with slot 0 `full` and slot 1 `species`, slot 0 is deep-equal and slot 1 species unchanged; every result validates; no duplicate species or items; all-`full` team returns `changes: []`.
- [ ] Step 2: FAIL. Step 3: implement. Step 4: PASS. Step 5: Commit.

### Task 8: Search loop

**Files:**
- Create: `src/search/search.ts`
- Test: `test/search/search.test.ts`

**Interfaces:**
- Consumes: `Evaluator`, `mutate`, `crossover`.
- Produces:
  - `interface SearchOptions { timeBudgetMs: number; population: number /* default 16 */; elite: number /* 4 */; gamesPerOpponent: number /* screening, default 10 */; finalGamesPerOpponent: number /* default 50 */; seed: number }`
  - `interface Candidate { team: TunerTeam; result: EvalResult; lineage: Change[] /* all changes from baseline */ }`
  - `runSearch(baseline: TunerTeam, meta: MetaTeam[], usage: UsageTable, ev: Evaluator, opts: SearchOptions, onProgress: (p: { generation: number; best: Candidate; elapsedMs: number }) => void, signal?: AbortSignal): Promise<{ baseline: Candidate; top: Candidate[] /* 5, re-evaluated with finalGamesPerOpponent */ }>`
- Algorithm: evaluate baseline; seed population with baseline + mutants; each generation keep `elite`, fill rest with mutate(crossover(tournament-select ×2)); stop at time budget or abort; re-evaluate top 5 with `finalGamesPerOpponent` on a fresh seedBase; baseline also re-evaluated with the same games.
- If every slot is `full`: return baseline only, no generations.

- [ ] Step 1: Failing tests (small budget, 2 meta teams): returns within budget + 10s; `top[0].result.winRate >= baseline.result.winRate - 0.05`; abort signal stops early and still returns; all-`full` → `top` is `[baseline]`, `onProgress` never called.
- [ ] Step 2: FAIL. Step 3: implement. Step 4: PASS. Step 5: Commit.

### Task 9: Change explanations ("possible solutions")

**Files:**
- Create: `src/search/explain.ts`
- Test: `test/search/explain.test.ts`

**Interfaces:**
- Produces: `explain(baseline: Candidate, best: Candidate, meta: MetaTeam[], ev: Evaluator, games: number): Promise<{ change: Change; delta: number; text: string }[]>` — applies each change in `best.lineage` (net of reverted changes) alone to the baseline, evaluates, sorts by `delta` desc. Text template: `"{Pokémon}: {kind} {from} → {to}: {+/-x.x}% win rate"`, plus best and worst matchup lines: `"Biggest gain vs {label}: {a}% → {b}%"`.

- [ ] Step 1: Failing tests with a stub evaluator: changes sorted by delta; a change later reverted in lineage isn't listed; text format matches exactly.
- [ ] Step 2: FAIL. Step 3: implement. Step 4: PASS. Step 5: Commit.

### Task 10: Saved teams and run history

**Files:**
- Create: `src/history/store.ts`
- Test: `test/history/store.test.ts`

**Interfaces:**
- Produces:
  - `interface SavedTeam { id: string; name: string; savedAt: string; paste: string; locks: LockMode[]; winRate: number; ci95: [number, number]; baselineWinRate: number; changes: Change[]; run: { startedAt: string; minutes: number; battles: number; metaCachedAt: string; metaCount: number } }`
  - `listSaved(): SavedTeam[]` (newest first), `saveTeam(t: Omit<SavedTeam,'id'|'savedAt'>): SavedTeam`, `renameSaved(id: string, name: string): void`, `deleteSaved(id: string): void`
  - Stored in `data/history.json`; writes go to a temp file then rename, so a crash never corrupts history. Every finished search is also auto-saved as a run summary (`data/runs/<startedAt>.json`: baseline + top 5 results) so nothing is lost if the user forgets to press Save.
- Default name: first 3 species of the team + date, e.g. `Heatran Floette Regieleki · 13 ธ.ค.`.

- [ ] Step 1: Failing tests (temp data dir): save then list returns it first; rename persists across reload; delete removes it; a corrupted `history.json` is backed up to `history.json.bak` and list returns `[]` instead of throwing.
- [ ] Step 2: FAIL. Step 3: implement. Step 4: PASS. Step 5: Commit.

### Task 11: Local web app

**Files:**
- Create: `src/server.ts`, `public/index.html`, `public/app.js`, `public/style.css`, `bin/tuner.ts` (entry: `npx tsx bin/tuner.ts` → opens `http://localhost:5173`)
- Test: `test/server.test.ts`

**Interfaces:**
- Consumes: everything above.
- Produces HTTP API:
  - `POST /api/team` `{ paste }` → `{ sets, errors }`; `GET /api/saved`, `POST /api/saved`, `PATCH /api/saved/:id`, `DELETE /api/saved/:id`; `GET /api/usage/:species` → top moves/items/abilities/natures for the popup; `GET /api/sprite/:species` → cached PNG
  - `GET /api/meta` → `{ teams: {id,label,weight,source}[], cachedAt, warnings }`; `POST /api/meta/refresh`; `POST /api/meta/user` `{ paste, weight }`; `DELETE /api/meta/:id`
  - `POST /api/search` `{ paste, locks, timeBudgetMin }` → `{ runId }` (400 with validator errors if illegal)
  - `GET /api/search/:runId/events` (SSE: `progress`, `done`, `error`)
  - `POST /api/search/:runId/stop`
  - `GET /api/replay/:runId/:candidateIndex/:metaId` → HTML page that replays one battle (re-run with `keepLog`, rendered with Showdown's replay embed script `https://play.pokemonshowdown.com/js/replay-embed.js`).
- UI language: English (decided by TPTJ). Theme: dark by default with a Dark/Light toggle in the header, remembered in `localStorage`; all colors via CSS variables (dark: bg #0F1216, card #181C22, text #E6E8EC, muted #9AA3B2, accent #3D6BE0, link #8FB0FF).
- Page (layout as in the approved mockup https://claude.ai/artifact/64YQfD1AXB9xVe8FtQhv54): team shown as 6 cards, each with official artwork (PokeAPI sprites repo on raw.githubusercontent.com, cached locally under `data/sprites/`), name, type chips, item, nature, 4 moves and a lock badge; "Paste from Showdown" and "Copy team" buttons. Clicking a card opens an edit popup: lock selector (none / keep Pokémon / keep exact set), ability, item, nature (+/- stats shown), 4 move slots, "most used moves" chips from `UsageTable` (click to swap in), and 6 stat-point sliders (0-32 each, running total "/66", live final stat using the Champions formula: HP = base + SP + 75, others = base + SP + 20, then nature x1.1/x0.9). Right panel: meta list with weights, refresh button and cache date, paste-own-opponent button; time budget (10/30/60 min); Start/Stop. Results: progress bar with generation/battles/time left; disclaimer sentence; baseline vs top 3-5 table (mini sprites per team, win rate, 95% range, number of changes, copy button); explanations list; per-opponent table with Watch replay links. Each result row (baseline and top teams) is clickable: opens a team view popup with the 6 cards, every changed field (item, nature, move, stat points) highlighted, the list of changes, and buttons Copy paste / Use as starting team / Save. A "Saved teams" section lists saved entries (name, date, search length and battles, baseline → saved win rate, mini sprites); clicking one opens the same team view.

- [ ] Step 1: Failing tests (supertest-style with `fetch` against a started server): illegal paste → 400 with messages; search with all-`full` locks completes and emits `done` with baseline only; replay endpoint returns HTML containing `replay-embed.js`.
- [ ] Step 2: FAIL. Step 3: implement. Step 4: PASS.
- [ ] Step 5: Contrast check (Playwright): in both themes, for every visible button, input, label and table cell, the computed text color vs its effective background has contrast >= 4.5:1 (3:1 for text >= 24px); every button sets its text color explicitly or inherits `var(--ink)`. Theme variables must hold literal colors, never `var(...)` of themselves.
- [ ] Step 5b: Manual check: run `npx tsx bin/tuner.ts`, paste fixture team, lock Floette `full`, 10-min run, confirm results, explanations, and a replay plays. Commit.
- [ ] Step 6: `README.md` (English): install (`npm install`), run, what the win rate means. Commit.
