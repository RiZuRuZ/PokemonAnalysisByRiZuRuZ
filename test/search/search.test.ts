import { describe, it, expect, afterAll } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { runSearch, diffTeams, SearchOptions } from '../../src/search/search';
import { Evaluator } from '../../src/eval/evaluate';
import { parsePaste, TunerTeam } from '../../src/team/team';
import { parsePokemonZoneTournament } from '../../src/meta/pokemonzone';
import { buildUsage } from '../../src/meta/spreads';

const fx = (f: string) => fs.readFileSync(path.join(__dirname, '../fixtures', f), 'utf8');
const sets = parsePaste(fx('legal-team.txt')).team!;
const meta = parsePokemonZoneTournament(fx('pz-tournament.html'), { title: 'T', date: '' }).teams.slice(0, 2);
const usage = buildUsage(meta);
const ev = new Evaluator(1);
afterAll(() => ev.close());
const opts: SearchOptions = { timeBudgetMs: 3000, population: 6, elite: 2, gamesPerOpponent: 2, finalGamesPerOpponent: 4, seed: 1 };
const open: TunerTeam = { sets, locks: ['full', 'none', 'none', 'none', 'none', 'none'] };

describe('runSearch', () => {
  it('finishes near its budget and does not lose to the baseline by much', async () => {
    const t0 = Date.now();
    let calls = 0;
    const r = await runSearch(open, meta, usage, ev, opts, () => { calls++; });
    expect(Date.now() - t0).toBeLessThan(opts.timeBudgetMs + 10000);
    expect(calls).toBeGreaterThan(0);
    expect(r.top.length).toBeGreaterThan(0);
    expect(r.top[0].result.winRate).toBeGreaterThanOrEqual(r.baseline.result.winRate - 0.05);
    expect(r.top[0].result.perOpponent[0].games).toBe(4);
    for (const c of r.top) expect(c.team.sets[0]).toEqual(sets[0]);
  });
  it('stops early on abort and still returns', async () => {
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 200);
    const t0 = Date.now();
    const r = await runSearch(open, meta, usage, ev, { ...opts, timeBudgetMs: 60000 }, () => {}, ac.signal);
    expect(Date.now() - t0).toBeLessThan(30000);
    expect(r.baseline).toBeTruthy();
  });
  it('with every slot locked returns just the baseline and never reports progress', async () => {
    let calls = 0;
    const r = await runSearch({ sets, locks: Array(6).fill('full') }, meta, usage, ev, opts, () => { calls++; });
    expect(calls).toBe(0);
    expect(r.top).toEqual([r.baseline]);
  });
});

describe('diffTeams', () => {
  it('lists net changes per slot', () => {
    const b = JSON.parse(JSON.stringify(sets));
    b[3].item = 'Sitrus Berry'; b[4].moves[1] = 'Wave Crash'; b[2].nature = 'Modest';
    const d = diffTeams(sets, b);
    expect(d).toEqual([
      { slot: 2, kind: 'nature', from: 'Timid', to: 'Modest' },
      { slot: 3, kind: 'item', from: 'Staraptite', to: 'Sitrus Berry' },
      { slot: 4, kind: 'move', from: 'Aqua Jet', to: 'Wave Crash' },
    ]);
    expect(diffTeams(sets, sets)).toEqual([]);
  });
});
