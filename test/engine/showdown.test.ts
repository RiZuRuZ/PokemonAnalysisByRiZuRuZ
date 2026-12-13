import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { validateTeam, Teams, FORMAT_ID } from '../../src/engine/showdown';

const legal = () => Teams.import(fs.readFileSync(path.join(__dirname, '../fixtures/legal-team.txt'), 'utf8'))!;

describe('validateTeam', () => {
  it('uses the Reg M-D format', () => {
    expect(FORMAT_ID).toBe('gen9championsvgc2026regmd');
  });
  it('accepts the legal fixture team', () => {
    expect(validateTeam(legal())).toEqual([]);
  });
  it('rejects more than 32 stat points in one stat', () => {
    const t = legal();
    t[0].evs.spa = 33;
    const problems = validateTeam(t);
    expect(problems.some((p) => p.includes('more than 32 Stat Points'))).toBe(true);
  });
  it('rejects a 5-Pokémon team', () => {
    expect(validateTeam(legal().slice(0, 5)).length).toBeGreaterThan(0);
  });
});
