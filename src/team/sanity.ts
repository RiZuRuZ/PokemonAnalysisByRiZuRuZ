import { dex, PokemonSet } from '../engine/showdown';

const CHOICE = new Set(['choiceband', 'choicespecs', 'choicescarf']);
const TYPE_ITEMS: Record<string, string> = {
  charcoal: 'Fire', mysticwater: 'Water', magnet: 'Electric', miracleseed: 'Grass', nevermeltice: 'Ice', blackbelt: 'Fighting',
  poisonbarb: 'Poison', softsand: 'Ground', sharpbeak: 'Flying', twistedspoon: 'Psychic', silverpowder: 'Bug', hardstone: 'Rock',
  spelltag: 'Ghost', dragonfang: 'Dragon', blackglasses: 'Dark', metalcoat: 'Steel', silkscarf: 'Normal', fairyfeather: 'Fairy',
};
const ATTACK_BOOST_ITEMS = new Set(['lifeorb', 'expertbelt', 'choiceband', 'choicespecs', 'muscleband', 'wiseglasses']);

/**
 * Things a sensible player would not put on a set, each as a short code. The tuner rejects a change that adds one
 * (sets the player typed in keep theirs).
 */
export function setProblems(set: PokemonSet): string[] {
  const out: string[] = [];
  const types = dex.species.get(set.species).types as string[];
  const moves = set.moves.map((m) => dex.moves.get(m)).filter((m) => m.exists);
  const attacks = moves.filter((m) => m.category !== 'Status');
  const status = moves.filter((m) => m.category === 'Status');
  const item = dex.toID(set.item);
  const byType: Record<string, number> = {};
  for (const m of attacks) byType[m.type] = (byType[m.type] ?? 0) + 1;
  for (const [t, n] of Object.entries(byType)) {
    if (n > 2) out.push(`3+ ${t} attacks`);
    else if (n === 2 && !types.includes(t)) out.push(`2 non-STAB ${t} attacks`);
  }
  if (CHOICE.has(item) && status.length) out.push('Choice item with a status move');
  if (item === 'assaultvest' && status.length) out.push('Assault Vest with a status move');
  if (item === 'choiceband' && !attacks.some((m) => m.category === 'Physical')) out.push('Choice Band without physical attacks');
  if (item === 'choicespecs' && !attacks.some((m) => m.category === 'Special')) out.push('Choice Specs without special attacks');
  if (ATTACK_BOOST_ITEMS.has(item) && attacks.length < 2) out.push('attack item on a support set');
  if (TYPE_ITEMS[item] && !attacks.some((m) => m.type === TYPE_ITEMS[item])) out.push('type item without that type of attack');
  if (item === 'weaknesspolicy' && attacks.length < 2) out.push('Weakness Policy on a support set');
  const nature = dex.natures.get(set.nature);
  const physical = attacks.filter((m) => m.category === 'Physical').length, special = attacks.length - physical;
  if (nature.plus === 'atk' && physical === 0 && special > 0) out.push('+Atk nature without physical attacks');
  if (nature.plus === 'spa' && special === 0 && physical > 0) out.push('+SpA nature without special attacks');
  if ((set.evs?.atk ?? 0) >= 16 && physical === 0 && !moves.some((m) => m.id === 'foulplay')) out.push('Atk stat points without physical attacks');
  if ((set.evs?.spa ?? 0) >= 16 && special === 0) out.push('SpA stat points without special attacks');
  return out;
}

/** Problems in `after` that `before` did not already have. */
export function newProblems(before: PokemonSet, after: PokemonSet): string[] {
  const had = new Set(setProblems(before));
  return setProblems(after).filter((p) => !had.has(p));
}
