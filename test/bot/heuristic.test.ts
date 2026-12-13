import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { HeuristicBot } from '../../src/bot/heuristic';
import { estimateDamage } from '../../src/bot/damage';
import { RandomBot } from '../../src/battle/player';
import { runBattleSync } from '../../src/battle/runner';
import { makeView } from '../../src/battle/view';
import { parsePaste } from '../../src/team/team';
import { FORMAT_ID } from '../../src/engine/showdown';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { Battle } = require('pokemon-showdown/dist/sim');

const team = parsePaste(fs.readFileSync(path.join(__dirname, '../fixtures/legal-team.txt'), 'utf8')).team!;

/** Starts a battle with the given team-preview orders and returns it at turn 1. */
function startAt(p1Order: string, p2Order: string) {
  const b = new Battle({ formatid: FORMAT_ID, seed: '1,2,3,4', p1: { name: 'A', team }, p2: { name: 'B', team } });
  b.choose('p1', `team ${p1Order}`); b.choose('p2', `team ${p2Order}`);
  return b;
}

describe('estimateDamage', () => {
  it('rates a super-effective move above a resisted one', () => {
    const b = startAt('1234', '3412');
    const v = makeView(b, 0);
    const heatran = v.me.active[0]!, regieleki = v.foe.active[0]!;
    const ep = estimateDamage(heatran, regieleki, 'earthpower', v, false);
    const fc = estimateDamage(heatran, regieleki, 'flashcannon', v, false);
    expect(ep.max).toBeGreaterThan(fc.max);
    expect(ep.min).toBeLessThanOrEqual(ep.max);
  });
  it('returns zero for an immune target', () => {
    const b = startAt('1234', '6512'); // foe leads Regidrago, Basculegion (Ghost)
    const v = makeView(b, 1);
    const regidrago = v.me.active[0]!, bas = v.me.active[1]!;
    expect(estimateDamage(v.foe.active[1]!, bas, 'closecombat', v, false).max).toBe(0);
    expect(regidrago).toBeTruthy();
  });
});

describe('HeuristicBot', () => {
  it('Heatran attacks Regieleki (Earth Power, or Heat Wave combined with its partner) instead of protecting', () => {
    const b = startAt('1234', '3612'); // foe leads Regieleki + Regidrago (Dragon resists Fire)
    const choice = new HeuristicBot().choose(b.sides[0].activeRequest, makeView(b, 0));
    expect(['move 1 1', 'move 2']).toContain(choice.split(',')[0].trim());
  });
  it('protects when slower and about to be knocked out', () => {
    const b = startAt('1234', '3412');
    b.sides[0].active[0].hp = 5;
    const choice = new HeuristicBot().choose(b.sides[0].activeRequest, makeView(b, 0));
    expect(choice.split(',')[0].trim()).toBe('move 4');
  });
  it('makes no choice Showdown rejects over 200 battles', () => {
    let errs = 0;
    for (let i = 0; i < 200; i++) errs += runBattleSync(team, team, new HeuristicBot(), new HeuristicBot(), [i, 3, 5, 7]).choiceErrors;
    expect(errs).toBe(0);
  }, 30000);
  it('beats a random bot in at least 80% of 200 battles', () => {
    let score = 0;
    for (let i = 0; i < 200; i++) score += runBattleSync(team, team, new HeuristicBot(), new RandomBot(i), [i, 11, 13, 17]).result;
    expect(score / 200).toBeGreaterThanOrEqual(0.8);
  });
});
