import { createHash } from 'crypto';
import { Teams, validateTeam, PokemonSet } from '../engine/showdown';

export type LockMode = 'none' | 'species' | 'full';
export interface TunerTeam { sets: PokemonSet[]; locks: LockMode[] }

export function parsePaste(text: string): { team?: PokemonSet[]; errors: string[] } {
  let team: PokemonSet[] | null = null;
  try { team = Teams.import(text || ''); } catch { team = null; }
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
