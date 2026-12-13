import { dex, PokemonSet, validateTeam } from '../engine/showdown';
import { TunerTeam, teamKey } from '../team/team';
import { MetaTeam, UsageTable } from '../meta/types';
import { Evaluator, EvalResult } from '../eval/evaluate';
import { mutate, crossover, Change } from './mutate';
import { rng } from '../battle/player';

export interface SearchOptions { timeBudgetMs: number; population: number; elite: number; gamesPerOpponent: number; finalGamesPerOpponent: number; seed: number;
  /** re-check the finalists with the lookahead AI when time allows (default true) */ lookaheadFinal?: boolean }
export interface Candidate { team: TunerTeam; result: EvalResult; lineage: Change[] }
export interface Progress { generation: number; best: Candidate; elapsedMs: number; battles: number; phase?: 'search' | 'final'; step?: number; steps?: number }

export const DEFAULT_SEARCH: Omit<SearchOptions, 'timeBudgetMs' | 'seed'> = { population: 16, elite: 4, gamesPerOpponent: 10, finalGamesPerOpponent: 50 };

const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const;
const sp = (e: PokemonSet['evs']) => STATS.filter((k) => e[k]).map((k) => `${k.toUpperCase()} ${e[k]}`).join(' / ');

/** The six species, ignoring order and sets. */
export function lineupOf(sets: PokemonSet[]): string[] { return sets.map((x) => dex.toID(x.species)).sort(); }

/** How many Pokémon of `a` are not in `b`. */
export function speciesDiff(a: PokemonSet[], b: PokemonSet[]): number {
  const lb = lineupOf(b);
  return lineupOf(a).filter((x) => { const i = lb.indexOf(x); if (i < 0) return true; lb.splice(i, 1); return false; }).length;
}

/**
 * Up to `n` candidates from a best-first list, as different from each other as possible: first only teams that differ
 * by at least `minDiff` Pokémon from every one already picked (and from `avoid`), then relaxing to 1, then to any.
 */
export function pickDiverse<T extends { team: TunerTeam }>(ranked: T[], n: number, minDiff = 2, avoid: PokemonSet[][] = []): T[] {
  const out: T[] = [];
  for (let need = minDiff; need >= 0 && out.length < n; need--) {
    for (const c of ranked) {
      if (out.length >= n) break;
      if (out.includes(c)) continue;
      const others = [...out.map((o) => o.team.sets), ...(need > 0 ? avoid : [])];
      if (others.every((o) => speciesDiff(c.team.sets, o) >= need)) out.push(c);
    }
  }
  return out;
}

/** `team` with one change from the baseline undone. */
export function revertChange(team: PokemonSet[], base: PokemonSet[], c: Change): PokemonSet[] {
  const t: PokemonSet[] = JSON.parse(JSON.stringify(team));
  const b = base[c.slot], dst = t[c.slot];
  switch (c.kind) {
    case 'species': t[c.slot] = JSON.parse(JSON.stringify(b)); break;
    case 'item': dst.item = b.item; break;
    case 'ability': dst.ability = b.ability; break;
    case 'nature': dst.nature = b.nature; break;
    case 'statPoints': dst.evs = { ...b.evs }; break;
    case 'move': { const i = dst.moves.findIndex((m) => dex.toID(m) === dex.toID(c.to)); if (i >= 0) dst.moves[i] = c.from; break; }
  }
  return t;
}

/**
 * Undo, one at a time, the changes that do not pull their weight: a change stays only if the team does more than
 * `margin` worse without it. Stops at `deadline`. Returns the trimmed team and its screening result.
 */
export async function pruneChanges(team: TunerTeam, baseline: TunerTeam, meta: MetaTeam[], ev: Evaluator, games: number, seed: number,
  deadline: number, margin = 0.01): Promise<{ team: TunerTeam; result: EvalResult; battles: number }> {
  let cur = team, curRes = await ev.evaluate(team.sets, meta, games, seed), battles = meta.length * games;
  for (const c of diffTeams(baseline.sets, team.sets)) {
    if (Date.now() >= deadline) break;
    const sets = revertChange(cur.sets, baseline.sets, c);
    if (validateTeam(sets).length || teamKey(sets) === teamKey(cur.sets)) continue;
    const r = await ev.evaluate(sets, meta, games, seed);
    battles += meta.length * games;
    if (r.winRate >= curRes.winRate - margin) { cur = { sets, locks: cur.locks }; curRes = r; }
  }
  return { team: cur, result: curRes, battles };
}

/** Net differences from `base` to `next`, slot by slot (a species swap is one change). */
export function diffTeams(base: PokemonSet[], next: PokemonSet[]): Change[] {
  const out: Change[] = [];
  next.forEach((n, slot) => {
    const b = base[slot];
    if (!b) return;
    if (dex.toID(b.species) !== dex.toID(n.species)) { out.push({ slot, kind: 'species', from: b.species, to: n.species }); return; }
    if (b.ability !== n.ability) out.push({ slot, kind: 'ability', from: b.ability, to: n.ability });
    if (b.item !== n.item) out.push({ slot, kind: 'item', from: b.item, to: n.item });
    if (b.nature !== n.nature) out.push({ slot, kind: 'nature', from: b.nature, to: n.nature });
    const bm = b.moves.map((m) => dex.toID(m)), nm = n.moves.map((m) => dex.toID(m));
    const removed = b.moves.filter((m) => !nm.includes(dex.toID(m))), added = n.moves.filter((m) => !bm.includes(dex.toID(m)));
    removed.forEach((m, i) => out.push({ slot, kind: 'move', from: m, to: added[i] ?? '' }));
    if (sp(b.evs) !== sp(n.evs)) out.push({ slot, kind: 'statPoints', from: sp(b.evs), to: sp(n.evs) });
  });
  return out.sort((x, y) => x.slot - y.slot);
}

/** Genetic search: keep the best, breed and mutate the rest, until the time budget or abort; then re-test the top 5 harder. */
export async function runSearch(baseline: TunerTeam, meta: MetaTeam[], usage: UsageTable, ev: Evaluator, opts: SearchOptions,
  onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<{ baseline: Candidate; top: Candidate[] }> {
  const t0 = Date.now();
  const r = rng(opts.seed);
  const screenSeed = opts.seed * 7919 + 1, finalSeed = opts.seed * 7919 + 1000003;
  let finalGames = opts.finalGamesPerOpponent, finalLookahead = false;
  const finalOf = async (team: TunerTeam): Promise<Candidate> => ({ team, result: await ev.evaluate(team.sets, meta, finalGames, finalSeed, finalLookahead), lineage: diffTeams(baseline.sets, team.sets) });
  // The final re-check (top 5 + baseline) and the explanations after it must fit in the budget too: keep a quarter of it for them.
  const FINAL_SHARE = 0.25, FINAL_CANDIDATES = 6;
  const searchDeadline = opts.timeBudgetMs * (1 - FINAL_SHARE);

  if (baseline.locks.every((l) => l === 'full')) {
    const b = await finalOf(baseline);
    return { baseline: b, top: [b] };
  }
  let battles = 0;
  const evalScreen = async (team: TunerTeam): Promise<Candidate> => {
    // yield to the event loop so timers, aborts and HTTP requests run even when evaluation is in-thread
    await new Promise((res) => setImmediate(res));
    battles += meta.length * opts.gamesPerOpponent;
    return { team, result: await ev.evaluate(team.sets, meta, opts.gamesPerOpponent, screenSeed), lineage: diffTeams(baseline.sets, team.sets) };
  };
  const seen = new Set<string>([teamKey(baseline.sets)]);
  let pop: TunerTeam[] = [baseline];
  for (let i = 0; pop.length < opts.population && i < opts.population * 5; i++) {
    const m = mutate(baseline, usage, meta, r).team;
    if (!seen.has(teamKey(m.sets))) { seen.add(teamKey(m.sets)); pop.push(m); }
  }
  const pool = new Map<string, Candidate>();
  let generation = 0;
  const outOfTime = () => signal?.aborted || Date.now() - t0 >= searchDeadline;
  while (true) {
    for (const t of pop) {
      if (outOfTime() && pool.size) break;
      const c = await evalScreen(t);
      pool.set(teamKey(t.sets), c);
    }
    const ranked = [...pool.values()].sort((a, b) => b.result.winRate - a.result.winRate);
    generation++;
    if (ranked.length) onProgress({ generation, best: ranked[0], elapsedMs: Date.now() - t0, battles });
    if (outOfTime()) break;
    // keep several different team cores alive instead of letting one lineup take over every slot
    const elite = pickDiverse(ranked, opts.elite, 1);
    const parents = pickDiverse(ranked, Math.max(opts.elite * 2, 4), 1);
    const select = () => { const a = parents[Math.floor(r() * parents.length)], b = parents[Math.floor(r() * parents.length)]; return a.result.winRate >= b.result.winRate ? a : b; };
    const next: TunerTeam[] = [];
    // a couple of fresh starts from the original team each generation, so new cores keep appearing
    for (let i = 0; next.length < 2 && i < 20; i++) {
      const fresh = mutate(mutate(baseline, usage, meta, r).team, usage, meta, r).team;
      const k = teamKey(fresh.sets);
      if (!seen.has(k)) { seen.add(k); next.push(fresh); }
    }
    for (let i = 0; next.length < opts.population - elite.length && i < opts.population * 10; i++) {
      const child = mutate(crossover(select().team, select().team, r), usage, meta, r).team;
      const k = teamKey(child.sets);
      if (!seen.has(k)) { seen.add(k); next.push(child); }
    }
    if (!next.length) break;
    pop = next;
  }
  const ranked = [...pool.values()].sort((a, b) => b.result.winRate - a.result.winRate);
  // five real alternatives: each differs from the ones above it by 2+ Pokémon where the search found such teams
  let topTeams = pickDiverse(ranked, 5, 2).map((c) => c.team);
  // drop hitchhiking changes (kept by luck during the search) from the finalists, within a share of the time left
  if (!signal?.aborted) {
    const pruneDeadline = Date.now() + Math.max(0, opts.timeBudgetMs - (Date.now() - t0)) * 0.35;
    const pruned: TunerTeam[] = [];
    for (const t of topTeams) {
      const p = await pruneChanges(t, baseline, meta, ev, opts.gamesPerOpponent, screenSeed, pruneDeadline);
      battles += p.battles;
      if (!pruned.some((q) => teamKey(q.sets) === teamKey(p.team.sets))) pruned.push(p.team);
    }
    topTeams = pruned;
  }
  // Scale the final games to what the measured speed allows in the reserved share (never more than asked, at least a few).
  const msPerBattle = battles ? (Date.now() - t0) / battles : 0;
  if (msPerBattle > 0) {
    const reserveMs = Math.max(0, opts.timeBudgetMs - (Date.now() - t0)) * 0.8;
    const fit = Math.floor(reserveMs / (msPerBattle * FINAL_CANDIDATES * Math.max(1, meta.length)));
    finalGames = Math.max(Math.min(4, opts.finalGamesPerOpponent), Math.min(opts.finalGamesPerOpponent, fit));
    // The re-check plays with the deeper (lookahead) AI when the remaining time allows at least 2 games per opponent:
    // time a few of its games first, since it is much slower than the search's quick AI.
    // (skip even the timing when a rough guess, ~50x the quick AI, already says it will not fit)
    const guessFits = Math.max(0, opts.timeBudgetMs - (Date.now() - t0)) * 0.8 >= msPerBattle * 50 * (8 + 2 * FINAL_CANDIDATES * meta.length);
    if (!signal?.aborted && opts.lookaheadFinal !== false && guessFits) {
      const probe = meta.slice(0, Math.min(meta.length, 8));
      const p0 = Date.now();
      await ev.evaluate(baseline.sets, probe, 1, finalSeed + 17, true);
      const lookMs = (Date.now() - p0) / Math.max(1, probe.length);
      const left = Math.max(0, opts.timeBudgetMs - (Date.now() - t0)) * 0.8;
      const fitLook = Math.floor(left / (lookMs * FINAL_CANDIDATES * Math.max(1, meta.length)));
      if (fitLook >= 2) { finalLookahead = true; finalGames = Math.min(opts.finalGamesPerOpponent, fitLook); }
    }
  }
  if (!topTeams.length) topTeams.push(baseline);
  const top = [] as Candidate[];
  const steps = topTeams.length + 1;
  const finalProgress = (step: number) => onProgress({ generation, best: top[0] ?? ranked[0] ?? { team: baseline, result: { teamKey: '', winRate: 0, ci95: [0, 1], perOpponent: [] }, lineage: [] },
    elapsedMs: Date.now() - t0, battles, phase: 'final', step, steps });
  for (const t of topTeams) {
    finalProgress(top.length + 1);
    top.push(await finalOf(t));
    battles += meta.length * finalGames;
  }
  top.sort((a, b) => b.result.winRate - a.result.winRate);
  finalProgress(steps);
  const base = await finalOf(baseline);
  return { baseline: base, top };
}
