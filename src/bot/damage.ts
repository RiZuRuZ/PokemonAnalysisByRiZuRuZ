import { dex } from '../engine/showdown';
import { MonView, BattleView } from '../battle/view';

const TYPE_ITEMS: Record<string, string> = {
  charcoal: 'Fire', mysticwater: 'Water', magnet: 'Electric', miracleseed: 'Grass', nevermeltice: 'Ice', blackbelt: 'Fighting',
  poisonbarb: 'Poison', softsand: 'Ground', sharpbeak: 'Flying', twistedspoon: 'Psychic', silverpowder: 'Bug', hardstone: 'Rock',
  spelltag: 'Ghost', dragonfang: 'Dragon', blackglasses: 'Dark', metalcoat: 'Steel', silkscarf: 'Normal', fairyfeather: 'Fairy',
};
const ABILITY_TYPE_BOOST: Record<string, [string, number]> = {
  transistor: ['Electric', 1.3], dragonsmaw: ['Dragon', 1.5], steelworker: ['Steel', 1.5], rockypayload: ['Rock', 1.5],
};
const ABSORB: Record<string, string> = {
  levitate: 'Ground', flashfire: 'Fire', waterabsorb: 'Water', stormdrain: 'Water', dryskin: 'Water', lightningrod: 'Electric',
  voltabsorb: 'Electric', motordrive: 'Electric', sapsipper: 'Grass', eartheater: 'Ground', wellbakedbody: 'Fire',
};
const SPREAD = new Set(['allAdjacentFoes', 'allAdjacent']);

function boosted(stat: number, stage: number): number {
  return Math.floor(stage >= 0 ? stat * (2 + stage) / 2 : stat * 2 / (2 - stage));
}

/**
 * Expected damage as a fraction of the defender's max HP (0..), min/max over the damage roll.
 * Own formula (no battle RNG is touched): level 50 damage formula with the common modifiers.
 * `spreadHit` = this move is hitting two targets (x0.75).
 */
export function estimateDamage(att: MonView, def: MonView, moveId: string, view: Pick<BattleView, 'weather' | 'terrain'> & { foe?: any; me?: any },
  spreadHit: boolean, defScreens?: { reflect: boolean; lightScreen: boolean; auroraVeil: boolean }): { min: number; max: number } {
  const move = dex.moves.get(moveId);
  if (!move.exists || move.category === 'Status' || !def.maxhp) return { min: 0, max: 0 };
  let type: string = move.type;
  const attAbility = dex.toID(att.ability), defAbility = dex.toID(def.ability);
  const sun = view.weather === 'sunnyday' || view.weather === 'desolateland';
  const rain = view.weather === 'raindance' || view.weather === 'primordialsea';
  const sand = view.weather === 'sandstorm', snow = view.weather === 'snowscape' || view.weather === 'snow' || view.weather === 'hail';
  if (move.id === 'weatherball' && view.weather) type = sun ? 'Fire' : rain ? 'Water' : sand ? 'Rock' : snow ? 'Ice' : type;
  if (move.id === 'terrainpulse' && view.terrain && grounded(att)) type = TERRAIN_TYPE[view.terrain] ?? type;
  if (attAbility === 'pixilate' && type === 'Normal') type = 'Fairy';
  if (attAbility === 'aerilate' && type === 'Normal') type = 'Flying';
  if (attAbility === 'refrigerate' && type === 'Normal') type = 'Ice';
  if (attAbility === 'galvanize' && type === 'Normal') type = 'Electric';
  if (ABSORB[defAbility] === type) return { min: 0, max: 0 };
  if (!dex.getImmunity(type, def.types)) {
    if (!(attAbility === 'scrappy' || attAbility === 'mindseye') || !['Normal', 'Fighting'].includes(type)) return { min: 0, max: 0 };
  }
  let bp = move.basePower || 0;
  if (!bp) bp = 60; // variable-power moves without a listed power: a middling guess
  if ((move.id === 'weatherball' && view.weather) || (move.id === 'terrainpulse' && view.terrain && grounded(att))) bp *= 2;
  if (move.id === 'expandingforce' && view.terrain === 'psychicterrain' && grounded(att)) bp = Math.floor(bp * 1.5);
  if (move.id === 'risingvoltage' && view.terrain === 'electricterrain' && grounded(def)) bp *= 2;
  if (move.id === 'mistyexplosion' && view.terrain === 'mistyterrain' && grounded(att)) bp = Math.floor(bp * 1.5);
  if (move.id === 'psyblade' && view.terrain === 'electricterrain') bp = Math.floor(bp * 1.5);
  if (['pixilate', 'aerilate', 'refrigerate', 'galvanize'].includes(attAbility) && move.type === 'Normal') bp = Math.floor(bp * 1.2);
  if (attAbility === 'technician' && bp <= 60) bp = Math.floor(bp * 1.5);
  if (attAbility === 'toughclaws' && move.flags?.['contact']) bp = Math.floor(bp * 1.3);
  if (attAbility === 'sharpness' && move.flags?.['slicing']) bp = Math.floor(bp * 1.5);
  if (attAbility === 'strongjaw' && move.flags?.['bite']) bp = Math.floor(bp * 1.5);
  if (attAbility === 'ironfist' && move.flags?.['punch']) bp = Math.floor(bp * 1.2);
  if (attAbility === 'megalauncher' && move.flags?.['pulse']) bp = Math.floor(bp * 1.5);
  if (attAbility === 'sheerforce' && move.secondaries) bp = Math.floor(bp * 1.3);
  if (move.id === 'eruption' || move.id === 'waterspout' || move.id === 'dragonenergy') bp = Math.max(1, Math.floor(150 * att.hpPct));
  const physical = move.category === 'Physical';
  let a = physical ? boosted(att.stats.atk, att.boosts.atk ?? 0) : boosted(att.stats.spa, att.boosts.spa ?? 0);
  let d = physical ? boosted(def.stats.def, def.boosts.def ?? 0) : boosted(def.stats.spd, def.boosts.spd ?? 0);
  if (move.id === 'psyshock' || move.id === 'psystrike' || move.id === 'secretsword') d = boosted(def.stats.def, def.boosts.def ?? 0);
  if (sand && !physical && def.types.includes('Rock')) d = Math.floor(d * 1.5);
  if (snow && physical && def.types.includes('Ice')) d = Math.floor(d * 1.5);
  if (dex.toID(def.item) === 'assaultvest' && !physical) d = Math.floor(d * 1.5);
  if (move.id === 'bodypress') a = boosted(att.stats.def, att.boosts.def ?? 0);
  const item = dex.toID(att.item);
  if (item === 'choiceband' && physical) a *= 1.5;
  if (item === 'choicespecs' && !physical) a *= 1.5;
  if (attAbility === 'hugepower' || attAbility === 'purepower') { if (physical) a *= 2; }
  if (attAbility === 'solarpower' && sun && !physical) a *= 1.5;
  if (attAbility === 'orichalcumpulse' && sun && physical) a *= 4 / 3;
  if (attAbility === 'hadronengine' && view.terrain === 'electricterrain' && !physical) a *= 4 / 3;
  if (attAbility === 'guts' && att.status && physical) a *= 1.5;
  let base = Math.floor(Math.floor(Math.floor(2 * 50 / 5 + 2) * bp * a / Math.max(1, d)) / 50) + 2;
  let mod = 1;
  if (spreadHit && (SPREAD.has(move.target) || move.id === 'expandingforce')) mod *= 0.75;
  if (sun) { if (type === 'Fire' || move.id === 'hydrosteam') mod *= 1.5; else if (type === 'Water') mod *= 0.5; }
  if (rain) { if (type === 'Water') mod *= 1.5; if (type === 'Fire') mod *= 0.5; }
  if ((move.id === 'solarbeam' || move.id === 'solarblade') && !sun && dex.toID(att.item) !== 'powerherb') mod *= 0.4; // charges a turn
  if (view.terrain && grounded(att)) {
    if (view.terrain === 'electricterrain' && type === 'Electric') mod *= 1.3;
    if (view.terrain === 'psychicterrain' && type === 'Psychic') mod *= 1.3;
    if (view.terrain === 'grassyterrain' && type === 'Grass') mod *= 1.3;
  }
  if (view.terrain === 'mistyterrain' && type === 'Dragon' && grounded(def)) mod *= 0.5;
  if (view.terrain === 'psychicterrain' && move.priority > 0 && grounded(def)) return { min: 0, max: 0 };
  if (att.types.includes(type)) mod *= attAbility === 'adaptability' ? 2 : 1.5;
  const eff = dex.getEffectiveness(type, def.types);
  mod *= Math.pow(2, eff);
  if (att.status === 'brn' && physical && attAbility !== 'guts') mod *= 0.5;
  if (item === 'lifeorb') mod *= 1.3;
  if (TYPE_ITEMS[item] === type) mod *= 1.2;
  if (item === 'expertbelt' && eff > 0) mod *= 1.2;
  const ab = ABILITY_TYPE_BOOST[attAbility];
  if (ab && ab[0] === type) mod *= ab[1];
  if (defScreens && !move.flags?.['bypasssub']) {
    if (defScreens.auroraVeil || (physical && defScreens.reflect) || (!physical && defScreens.lightScreen)) mod *= 2732 / 4096;
  }
  if (defAbility === 'multiscale' && def.hpPct >= 1) mod *= 0.5;
  if ((defAbility === 'filter' || defAbility === 'solidrock' || defAbility === 'prismarmor') && eff > 0) mod *= 0.75;
  if (defAbility === 'thickfat' && (type === 'Fire' || type === 'Ice')) mod *= 0.5;
  if (defAbility === 'heatproof' && type === 'Fire') mod *= 0.5;
  if (defAbility === 'fluffy' && move.flags?.['contact']) mod *= 0.5;
  const hits = Array.isArray(move.multihit) ? move.multihit[1] : (move.multihit || 1);
  const max = base * mod * (hits as number);
  return { min: (max * 0.85) / def.maxhp, max: max / def.maxhp };
}

const TERRAIN_TYPE: Record<string, string> = { electricterrain: 'Electric', psychicterrain: 'Psychic', grassyterrain: 'Grass', mistyterrain: 'Fairy' };

/** On the ground, so terrain affects it. */
export function grounded(m: MonView): boolean {
  return !m.types.includes('Flying') && dex.toID(m.ability) !== 'levitate' && dex.toID(m.item) !== 'airballoon';
}

/** Expanding Force hits both foes in Psychic Terrain. */
export function isSpreadIn(moveId: string, view: Pick<BattleView, 'terrain'>, att?: MonView): boolean {
  if (moveId === 'expandingforce' && view.terrain === 'psychicterrain' && (!att || grounded(att))) return true;
  return isSpread(moveId);
}

export function isSpread(moveId: string): boolean {
  return SPREAD.has(dex.moves.get(moveId).target);
}
