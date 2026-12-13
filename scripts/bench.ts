/**
 * Bot benchmark: new HeuristicBot vs the frozen LegacyBot on the bundled meta snapshot.
 * Usage: [NEW_BOT=heuristic|look1|look2|legacy] [OLD_BOT=legacy|...] npx tsx scripts/bench.ts [games=200]
 * Each pairing is played twice with sides swapped. Prints new-bot score, Protect share and turns.
 */
import { HeuristicBot } from '../src/bot/heuristic';
import { LegacyBot } from '../src/bot/legacy';
import { HeuristicV2Bot } from '../src/bot/v2';
import { runBattleSync } from '../src/battle/runner';
import { loadSnapshot } from '../src/meta/store';
import { Bot } from '../src/battle/player';
import { LookaheadBot, LOOKAHEAD_1, LOOKAHEAD_2 } from '../src/bot/lookahead';

const bots: Record<string, (seed: number) => Bot> = {
  legacy: () => new LegacyBot(), heuristic: () => new HeuristicBot(), nopred: () => new HeuristicBot(false), v2: () => new HeuristicV2Bot(),
  look1: (s) => new LookaheadBot(LOOKAHEAD_1, s), look2: (s) => new LookaheadBot(LOOKAHEAD_2, s),
};

const games = Number(process.argv[2] ?? 200);
const make = bots[process.env.NEW_BOT ?? 'heuristic'], makeOld = bots[process.env.OLD_BOT ?? 'legacy'];
const teams = loadSnapshot().teams.map((t) => t.sets);
let score = 0, turns = 0, n = 0, errors = 0;
const moves = { new: 0, newProtect: 0, old: 0, oldProtect: 0 }, fails = { new: 0, old: 0 };
const PROTECT = /\|(Protect|Detect|Spiky Shield|King's Shield|Baneful Bunker|Silk Trap|Burning Bulwark|Obstruct)\|/;
const t0 = Date.now();
for (let g = 0; g < games; g++) {
  // each pairing twice, same seed: the new bot plays team a as P1, then team b as P2 (side and team luck cancel out)
  const k = Math.floor(g / 2);
  const a = teams[(k * 7) % teams.length], b = teams[(k * 13 + 5) % teams.length];
  const newIsP1 = g % 2 === 0;
  const r = runBattleSync(a, b, newIsP1 ? make(g) : makeOld(g + 1), newIsP1 ? makeOld(g + 1) : make(g),
    [k, 11, 23, 37], { keepLog: true });
  score += newIsP1 ? r.result : 1 - r.result; turns += r.turns; n++; errors += r.choiceErrors;
  const newSide = newIsP1 ? 'p1' : 'p2';
  for (const line of r.log!.split('\n')) {
    if (line.startsWith('|move|')) {
      const mine = line.startsWith(`|move|${newSide}`);
      if (mine) { moves.new++; if (PROTECT.test(line)) moves.newProtect++; } else { moves.old++; if (PROTECT.test(line)) moves.oldProtect++; }
    }
    if (line.startsWith('|-fail|')) { if (line.startsWith(`|-fail|${newSide}`)) fails.new++; else fails.old++; }
  }
}
const pct = (x: number) => (100 * x).toFixed(1) + '%';
console.log(JSON.stringify({
  games: n, newScore: pct(score / n), avgTurns: (turns / n).toFixed(1), choiceErrors: errors,
  protectNew: pct(moves.newProtect / moves.new), protectOld: pct(moves.oldProtect / moves.old), failsNew: fails.new, failsOld: fails.old,
  msPerGame: Math.round((Date.now() - t0) / n),
}));
