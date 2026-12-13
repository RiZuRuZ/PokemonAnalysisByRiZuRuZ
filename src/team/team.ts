import { createHash } from 'crypto';
import { Teams, validateTeam, PokemonSet, dex } from '../engine/showdown';

export type LockMode = 'none' | 'species' | 'full';
export interface TunerTeam { sets: PokemonSet[]; locks: LockMode[] }

export function parsePaste(text: string): { team?: PokemonSet[]; errors: string[] } {
  let team: PokemonSet[] | null = null;
  try { team = Teams.import(text || ''); } catch { team = null; }
  if (team) team = normalizeSets(team);
  if (!team || !team.length) return { errors: ['Could not read any Pokémon from the paste.'] };
  const errors: string[] = [];
  if (team.length !== 6) errors.push(`A team needs exactly 6 Pokémon (found ${team.length}).`);
  errors.push(...validateTeam(team));
  return { team, errors: [...new Set(errors)] };
}

export function toPaste(sets: PokemonSet[]): string {
  return Teams.export(sets);
}

/** Stable, order-independent hash of a team's sets. */
export function teamKey(sets: PokemonSet[]): string {
  const parts = sets.map((s) => Teams.pack([s])).sort();
  return createHash('sha1').update(parts.join('\n')).digest('hex').slice(0, 16);
}

/** Fixes names that sites write differently from Showdown: Mega Floette is "Floette-Eternal" there, often just "Floette" elsewhere. */
export function normalizeSets(sets: PokemonSet[]): PokemonSet[] {
  return sets.map((s) => {
    const isFloette = dex.toID(s.species) === 'floette';
    const eternal = dex.toID(s.item) === 'floettite' || s.moves.some((m) => dex.toID(m) === 'lightofruin');
    return isFloette && eternal ? { ...s, species: 'Floette-Eternal', name: s.name && dex.toID(s.name) === 'floette' ? 'Floette-Eternal' : s.name } : s;
  });
}

const SP_KEYS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const;
export const spTotal = (s: PokemonSet) => SP_KEYS.reduce((a, k) => a + (s.evs?.[k] ?? 0), 0);

/** One line per Pokémon that does not use all 66 stat points (pastes from pokemon-zone have none). */
export function statPointNotes(sets: PokemonSet[]): string[] {
  return sets.filter((s) => spTotal(s) < 66).map((s) => `${s.species} has ${spTotal(s)} of 66 stat points`);
}
