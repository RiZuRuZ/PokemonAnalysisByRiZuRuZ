import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { runBattle } from '../../src/battle/runner';
import { RandomBot } from '../../src/battle/player';
import { parsePaste } from '../../src/team/team';

const team = parsePaste(fs.readFileSync(path.join(__dirname, '../fixtures/legal-team.txt'), 'utf8')).team!;

describe('runBattle', () => {
  it('finishes a battle between two random bots', async () => {
    const r = await runBattle(team, team, new RandomBot(1), new RandomBot(2), [1, 2, 3, 4]);
    expect([0, 0.5, 1]).toContain(r.result);
    expect(r.turns).toBeGreaterThan(0);
  });
  it('is deterministic for the same seed', async () => {
    const a = await runBattle(team, team, new RandomBot(7), new RandomBot(8), [9, 9, 9, 9]);
    const b = await runBattle(team, team, new RandomBot(7), new RandomBot(8), [9, 9, 9, 9]);
    expect(b).toEqual(a);
  });
  it('counts a battle past the turn cap as a draw', async () => {
    const r = await runBattle(team, team, new RandomBot(1), new RandomBot(2), [1, 2, 3, 4], { maxTurns: 1 });
    expect(r.result).toBe(0.5);
  });
  it('returns a protocol log when asked', async () => {
    const r = await runBattle(team, team, new RandomBot(1), new RandomBot(2), [5, 6, 7, 8], { keepLog: true });
    expect(r.log!.startsWith('|')).toBe(true);
    expect(/\|win\||\|tie/.test(r.log!)).toBe(true);
  });
  it('random bots make no invalid choices', async () => {
    let errs = 0;
    for (let i = 0; i < 20; i++) errs += (await runBattle(team, team, new RandomBot(i), new RandomBot(i + 100), [i, 1, 2, 3])).choiceErrors;
    expect(errs).toBe(0);
  });
});
