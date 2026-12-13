import { describe, it, expect, afterAll } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { Evaluator } from '../src/eval/evaluate';
import { runJob } from '../src/eval/jobs';
import { parsePaste, statPointNotes } from '../src/team/team';
import { parsePokemonZoneTournament } from '../src/meta/pokemonzone';
import { runSearch, SearchOptions } from '../src/search/search';
import { buildUsage } from '../src/meta/spreads';

const fx = (f: string) => fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8');
const legal = fx('legal-team.txt');
const sets = parsePaste(legal).team!;
const meta = parsePokemonZoneTournament(fx('pz-tournament.html'), { title: 'T', date: '' }).teams.slice(0, 2);

describe('final review fixes', () => {
  it('a worker that died while idle does not hang evaluation', async () => {
    const ev = new Evaluator(2);
    await new Promise((r) => setTimeout(r, 1500));
    await Promise.all((ev as any).workers.map((w: any) => w.terminate()));
    await new Promise((r) => setTimeout(r, 200));
    const res = await Promise.race([ev.evaluate(sets, meta, 2, 1), new Promise((r) => setTimeout(() => r('hung'), 15000))]);
    expect(res).not.toBe('hung');
    await ev.close();
  }, 30000);

  it('workers load even when started from another folder', () => {
    const script = `const { Evaluator } = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'eval', 'evaluate.ts'))});
      const { parsePaste } = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'team', 'team.ts'))});
      const s = parsePaste(require('fs').readFileSync(${JSON.stringify(path.join(__dirname, 'fixtures', 'legal-team.txt'))}, 'utf8')).team;
      const ev = new Evaluator(2);
      setTimeout(async () => { const r = await ev.evaluate(s, [{ id: 'x', source: 'user', label: 'x', sets: s, weight: 1, date: '' }], 4, 1); console.log('OK', r.perOpponent[0].games); await ev.close(); process.exit(0); }, 1500);
      setTimeout(() => { console.log('HUNG'); process.exit(1); }, 20000);`;
    const tsx = path.join(__dirname, '..', 'node_modules', '.bin', 'tsx');
    const out = execFileSync(tsx, ['-e', script], { cwd: '/tmp', encoding: 'utf8' });
    expect(out).toContain('OK 4');
  }, 30000);

  it('a battle that throws counts as a draw instead of failing the run', () => {
    const r = runJob({ a: sets, b: [{ ...sets[0], species: 'NotAPokemonAtAll' } as any], seed: [1, 2, 3, 4], flip: false });
    expect(r.result).toBe(0.5);
    expect(r.crashed).toBe(true);
  });

  it('notices sets with fewer than 66 stat points', () => {
    const bare = legal.replace(/^EVs:.*\r?\n/gm, '');
    const t = parsePaste(bare).team!;
    const notes = statPointNotes(t);
    expect(notes.length).toBe(6);
    expect(notes[0]).toMatch(/Heatran.*0 of 66/);
    expect(statPointNotes(sets)).toEqual([]);
  });

  it('maps plain Floette holding Floettite to Floette-Eternal', () => {
    const p = legal.replace('Floette-Eternal', 'Floette');
    expect(p).toMatch(/^Floette @/m);
    const r = parsePaste(p);
    expect(r.errors).toEqual([]);
    expect(r.team![1].species).toBe('Floette-Eternal');
    const html = fx('pz-tournament.html').replace(/Floette-Eternal/g, 'Floette');
    const before = parsePokemonZoneTournament(fx('pz-tournament.html'), { title: 'T', date: '' }).teams.length;
    expect(parsePokemonZoneTournament(html, { title: 'T', date: '' }).teams.length).toBe(before);
  });

  it('stops within the budget, final check included, and reports final-phase progress', async () => {
    const ev = new Evaluator(1);
    const opts: SearchOptions = { timeBudgetMs: 4000, population: 16, elite: 4, gamesPerOpponent: 6, finalGamesPerOpponent: 200, seed: 3 };
    const phases: string[] = [];
    const t0 = Date.now();
    await runSearch({ sets, locks: Array(6).fill('none') }, meta, buildUsage(meta), ev, opts, (p) => phases.push(p.phase ?? 'search'));
    expect(Date.now() - t0).toBeLessThan(opts.timeBudgetMs * 1.5);
    expect(phases).toContain('final');
    await ev.close();
  }, 60000);

  it('abort takes effect within a generation', async () => {
    const ev = new Evaluator(1);
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 300);
    const t0 = Date.now();
    await runSearch({ sets, locks: Array(6).fill('none') }, meta, buildUsage(meta), ev,
      { timeBudgetMs: 600000, population: 40, elite: 4, gamesPerOpponent: 20, finalGamesPerOpponent: 4, seed: 4 }, () => {}, ac.signal);
    expect(Date.now() - t0).toBeLessThan(6000);
    await ev.close();
  }, 60000);
});
