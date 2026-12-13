import { PokemonSet, FORMAT_ID } from '../engine/showdown';
import { Bot } from './player';
import { makeView } from './view';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { Battle } = require('pokemon-showdown/dist/sim');

export interface BattleResult { result: 1 | 0 | 0.5; turns: number; log?: string; choiceErrors: number }

export async function runBattle(a: PokemonSet[], b: PokemonSet[], botA: Bot, botB: Bot, seed: number[],
  opts: { keepLog?: boolean; maxTurns?: number } = {}): Promise<BattleResult> {
  return runBattleSync(a, b, botA, botB, seed, opts);
}

/** Drives Showdown's Battle object directly (no streams): same engine, much faster, deterministic for a seed. */
export function runBattleSync(a: PokemonSet[], b: PokemonSet[], botA: Bot, botB: Bot, seed: number[],
  opts: { keepLog?: boolean; maxTurns?: number } = {}): BattleResult {
  const maxTurns = opts.maxTurns ?? 100;
  const s = [0, 1, 2, 3].map((i) => (Math.abs(Math.floor(seed[i] ?? i)) % 65536));
  const battle = new Battle({ formatid: FORMAT_ID, seed: s.join(','),
    p1: { name: 'A', team: clone(a) }, p2: { name: 'B', team: clone(b) } });
  const bots = [botA, botB], teams = [a, b];
  let choiceErrors = 0, guard = 0, capped = false;
  while (!battle.ended && guard++ < 5000) {
    if (battle.turn > maxTurns) { capped = true; break; }
    let acted = false;
    for (let i = 0; i < 2 && !battle.ended; i++) {
      const side = battle.sides[i];
      const state = side.requestState;
      if (!state || side.isChoiceDone()) continue;
      const req = side.activeRequest;
      let choice: string;
      try {
        choice = state === 'teampreview' ? bots[i].teamPreview(req, teams[i], teams[1 - i]) : bots[i].choose(req, makeView(battle, i), battle);
      } catch { choice = 'default'; choiceErrors++; }
      if (!battle.choose(side.id, choice)) {
        choiceErrors++;
        side.clearChoice?.();
        battle.choose(side.id, 'default');
      }
      acted = true;
    }
    if (!acted) break;
  }
  if (!battle.ended && !capped) capped = true;
  const result: 1 | 0 | 0.5 = capped || !battle.winner ? 0.5 : battle.winner === 'A' ? 1 : 0;
  const out: BattleResult = { result, turns: battle.turn, choiceErrors };
  if (opts.keepLog) out.log = publicLog(battle.log);
  battle.destroy?.();
  return out;
}

function clone<T>(x: T): T { return JSON.parse(JSON.stringify(x)); }

/** Showdown writes `|split|pN`, then the owner's line (exact HP), then the spectators' line (HP %): keep only the last. */
export function publicLog(lines: string[]): string {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('|split|')) { i++; continue; }
    if (l.startsWith('|t:|')) continue;
    out.push(l);
  }
  return out.join('\n');
}
