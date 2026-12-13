import { describe, it, expect } from 'vitest';
import { LookaheadBot, evaluate } from '../../src/bot/lookahead';
import { HeuristicBot } from '../../src/bot/heuristic';
import { runBattleSync } from '../../src/battle/runner';
import { runJob } from '../../src/eval/jobs';
import { loadSnapshot } from '../../src/meta/store';

const teams = loadSnapshot().teams.map((t) => t.sets);

describe('LookaheadBot', () => {
  it('makes no choice Showdown rejects and does not touch the real battle', () => {
    let errors = 0;
    for (let g = 0; g < 12; g++) {
      const r = runBattleSync(teams[g], teams[(g + 5) % teams.length], new LookaheadBot(undefined, g + 1), new HeuristicBot(), [g, 2, 3, 4], { keepLog: true });
      errors += r.choiceErrors;
      expect(r.log).not.toContain("RNG was reset"); // simulations run on copies only
    }
    expect(errors).toBe(0);
  }, 30000);
  it('a lookahead job plays to the end with both sides looking ahead', () => {
    const r = runJob({ a: teams[0], b: teams[1], seed: [1, 2, 3, 4], flip: false, keepLog: true, lookahead: true });
    expect(r.crashed).toBeUndefined();
    expect(r.log).toMatch(/\|win\|/);
  });
  it('scores a won battle far above any position', () => {
    const fake = (ended: boolean) => ({ ended, winner: 'A', sides: [{ name: 'A' }, { name: 'B' }] });
    expect(evaluate(fake(true), 0)).toBe(100);
    expect(evaluate(fake(true), 1)).toBe(-100);
  });
});
