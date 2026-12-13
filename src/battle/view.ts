import { PokemonSet } from '../engine/showdown';

export type StatKey = 'atk' | 'def' | 'spa' | 'spd' | 'spe';
export interface MonView {
  species: string; speciesId: string; types: string[]; hp: number; maxhp: number; hpPct: number;
  status: string; boosts: Record<string, number>; stats: Record<StatKey, number>;
  item: string; ability: string; moves: string[]; fainted: boolean;
  /** 0 or 1 when on the field, -1 on the bench */ position: number;
  isMega: boolean; protectedLastTurn: boolean; set: PokemonSet;
  /** moves this Pokémon has made since it came in (Fake Out works only at 0) */ movesSinceSwitch: number;
}
export interface SideView { id: 'p1' | 'p2'; active: (MonView | null)[]; bench: MonView[]; all: MonView[];
  tailwind: boolean; reflect: boolean; lightScreen: boolean; auroraVeil: boolean }
export interface BattleView { turn: number; me: SideView; foe: SideView; weather: string; terrain: string; trickRoom: boolean }

function monView(p: any): MonView {
  return {
    species: p.species.name, speciesId: p.species.id, types: p.getTypes(), hp: p.hp, maxhp: p.maxhp,
    hpPct: p.maxhp ? p.hp / p.maxhp : 0, status: p.status || '', boosts: { ...p.boosts },
    stats: { ...p.storedStats }, item: p.item || '', ability: p.ability || '',
    moves: p.moveSlots.map((m: any) => m.id), fainted: !!p.fainted || p.hp <= 0,
    position: p.isActive ? p.position : -1, isMega: !!p.species.isMega,
    // Showdown keeps a 'stall' volatile after a successful Protect-type move; it fades if not used again
    protectedLastTurn: !!p.volatiles?.stall,
    movesSinceSwitch: p.isActive ? p.activeMoveActions ?? 0 : 0,
    set: p.set,
  };
}

function sideView(side: any): SideView {
  const all = side.pokemon.map(monView);
  return {
    id: side.id, all,
    active: side.active.map((p: any) => (p && !p.fainted ? monView(p) : null)),
    bench: side.pokemon.filter((p: any) => !p.isActive && !p.fainted && p.hp > 0).map(monView),
    tailwind: !!side.sideConditions.tailwind, reflect: !!side.sideConditions.reflect,
    lightScreen: !!side.sideConditions.lightscreen, auroraVeil: !!side.sideConditions.auroraveil,
  };
}

export function makeView(battle: any, sideIndex: number): BattleView {
  return {
    turn: battle.turn, me: sideView(battle.sides[sideIndex]), foe: sideView(battle.sides[1 - sideIndex]),
    weather: battle.field.weather || '', terrain: battle.field.terrain || '',
    trickRoom: !!battle.field.pseudoWeather.trickroom,
  };
}
