import { describe, it, expect } from 'vitest';
import { botsFor } from '../../src/eval/jobs';
import { HeuristicBot } from '../../src/bot/heuristic';
import { LookaheadBot } from '../../src/bot/lookahead';
import { makeView } from '../../src/battle/view';
import { loadSnapshot } from '../../src/meta/store';
import { FORMAT_ID } from '../../src/engine/showdown';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { Battle } = require('pokemon-showdown/dist/sim');

// The opponent must be exactly as smart as us: same AI, same strategies, same information, only its own fixed team.
const teams = loadSnapshot().teams.map((t) => t.sets);
const start = (p1: any, p2: any, o1: string, o2: string) => {
  const b = new Battle({ formatid: FORMAT_ID, seed: '1,2,3,4', p1: { name: 'A', team: p1 }, p2: { name: 'B', team: p2 } });
  b.choose('p1', o1); b.choose('p2', o2);
  return b;
};

describe('both sides are equal', () => {
  it('every job gives both sides the same AI with the same settings', () => {
    for (const lookahead of [false, true]) {
      const [a, b] = botsFor({ a: teams[0], b: teams[1], seed: [3, 1, 2, 4], flip: false, lookahead });
      expect(a.constructor).toBe(b.constructor);
      expect(a.constructor).toBe(lookahead ? LookaheadBot : HeuristicBot);
      expect((a as any).opts).toEqual((b as any).opts);
    }
  });

  it('each side sees exactly what the other side sees (full sets, HP, field), mirrored', () => {
    const b = start(teams[2], teams[3], 'team 1234', 'team 1234');
    const v0 = makeView(b, 0), v1 = makeView(b, 1);
    expect(v0.me).toEqual(v1.foe);
    expect(v0.foe).toEqual(v1.me);
    expect([v0.weather, v0.terrain, v0.trickRoom, v0.turn]).toEqual([v1.weather, v1.terrain, v1.trickRoom, v1.turn]);
    expect(v0.foe.all.every((m) => m.item !== undefined && m.moves.length > 0)).toBe(true);
  });

  it('a team gets the same team preview and turn-1 plays whichever side it is on (all strategies on both sides)', () => {
    const bot = new HeuristicBot();
    for (let k = 0; k < 25; k++) {
      const x = teams[k], y = teams[(k * 7 + 3) % teams.length];
      const previewX = bot.teamPreview({}, x, y);
      const previewY = bot.teamPreview({}, y, x);
      const asP1 = start(x, y, previewX, previewY), asP2 = start(y, x, previewY, previewX);
      if (!asP1.sides[0].activeRequest?.active || !asP2.sides[1].activeRequest?.active) continue;
      expect(bot.choose(asP1.sides[0].activeRequest, makeView(asP1, 0))).toBe(bot.choose(asP2.sides[1].activeRequest, makeView(asP2, 1)));
    }
  });
});
