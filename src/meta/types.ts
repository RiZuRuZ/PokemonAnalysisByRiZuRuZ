import { PokemonSet } from '../engine/showdown';

export interface MetaTeam { id: string; source: 'pokemon-zone' | 'pikalytics' | 'user'; label: string; sets: PokemonSet[]; weight: number; date: string }
export interface SpeciesUsage { items: Record<string, number>; moves: Record<string, number>; abilities: Record<string, number>; natures: Record<string, number>; spreads: Record<string, number> }
export type UsageTable = Record<string, SpeciesUsage>;
