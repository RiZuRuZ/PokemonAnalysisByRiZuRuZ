import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { pickDiverse, speciesDiff } from '../../src/search/search';
import { parsePaste } from '../../src/team/team';

const sets = parsePaste(fs.readFileSync(path.join(__dirname, '../fixtures/legal-team.txt'), 'utf8')).team!;
const swap = (slots: number[], species: string[]) => sets.map((s, i) => (slots.includes(i) ? { ...s, species: species[slots.indexOf(i)] } : s));
const cand = (team: typeof sets, item = '') => ({ team: { sets: team.map((s, i) => (i === 0 && item ? { ...s, item } : s)), locks: [] as any } });

describe('pickDiverse', () => {
  it('skips set-only variants and near-duplicates when real alternatives exist', () => {
    const ranked = [
      cand(sets), cand(sets, 'Leftovers'), cand(sets, 'Choice Specs'), // same six Pokémon
      cand(swap([5], ['Gengar'])), // differs by 1
      cand(swap([4, 5], ['Gengar', 'Raichu'])), // differs by 2
      cand(swap([2, 3], ['Garchomp', 'Incineroar'])), // differs by 2 from the first, 4 from the one above
    ];
    const out = pickDiverse(ranked, 3, 2);
    expect(out).toEqual([ranked[0], ranked[4], ranked[5]]);
    for (let i = 0; i < out.length; i++) for (let j = 0; j < i; j++) expect(speciesDiff(out[i].team.sets, out[j].team.sets)).toBeGreaterThanOrEqual(2);
  });
  it('relaxes to smaller differences, then to anything, rather than return fewer than asked', () => {
    const ranked = [cand(sets), cand(sets, 'Leftovers'), cand(swap([5], ['Gengar']))];
    expect(pickDiverse(ranked, 3, 2)).toEqual([ranked[0], ranked[2], ranked[1]]);
  });
});
