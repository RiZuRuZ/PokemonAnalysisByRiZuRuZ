import { dex, PokemonSet, Teams } from '../engine/showdown';
import { MetaTeam, UsageTable } from './types';

const KEYS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const;

export function spreadKey(evs: PokemonSet['evs']): string { return KEYS.map((k) => evs[k] ?? 0).join('/'); }

/** Fills stat points: the most common spread for the species, else 32 in the stronger attacking stat, 32 Speed, 2 HP. */
export function fillStatPoints(set: PokemonSet, usage: UsageTable): PokemonSet {
  const out: PokemonSet = JSON.parse(JSON.stringify(set));
  const total = KEYS.reduce((s, k) => s + (out.evs?.[k] ?? 0), 0);
  if (total > 0) return out;
  const u = usage[dex.toID(set.species)];
  const best = u && Object.entries(u.spreads).sort((a, b) => b[1] - a[1])[0];
  if (best) {
    const v = best[0].split('/').map(Number);
    out.evs = { hp: v[0], atk: v[1], def: v[2], spa: v[3], spd: v[4], spe: v[5] };
    return out;
  }
  const moves = set.moves.map((m) => dex.moves.get(m));
  const phys = moves.filter((m) => m.category === 'Physical').length;
  const spec = moves.filter((m) => m.category === 'Special').length;
  const nature = dex.natures.get(set.nature);
  let attack: 'atk' | 'spa' = phys > spec ? 'atk' : spec > phys ? 'spa' : 'atk';
  if (phys === spec) attack = nature.plus === 'spa' ? 'spa' : nature.plus === 'atk' ? 'atk' : (dex.species.get(set.species).baseStats.spa > dex.species.get(set.species).baseStats.atk ? 'spa' : 'atk');
  if (phys === 0 && spec === 0) { out.evs = { hp: 32, atk: 0, def: 17, spa: 0, spd: 17, spe: 0 }; return out; }
  out.evs = { hp: 2, atk: 0, def: 0, spa: 0, spd: 0, spe: 32 };
  out.evs[attack] = 32;
  return out;
}

/** Usage fractions per species from a set of teams (each species counted once per team). */
export function buildUsage(teams: MetaTeam[]): UsageTable {
  const counts: Record<string, { n: number; items: Record<string, number>; moves: Record<string, number>; abilities: Record<string, number>; natures: Record<string, number>; spreads: Record<string, number> }> = {};
  const bump = (o: Record<string, number>, k: string) => { if (k) o[k] = (o[k] ?? 0) + 1; };
  for (const t of teams) for (const s of t.sets) {
    const id = dex.toID(s.species);
    const c = (counts[id] ??= { n: 0, items: {}, moves: {}, abilities: {}, natures: {}, spreads: {} });
    c.n++;
    bump(c.items, s.item); bump(c.abilities, s.ability); bump(c.natures, s.nature);
    for (const m of s.moves) bump(c.moves, dex.moves.get(m).name);
    if (t.source === 'user') bump(c.spreads, spreadKey(s.evs));
  }
  const table: UsageTable = {};
  for (const [id, c] of Object.entries(counts)) {
    const frac = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v / c.n]));
    table[id] = { items: frac(c.items), moves: frac(c.moves), abilities: frac(c.abilities), natures: frac(c.natures), spreads: frac(c.spreads) };
  }
  return table;
}

export { Teams };
