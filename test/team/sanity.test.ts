import { describe, it, expect } from 'vitest';
import { setProblems, newProblems } from '../../src/team/sanity';
import { pruneChanges, revertChange } from '../../src/search/search';
import { mutate } from '../../src/search/mutate';
import { rng } from '../../src/battle/player';
import { parsePaste } from '../../src/team/team';
import { loadSnapshot } from '../../src/meta/store';
import { buildUsage } from '../../src/meta/spreads';
import { PokemonSet } from '../../src/engine/showdown';

const set = (o: Partial<PokemonSet>): PokemonSet => ({ name: '', species: 'Garchomp', item: 'Focus Sash', ability: 'Rough Skin', nature: 'Jolly',
  gender: '', evs: { hp: 2, atk: 32, def: 0, spa: 0, spd: 0, spe: 32 }, ivs: { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 },
  moves: ['Earthquake', 'Dragon Claw', 'Rock Slide', 'Protect'], level: 50, ...o } as PokemonSet);

describe('setProblems', () => {
  it('passes a normal set', () => expect(setProblems(set({}))).toEqual([]));
  it('flags three attacks of one type, and two non-STAB ones', () => {
    expect(setProblems(set({ moves: ['Dragon Claw', 'Outrage', 'Dragon Rush', 'Protect'] }))).toContain('3+ Dragon attacks');
    expect(setProblems(set({ moves: ['Earthquake', 'Fire Fang', 'Fire Blast', 'Protect'] }))).toContain('2 non-STAB Fire attacks');
  });
  it('flags items that clash with the moves', () => {
    expect(setProblems(set({ item: 'Choice Band' }))).toContain('Choice item with a status move');
    expect(setProblems(set({ item: 'Assault Vest' }))).toContain('Assault Vest with a status move');
    expect(setProblems(set({ item: 'Choice Specs', moves: ['Earthquake', 'Dragon Claw', 'Rock Slide', 'Stomping Tantrum'] }))).toContain('Choice Specs without special attacks');
    expect(setProblems(set({ item: 'Charcoal' }))).toContain('type item without that type of attack');
  });
  it('flags a nature or stat points for the wrong attacking side', () => {
    const p = setProblems(set({ nature: 'Modest', evs: { hp: 2, atk: 0, def: 0, spa: 32, spd: 0, spe: 32 } }));
    expect(p).toContain('+SpA nature without special attacks');
    expect(p).toContain('SpA stat points without special attacks');
  });
  it('only counts problems a change adds', () => {
    const bad = set({ moves: ['Dragon Claw', 'Outrage', 'Dragon Rush', 'Protect'] });
    expect(newProblems(bad, { ...bad, nature: 'Adamant' })).toEqual([]);
    expect(newProblems(set({}), bad)).toEqual(['3+ Dragon attacks']);
  });
});

describe('mutate keeps sets sensible', () => {
  it('adds no new set problems over 300 mutations of the meta teams', () => {
    const meta = loadSnapshot().teams, usage = buildUsage(meta), r = rng(5);
    let added = 0;
    for (let i = 0; i < 300; i++) {
      const base = { sets: meta[i % meta.length].sets, locks: Array(6).fill('species') as any };
      const m = mutate(base, usage, meta, r).team;
      m.sets.forEach((s, j) => { added += newProblems(base.sets[j], s).length; });
    }
    expect(added).toBe(0);
  });
});

describe('pruneChanges', () => {
  it('undoes changes that do not help and keeps the one that does', async () => {
    const base = parsePaste(require('fs').readFileSync(require('path').join(__dirname, '../fixtures/legal-team.txt'), 'utf8')).team!;
    const best = JSON.parse(JSON.stringify(base)) as PokemonSet[];
    best[0].nature = 'Timid'; // useless
    best[1].moves[0] = 'Draining Kiss'; // the one that "helps" in this fake scoring
    const fake = { evaluate: async (t: PokemonSet[]) => ({ teamKey: '', winRate: t[1].moves[0] === 'Draining Kiss' ? 0.6 : 0.5, ci95: [0, 1] as [number, number], perOpponent: [] }) };
    const out = await pruneChanges({ sets: best, locks: Array(6).fill('none') }, { sets: base, locks: Array(6).fill('none') }, [], fake as any, 1, 1, Date.now() + 10000);
    expect(out.team.sets[0].nature).toBe(base[0].nature);
    expect(out.team.sets[1].moves[0]).toBe('Draining Kiss');
  });
  it('revertChange undoes a move swap only', () => {
    const base = [set({})], t = [set({ moves: ['Earthquake', 'Outrage', 'Rock Slide', 'Protect'], nature: 'Adamant' })];
    expect(revertChange(t, base, { slot: 0, kind: 'move', from: 'Dragon Claw', to: 'Outrage' })[0]).toMatchObject({ moves: base[0].moves, nature: 'Adamant' });
  });
});
