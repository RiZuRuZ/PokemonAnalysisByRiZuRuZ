import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { parsePaste, toPaste, teamKey } from '../../src/team/team';

const fixture = fs.readFileSync(path.join(__dirname, '../fixtures/legal-team.txt'), 'utf8');

describe('team', () => {
  it('round-trips a paste', () => {
    const a = parsePaste(fixture);
    expect(a.errors).toEqual([]);
    const b = parsePaste(toPaste(a.team!));
    expect(b.errors).toEqual([]);
    expect(b.team).toEqual(a.team);
  });
  it('reports an illegal move with the Pokémon name', () => {
    const r = parsePaste(fixture.replace('- Earth Power\n- Heat Wave', '- Spore\n- Heat Wave'));
    expect(r.errors.some((e) => e.includes('Heatran'))).toBe(true);
  });
  it('requires exactly 6 Pokémon', () => {
    const five = fixture.split('\n\n').slice(0, 5).join('\n\n');
    expect(parsePaste(five).errors.length).toBeGreaterThan(0);
  });
  it('gives an empty paste an error, not a crash', () => {
    expect(parsePaste('').errors.length).toBeGreaterThan(0);
  });
  it('teamKey ignores order', () => {
    const t = parsePaste(fixture).team!;
    expect(teamKey([...t].reverse())).toBe(teamKey(t));
    const t2 = JSON.parse(JSON.stringify(t)); t2[0].item = 'Leftovers';
    expect(teamKey(t2)).not.toBe(teamKey(t));
  });
});
