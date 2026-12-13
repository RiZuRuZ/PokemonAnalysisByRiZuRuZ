import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { explain, matchupLines, applyChange } from '../../src/search/explain';
import { parsePaste } from '../../src/team/team';
import { Candidate } from '../../src/search/search';
import { diffTeams } from '../../src/search/search';

const sets = parsePaste(fs.readFileSync(path.join(__dirname, '../fixtures/legal-team.txt'), 'utf8')).team!;
const best = JSON.parse(JSON.stringify(sets));
best[3].item = 'Sitrus Berry'; best[4].moves[1] = 'Wave Crash'; best[2].nature = 'Modest';
const meta = [{ id: 'm1', source: 'user' as const, label: 'Rain team', sets, weight: 1, date: '' }, { id: 'm2', source: 'user' as const, label: 'Sun team', sets, weight: 1, date: '' }];
const mk = (s: typeof sets, wr: number, per: number[]): Candidate => ({ team: { sets: s, locks: Array(6).fill('none') }, lineage: diffTeams(sets, s),
  result: { teamKey: 'x', winRate: wr, ci95: [0, 1], perOpponent: per.map((w, i) => ({ metaId: 'm' + (i + 1), winRate: w, games: 10 })) } });

// stub evaluator: each change has a fixed effect on win rate
const stub = { evaluate: async (team: typeof sets) => {
  let wr = 0.48;
  if (team[3].item === 'Sitrus Berry') wr += 0.041;
  if (team[4].moves.includes('Wave Crash')) wr += 0.026;
  if (team[2].nature === 'Modest') wr -= 0.01;
  return { teamKey: 'x', winRate: wr, ci95: [0, 1] as [number, number], perOpponent: [] };
} };

describe('explain', () => {
  it('measures each change alone and sorts by effect', async () => {
    const out = await explain(mk(sets, 0.48, [0.3, 0.6]), mk(best, 0.55, [0.5, 0.6]), meta, stub as any, 10);
    expect(out.map((o) => o.change.kind)).toEqual(['item', 'move', 'nature']);
    expect(out[0].text).toBe('Staraptor: item Staraptite → Sitrus Berry: +4.1% win rate');
    expect(out[2].text).toBe('Regieleki: nature Timid → Modest: -1.0% win rate');
  });
  it('lists nothing for an unchanged team', async () => {
    expect(await explain(mk(sets, 0.48, [0.3]), mk(sets, 0.48, [0.3]), meta, stub as any, 10)).toEqual([]);
  });
  it('names the biggest gain and loss by opponent', () => {
    const lines = matchupLines(mk(sets, 0.48, [0.31, 0.6]), mk(best, 0.55, [0.52, 0.55]), meta);
    expect(lines).toEqual(['Biggest gain vs Rain team: 31% → 52%', 'Biggest drop vs Sun team: 60% → 55%']);
  });
  it('applies one change to a team', () => {
    const t = applyChange(sets, { slot: 4, kind: 'move', from: 'Aqua Jet', to: 'Wave Crash' }, best);
    expect(t[4].moves).toContain('Wave Crash');
    expect(t[3].item).toBe('Staraptite');
  });
});
