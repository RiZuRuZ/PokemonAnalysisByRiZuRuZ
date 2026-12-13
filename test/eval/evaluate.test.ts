import { describe, it, expect, afterAll } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { Evaluator, wilson } from '../../src/eval/evaluate';
import { parsePaste } from '../../src/team/team';
import { MetaTeam } from '../../src/meta/types';
import { parsePokemonZoneTournament } from '../../src/meta/pokemonzone';

const fx = (f: string) => fs.readFileSync(path.join(__dirname, '../fixtures', f), 'utf8');
const team = parsePaste(fx('legal-team.txt')).team!;
const mirror: MetaTeam = { id: 'mirror', source: 'user', label: 'mirror', sets: team, weight: 1, date: '' };
const meta = parsePokemonZoneTournament(fx('pz-tournament.html'), { title: 'T', date: '' }).teams;

const one = new Evaluator(1), two = new Evaluator(2);
afterAll(async () => { await one.close(); await two.close(); });

describe('Evaluator', () => {
  it('a mirror match is close to even', async () => {
    const r = await one.evaluate(team, [mirror], 100, 1);
    expect(r.winRate).toBeGreaterThan(0.35);
    expect(r.winRate).toBeLessThan(0.65);
    expect(r.ci95[0]).toBeLessThan(r.winRate);
    expect(r.ci95[1]).toBeGreaterThan(r.winRate);
  });
  it('is repeatable for the same seedBase', async () => {
    const a = await one.evaluate(team, meta, 6, 42);
    const b = await one.evaluate(team, meta, 6, 42);
    expect(b).toEqual(a);
    expect(a.perOpponent.length).toBe(meta.length);
    expect(a.perOpponent[0].games).toBe(6);
  });
  it('gives identical results with 1 and 2 threads', async () => {
    const a = await one.evaluate(team, meta, 6, 7);
    const b = await two.evaluate(team, meta, 6, 7);
    expect(b).toEqual(a);
  });
  it('weights opponents', async () => {
    const r = await one.evaluate(team, meta, 4, 3);
    const w = meta.reduce((s, m) => s + m.weight, 0);
    const expected = r.perOpponent.reduce((s, p, i) => s + p.winRate * meta[i].weight, 0) / w;
    expect(r.winRate).toBeCloseTo(expected, 10);
  });
  it('wilson interval behaves', () => {
    const [lo, hi] = wilson(0.5, 100);
    expect(lo).toBeCloseTo(0.4038, 3);
    expect(hi).toBeCloseTo(0.5962, 3);
    expect(wilson(0, 0)).toEqual([0, 1]);
  });
});
