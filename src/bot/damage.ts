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
  if (ABSORB[defAbility] === type) return { min: 0, max: 0 };
  if (!dex.getImmunity(type, def.types)) {
    if (!(attAbility === 'scrappy' || attAbility === 'mindseye') || !['Normal', 'Fighting'].includes(type)) return { min: 0, max: 0 };
  }
  let bp = move.basePower || 0;
  if (!bp) bp = 60; // variable-power moves without a listed power: a middling guess
  if (move.id === 'eruption' || move.id === 'waterspout' || move.id === 'dragonenergy') bp = Math.max(1, Math.floor(150 * att.hpPct));
  const physical = move.category === 'Physical';
  let a = physical ? boosted(att.stats.atk, att.boosts.atk ?? 0) : boosted(att.stats.spa, att.boosts.spa ?? 0);
  const d = physical ? boosted(def.stats.def, def.boosts.def ?? 0) : boosted(def.stats.spd, def.boosts.spd ?? 0);
  if (move.id === 'bodypress') a = boosted(att.stats.def, att.boosts.def ?? 0);
  const item = dex.toID(att.item);
  if (item === 'choiceband' && physical) a *= 1.5;
  if (item === 'choicespecs' && !physical) a *= 1.5;
  if (attAbility === 'hugepower' || attAbility === 'purepower') { if (physical) a *= 2; }
  let base = Math.floor(Math.floor(Math.floor(2 * 50 / 5 + 2) * bp * a / Math.max(1, d)) / 50) + 2;
  let mod = 1;
  if (spreadHit && SPREAD.has(move.target)) mod *= 0.75;
  if (view.weather === 'sunnyday' || view.weather === 'desolateland') { if (type === 'Fire') mod *= 1.5; if (type === 'Water') mod *= 0.5; }
  if (view.weather === 'raindance' || view.weather === 'primordialsea') { if (type === 'Water') mod *= 1.5; if (type === 'Fire') mod *= 0.5; }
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

export function isSpread(moveId: string): boolean {
  return SPREAD.has(dex.moves.get(moveId).target);
}
