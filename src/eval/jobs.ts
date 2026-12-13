import { PokemonSet } from '../engine/showdown';
import { runBattleSync } from '../battle/runner';
import { HeuristicBot } from '../bot/heuristic';

export interface Job { a: PokemonSet[]; b: PokemonSet[]; seed: number[]; flip: boolean; keepLog?: boolean }
export interface JobResult { result: number; turns: number; log?: string; crashed?: boolean }

/** One battle; `flip` puts our team on side 2 so neither side's position biases the result. Result is from our team's view. */
export function runJob(j: Job): JobResult {
  try { return play(j); } catch {
    // a simulator exception must not end an hour-long run: count the game as a draw and flag it
    return { result: 0.5, turns: 0, crashed: true };
  }
}

function play(j: Job): JobResult {
  const r = j.flip
    ? runBattleSync(j.b, j.a, new HeuristicBot(), new HeuristicBot(), j.seed, { keepLog: j.keepLog })
    : runBattleSync(j.a, j.b, new HeuristicBot(), new HeuristicBot(), j.seed, { keepLog: j.keepLog });
  return { result: j.flip ? 1 - r.result : r.result, turns: r.turns, log: r.log };
}
