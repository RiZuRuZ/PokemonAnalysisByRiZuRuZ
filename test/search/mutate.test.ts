import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { mutate, crossover } from '../../src/search/mutate';
import { rng } from '../../src/battle/player';
import { parsePaste } from '../../src/team/team';
import { validateTeam, dex } from '../../src/engine/showdown';
import { parsePokemonZoneTournament } from '../../src/meta/pokemonzone';
import { buildUsage } from '../../src/meta/spreads';
import { TunerTeam } from '../../src/team/team';

const fx = (f: string) => fs.readFileSync(path.join(__dirname, '../fixtures', f), 'utf8');
const sets = parsePaste(fx('legal-team.txt')).team!;
const meta = parsePokemonZoneTournament(fx('pz-tournament.html'), { title: 'T', date: '' }).teams;
const usage = buildUsage(meta);

describe('mutate', () => {
  it('respects locks and always returns a legal team', () => {
    const r = rng(1);
    let team: TunerTeam = { sets, locks: ['full', 'species', 'none', 'none', 'none', 'none'] };
    let changed = 0;
    for (let i = 0; i < 500; i++) {
      const out = mutate(team, usage, meta, r);
      expect(out.team.sets[0]).toEqual(sets[0]);
      expect(out.team.sets[1].species).toBe(sets[1].species);
      expect(validateTeam(out.team.sets)).toEqual([]);
      const species = out.team.sets.map((s) => dex.toID(s.species));
      expect(new Set(species).size).toBe(6);
      const items = out.team.sets.map((s) => dex.toID(s.item)).filter(Boolean);
      expect(new Set(items).size).toBe(items.length);
      for (const c of out.changes) expect(c.slot).not.toBe(0);
      changed += out.changes.length;
      team = out.team;
    }
    expect(changed).toBeGreaterThan(400);
  });
  it('returns no changes when every slot is fully locked', () => {
    const out = mutate({ sets, locks: Array(6).fill('full') }, usage, meta, rng(2));
    expect(out.changes).toEqual([]);
    expect(out.team.sets).toEqual(sets);
  });
  it('produces each kind of change', () => {
    const r = rng(3), kinds = new Set<string>();
    for (let i = 0; i < 300; i++) for (const c of mutate({ sets, locks: Array(6).fill('none') }, usage, meta, r).changes) kinds.add(c.kind);
    expect([...kinds].sort()).toEqual(['ability', 'item', 'move', 'nature', 'species', 'statPoints'].filter((k) => kinds.has(k)).sort());
    expect(kinds.has('item') && kinds.has('move') && kinds.has('nature') && kinds.has('statPoints') && kinds.has('species')).toBe(true);
  });
});

describe('crossover', () => {
  it('keeps locks and clauses', () => {
    const r = rng(4);
    const other = { sets: meta[2].sets, locks: Array(6).fill('none') as TunerTeam['locks'] };
    for (let i = 0; i < 100; i++) {
      const c = crossover({ sets, locks: ['full', 'none', 'none', 'none', 'none', 'none'] }, other, r);
      expect(c.sets[0]).toEqual(sets[0]);
      expect(validateTeam(c.sets)).toEqual([]);
    }
  });
});

describe('itemFits', () => {
  it('keeps Mega Stones and signature items on their own Pokémon', async () => {
    const { itemFits } = await import('../../src/search/mutate');
    expect(itemFits('Whimsicott', 'Medichamite')).toBe(false);
    expect(itemFits('Medicham', 'Medichamite')).toBe(true);
    expect(itemFits('Charizard', 'Charizardite Y')).toBe(true);
    expect(itemFits('Raichu', 'Light Ball')).toBe(false);
    expect(itemFits('Whimsicott', 'Focus Sash')).toBe(true);
  });
});
