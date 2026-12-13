import { describe, it, expect } from 'vitest';
import { readableLog } from '../../src/battle/readable';
import { runJob } from '../../src/eval/jobs';
import { loadSnapshot } from '../../src/meta/store';

describe('readableLog', () => {
  it('turns a real battle into readable turns ending with the winner', () => {
    const t = loadSnapshot().teams;
    const r = runJob({ a: t[0].sets, b: t[1].sets, seed: [1, 2, 3, 4], flip: false, keepLog: true });
    const turns = readableLog(r.log!, { p1: 'Your team', p2: 'opponent' });
    expect(turns[0].lines.some((l) => /comes in \(100% HP\)/.test(l))).toBe(true);
    expect(turns.some((x) => x.turn === 1 && x.lines.some((l) => / uses /.test(l)))).toBe(true);
    expect(turns[turns.length - 1].lines.at(-1)).toMatch(/wins!$/);
  });
  it('names Mega Evolution and who is targeted', () => {
    const log = ['|turn|1', '|detailschange|p1a: Charizard|Charizard-Mega-Y, M', '|move|p1a: Charizard|Heat Wave|p2a: Rillaboom|[spread] p2a,p2b',
      '|-damage|p2a: Rillaboom|0 fnt', '|faint|p2a: Rillaboom'].join('\n');
    const lines = readableLog(log, { p1: 'Your team', p2: 'opponent' })[0].lines;
    expect(lines).toEqual(['Charizard (Your team) Mega Evolves into Charizard-Mega-Y!', 'Charizard (Your team) uses Heat Wave on Rillaboom (opponent)',
      '  Rillaboom (opponent): 0% HP left', '  Rillaboom (opponent) faints!']);
  });
});
