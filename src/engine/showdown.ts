// Thin wrapper over Pokémon Showdown's simulator (Champions mod, pinned GitHub build).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const PS = require('pokemon-showdown/dist/sim');

export interface StatsTable { hp: number; atk: number; def: number; spa: number; spd: number; spe: number }
export interface PokemonSet {
  name: string; species: string; item: string; ability: string; moves: string[];
  nature: string; gender: string; evs: StatsTable; ivs: StatsTable; level: number;
  teraType?: string; shiny?: boolean;
}

export const FORMAT_ID = 'gen9championsvgc2026regmd';
export const Dex = PS.Dex;
export const Teams: { import(s: string): PokemonSet[] | null; export(t: PokemonSet[]): string; pack(t: PokemonSet[]): string } = PS.Teams;
export const BattleStream = PS.BattleStream;
export const getPlayerStreams = PS.getPlayerStreams;
export const PRNG = PS.PRNG;
export const TeamValidator = PS.TeamValidator;
export const dex = PS.Dex.forFormat(FORMAT_ID);

let validator: any = null;
/** Returns the validator's problems for this team; empty means legal in Reg M-D. */
export function validateTeam(team: PokemonSet[]): string[] {
  validator ??= PS.TeamValidator.get(FORMAT_ID);
  const copy = JSON.parse(JSON.stringify(team));
  return validator.validateTeam(copy) ?? [];
}
