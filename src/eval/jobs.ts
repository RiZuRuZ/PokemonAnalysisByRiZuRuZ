import { PokemonSet } from '../engine/showdown';
import { runBattleSync } from '../battle/runner';
import { HeuristicBot } from '../bot/heuristic';
import { LookaheadBot, LOOKAHEAD_1 } from '../bot/lookahead';
import { Bot } from '../battle/player';

/** lookahead: both sides use the slower LookaheadBot (final re-check and replays). */
export interface Job { a: PokemonSet[]; b: PokemonSet[]; seed: number[]; flip: boolean; keepLog?: boolean; lookahead?: boolean }
export interface JobResult { result: number; turns: number; log?: string; crashed?: boolean }

/** One battle; `flip` puts our team on side 2 so neither side's position biases the result. Result is from our team's view. */
export function runJob(j: Job): JobResult {
  try { return play(j); } catch {
    // a simulator exception must not end an hour-long run: count the game as a draw and flag it
    return { result: 0.5, turns: 0, crashed: true };
  }
}

/** The two players of a job: always the same AI with the same settings on both sides (only the random seed differs). */
export function botsFor(j: Job): [Bot, Bot] {
  const bot = (side: number): Bot => (j.lookahead ? new LookaheadBot(LOOKAHEAD_1, (j.seed[0] ?? 0) * 2 + side + 1) : new HeuristicBot());
  return [bot(0), bot(1)];
}

function play(j: Job): JobResult {
  const [p1, p2] = botsFor(j);
  const bot = (side: number): Bot => (side === 0 ? p1 : p2);
  const r = j.flip
    ? runBattleSync(j.b, j.a, bot(0), bot(1), j.seed, { keepLog: j.keepLog })
    : runBattleSync(j.a, j.b, bot(0), bot(1), j.seed, { keepLog: j.keepLog });
  return { result: j.flip ? 1 - r.result : r.result, turns: r.turns, log: r.log };
}
