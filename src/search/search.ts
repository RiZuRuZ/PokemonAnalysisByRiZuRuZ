import { dex, PokemonSet } from '../engine/showdown';
import { TunerTeam, teamKey } from '../team/team';
import { MetaTeam, UsageTable } from '../meta/types';
import { Evaluator, EvalResult } from '../eval/evaluate';
import { mutate, crossover, Change } from './mutate';
import { rng } from '../battle/player';

export interface SearchOptions { timeBudgetMs: number; population: number; elite: number; gamesPerOpponent: number; finalGamesPerOpponent: number; seed: number }
export interface Candidate { team: TunerTeam; result: EvalResult; lineage: Change[] }
export interface Progress { generation: number; best: Candidate; elapsedMs: number; battles: number; phase?: 'search' | 'final'; step?: number; steps?: number }

export const DEFAULT_SEARCH: Omit<SearchOptions, 'timeBudgetMs' | 'seed'> = { population: 16, elite: 4, gamesPerOpponent: 10, finalGamesPerOpponent: 50 };

const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const;
const sp = (e: PokemonSet['evs']) => STATS.filter((k) => e[k]).map((k) => `${k.toUpperCase()} ${e[k]}`).join(' / ');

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
  let finalGames = opts.finalGamesPerOpponent;
  const finalOf = async (team: TunerTeam): Promise<Candidate> => ({ team, result: await ev.evaluate(team.sets, meta, finalGames, finalSeed), lineage: diffTeams(baseline.sets, team.sets) });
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
    const elite = ranked.slice(0, opts.elite);
    const parents = ranked.slice(0, Math.max(opts.elite * 2, 4));
    const select = () => { const a = parents[Math.floor(r() * parents.length)], b = parents[Math.floor(r() * parents.length)]; return a.result.winRate >= b.result.winRate ? a : b; };
    const next: TunerTeam[] = [];
    for (let i = 0; next.length < opts.population - elite.length && i < opts.population * 10; i++) {
      const child = mutate(crossover(select().team, select().team, r), usage, meta, r).team;
      const k = teamKey(child.sets);
      if (!seen.has(k)) { seen.add(k); next.push(child); }
    }
    if (!next.length) break;
    pop = next;
  }
  const ranked = [...pool.values()].sort((a, b) => b.result.winRate - a.result.winRate);
  // Scale the final games to what the measured speed allows in the reserved share (never more than asked, at least a few).
  const msPerBattle = battles ? (Date.now() - t0) / battles : 0;
  if (msPerBattle > 0) {
    const reserveMs = Math.max(0, opts.timeBudgetMs - (Date.now() - t0)) * 0.8;
    const fit = Math.floor(reserveMs / (msPerBattle * FINAL_CANDIDATES * Math.max(1, meta.length)));
    finalGames = Math.max(Math.min(4, opts.finalGamesPerOpponent), Math.min(opts.finalGamesPerOpponent, fit));
  }
  const topTeams = ranked.slice(0, 5).map((c) => c.team);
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
