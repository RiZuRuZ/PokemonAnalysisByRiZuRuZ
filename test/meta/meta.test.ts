import { describe, it, expect, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parsePokemonZoneTournament, parsePokemonZoneList, placingWeight } from '../../src/meta/pokemonzone';
import { fillStatPoints, buildUsage } from '../../src/meta/spreads';
import { refreshMeta, loadMeta, addUserTeam, loadSnapshot } from '../../src/meta/store';
import { validateTeam } from '../../src/engine/showdown';

const fx = (f: string) => fs.readFileSync(path.join(__dirname, '../fixtures', f), 'utf8');

describe('pokemon-zone parsing', () => {
  it('reads full sets from a tournament page and skips broken teams with a warning', () => {
    const { teams, warnings } = parsePokemonZoneTournament(fx('pz-tournament.html'), { title: 'METAVGC ARENA #7', date: 'Dec 12, 2026' });
    expect(teams.length).toBe(3);
    const heatran = teams[0].sets.find((s) => s.species === 'Heatran')!;
    expect(heatran.item).toBe('Life Orb');
    expect(heatran.nature).toBe('Modest');
    expect(heatran.moves.length).toBe(4);
    expect(teams[0].label).toBe('aerxdri #1 METAVGC ARENA #7');
    expect(teams[0].weight).toBe(1);
    expect(teams[2].weight).toBe(0.5);
    expect(warnings.some((w) => w.includes('BadData'))).toBe(true);
  });
  it('every parsed team is legal once stat points are filled', () => {
    const { teams } = parsePokemonZoneTournament(fx('pz-tournament.html'), { title: 'T', date: '' });
    for (const t of teams) expect(validateTeam(t.sets)).toEqual([]);
  });
  it('lists only Reg M-D tournaments from the index page', () => {
    const list = parsePokemonZoneList(fx('pz-list.html'));
    expect(list.map((t) => t.url)).toEqual([
      'https://www.pokemon-zone.com/champions/tournaments/friday-fight-night-85/',
      'https://www.pokemon-zone.com/champions/tournaments/metavgc-arena-7-reg-m-d-10/',
    ]);
  });
  it('weights placings', () => {
    expect([1, 4, 5, 8, 9, 16, 17].map(placingWeight)).toEqual([1, 1, 0.7, 0.7, 0.5, 0.5, 0.3]);
  });
});

describe('stat points', () => {
  it('fills a physical attacker with Atk + Spe and a little HP', () => {
    const { teams } = parsePokemonZoneTournament(fx('pz-tournament.html'), { title: 'T', date: '' });
    const set = teams[0].sets.find((s) => s.species === 'Staraptor')!;
    const filled = fillStatPoints({ ...set, evs: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 } }, {});
    expect(filled.evs).toEqual({ hp: 2, atk: 32, def: 0, spa: 0, spd: 0, spe: 32 });
  });
  it('builds usage fractions from teams', () => {
    const { teams } = parsePokemonZoneTournament(fx('pz-tournament.html'), { title: 'T', date: '' });
    const u = buildUsage(teams);
    expect(u.heatran.items['Life Orb']).toBe(1);
    expect(u.raichu.moves['Fake Out']).toBe(1);
  });
});

describe('store', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-')); });
  const fetcher = async (url: string) => {
    if (url.endsWith('/tournaments/')) return fx('pz-list.html');
    if (url.includes('metavgc')) return fx('pz-tournament.html');
    return '<html><body><div id="tab-top-teams"></div></body></html>';
  };
  it('refreshes from the web, dedupes and caches', async () => {
    const r = await refreshMeta({ maxTournaments: 5, fetch: fetcher, dataDir: dir, delayMs: 0 });
    expect(r.teams.length).toBe(3);
    expect(loadMeta(dir)!.teams.length).toBe(3);
  });
  it('falls back to the cache with a warning when fetching fails', async () => {
    await refreshMeta({ maxTournaments: 5, fetch: fetcher, dataDir: dir, delayMs: 0 });
    const r = await refreshMeta({ maxTournaments: 5, fetch: async () => { throw new Error('offline'); }, dataDir: dir, delayMs: 0 });
    expect(r.teams.length).toBe(3);
    expect(r.warnings.some((w) => w.includes('cache'))).toBe(true);
  });
  it('with no cache and a blocked site uses the built-in snapshot and keeps pasted teams', async () => {
    const mine = addUserTeam(fx('legal-team.txt'), 1.5, dir);
    const r = await refreshMeta({ maxTournaments: 5, fetch: async (u) => { throw new Error(`HTTP 403 for ${u}`); }, dataDir: dir, delayMs: 0 });
    expect(r.teams.filter((t) => t.source === 'pokemon-zone').length).toBeGreaterThanOrEqual(60);
    expect(r.teams.some((t) => t.id === mine.id)).toBe(true);
    expect(r.warnings.join(' ')).toMatch(/built-in/);
    expect(loadMeta(dir)!.teams.length).toBe(r.teams.length);
  });
  it('the built-in snapshot holds legal, fully filled Reg M-D teams', () => {
    const s = loadSnapshot();
    expect(s.teams.length).toBeGreaterThanOrEqual(60);
    for (const t of s.teams) { expect(t.sets.length).toBe(6); for (const x of t.sets) expect(Object.values(x.evs).reduce((a, b) => a + b, 0)).toBe(66); }
    expect(s.teams[0].label).toMatch(/#1 /);
    expect(s.date).toMatch(/2026/);
  });
  it('adds a pasted opponent team', () => {
    const t = addUserTeam(fx('legal-team.txt'), 1.5, dir);
    expect(t.source).toBe('user');
    expect(t.weight).toBe(1.5);
    expect(loadMeta(dir)!.teams.some((x) => x.id === t.id)).toBe(true);
    expect(() => addUserTeam('nonsense', 1, dir)).toThrow();
  });
});
