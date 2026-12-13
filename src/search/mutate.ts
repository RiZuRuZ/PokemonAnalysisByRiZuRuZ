import { dex, PokemonSet, validateTeam } from '../engine/showdown';
import { TunerTeam } from '../team/team';
import { newProblems } from '../team/sanity';
import { MetaTeam, UsageTable } from '../meta/types';

export type ChangeKind = 'species' | 'item' | 'ability' | 'move' | 'nature' | 'statPoints';
export interface Change { slot: number; kind: ChangeKind; from: string; to: string }
type Rand = () => number;

const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const;
const ALL_ITEMS: string[] = dex.items.all().filter((i: any) => !i.isNonstandard).map((i: any) => i.name);
const ALL_NATURES: string[] = dex.natures.all().map((n: any) => n.name);

const pick = <T>(xs: T[], r: Rand): T => xs[Math.floor(r() * xs.length)];
/** Weighted pick from a usage map (name → fraction); falls back to `fallback` 10% of the time or when empty. */
function fromUsage(map: Record<string, number> | undefined, fallback: string[], r: Rand, exclude: (x: string) => boolean): string | null {
  const entries = Object.entries(map ?? {}).filter(([k]) => !exclude(k));
  if (entries.length && r() < 0.9) {
    const total = entries.reduce((s, [, v]) => s + v, 0);
    let x = r() * total;
    for (const [k, v] of entries) { x -= v; if (x <= 0) return k; }
    return entries[entries.length - 1][0];
  }
  const rest = fallback.filter((k) => !exclude(k));
  return rest.length ? pick(rest, r) : null;
}

/** False for items that only work for certain Pokémon (Mega Stones, Light Ball, Thick Club...) on any other Pokémon. */
export function itemFits(species: string, item: string): boolean {
  const it = dex.items.get(item);
  if (!it.exists) return true;
  const sp = dex.species.get(species);
  const names = [sp.name, sp.baseSpecies, sp.changesFrom].filter(Boolean) as string[];
  if (it.megaStone) {
    const stone = it.megaStone as string | Record<string, string>;
    return typeof stone === 'string' ? names.includes(dex.species.get(stone).baseSpecies) : names.some((n) => n in stone);
  }
  if (Array.isArray(it.itemUser) && it.itemUser.length) return it.itemUser.some((u: string) => names.includes(u) || names.includes(dex.species.get(u).baseSpecies));
  return true;
}

function spText(evs: PokemonSet['evs']): string { return STATS.filter((k) => evs[k]).map((k) => `${k.toUpperCase()} ${evs[k]}`).join(' / '); }

function mutateOnce(sets: PokemonSet[], slot: number, kinds: ChangeKind[], usage: UsageTable, meta: MetaTeam[], r: Rand): Change | null {
  const set = sets[slot];
  const id = dex.toID(set.species);
  const u = usage[id];
  const kind = pick(kinds, r);
  const items = new Set(sets.filter((_s, i) => i !== slot).map((s) => dex.toID(s.item)));
  switch (kind) {
    case 'item': {
      const to = fromUsage(u?.items, ALL_ITEMS, r, (k) => dex.toID(k) === dex.toID(set.item) || items.has(dex.toID(k)) || !itemFits(set.species, k));
      if (!to) return null;
      const from = set.item; set.item = to; return { slot, kind, from, to };
    }
    case 'ability': {
      const abilities = Object.values(dex.species.get(set.species).abilities) as string[];
      const to = fromUsage(u?.abilities, abilities, r, (k) => k === set.ability || !abilities.includes(k));
      if (!to) return null;
      const from = set.ability; set.ability = to; return { slot, kind, from, to };
    }
    case 'move': {
      const i = Math.floor(r() * set.moves.length);
      const pool: string[] = [...dex.species.getMovePool(id)].map((m) => dex.moves.get(m).name);
      const have = new Set(set.moves.map((m) => dex.toID(m)));
      const to = fromUsage(u?.moves, pool, r, (k) => have.has(dex.toID(k)));
      if (!to) return null;
      const from = set.moves[i]; set.moves[i] = to; return { slot, kind, from, to };
    }
    case 'nature': {
      const to = fromUsage(u?.natures, ALL_NATURES, r, (k) => k === set.nature);
      if (!to) return null;
      const from = set.nature; set.nature = to; return { slot, kind, from, to };
    }
    case 'statPoints': {
      if (r() < 0.5) {
        // a spread with a purpose instead of a small random shift
        const atks = set.moves.map((m) => dex.moves.get(m)).filter((m) => m.exists && m.category !== 'Status');
        const phys = atks.filter((m) => m.category === 'Physical').length;
        const main = atks.length === 0 ? null : phys * 2 >= atks.length ? 'atk' : 'spa';
        const zero = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
        const templates: PokemonSet['evs'][] = main
          ? [{ ...zero, [main]: 32, spe: 32, hp: 2 }, { ...zero, hp: 32, [main]: 32, spd: 2 }, { ...zero, hp: 32, [main]: 32, def: 2 },
            { ...zero, hp: 32, spe: 32, [main]: 2 }, { ...zero, hp: 2, [main]: 32, spe: 32 }]
          : [{ ...zero, hp: 32, def: 17, spd: 17 }, { ...zero, hp: 32, spe: 32, def: 2 }, { ...zero, hp: 32, def: 2, spd: 32 }];
        const options = templates.filter((t) => spText(t) !== spText(set.evs));
        if (!options.length) return null;
        const from = spText(set.evs);
        set.evs = { ...pick(options, r) };
        return { slot, kind, from, to: spText(set.evs) };
      }
      const amount = 4 + Math.floor(r() * 5);
      const donors = STATS.filter((k) => set.evs[k] > 0), takers = STATS.filter((k) => set.evs[k] < 32);
      if (!donors.length || !takers.length) return null;
      const a = pick(donors, r), b = pick(takers.filter((k) => k !== a), r);
      if (!b) return null;
      const n = Math.min(amount, set.evs[a], 32 - set.evs[b]);
      if (n <= 0) return null;
      const from = spText(set.evs);
      set.evs = { ...set.evs, [a]: set.evs[a] - n, [b]: set.evs[b] + n };
      return { slot, kind, from, to: spText(set.evs) };
    }
    case 'species': {
      const species = new Set(sets.filter((_s, i) => i !== slot).map((s) => dex.toID(s.species)));
      const candidates = meta.flatMap((m) => m.sets).filter((s) => !species.has(dex.toID(s.species)) && dex.toID(s.species) !== id && !items.has(dex.toID(s.item)));
      if (!candidates.length) return null;
      const to = JSON.parse(JSON.stringify(pick(candidates, r))) as PokemonSet;
      const from = set.species; sets[slot] = to; return { slot, kind, from, to: to.species };
    }
  }
}

/** 1-2 random changes to unlocked parts; always returns a legal team (or the input with no changes after 20 tries). */
export function mutate(team: TunerTeam, usage: UsageTable, meta: MetaTeam[], r: Rand): { team: TunerTeam; changes: Change[] } {
  const open = team.locks.map((l, i) => [l, i] as const).filter(([l]) => l !== 'full').map(([, i]) => i);
  if (!open.length) return { team, changes: [] };
  for (let attempt = 0; attempt < 20; attempt++) {
    const sets: PokemonSet[] = JSON.parse(JSON.stringify(team.sets));
    const changes: Change[] = [];
    const n = r() < 0.6 ? 1 : 2;
    for (let k = 0; k < n; k++) {
      const slot = pick(open, r);
      const kinds: ChangeKind[] = ['item', 'ability', 'move', 'move', 'nature', 'statPoints', 'statPoints'];
      if (team.locks[slot] === 'none' && meta.length) kinds.push('species');
      const c = mutateOnce(sets, slot, kinds, usage, meta, r);
      if (c) changes.push(c);
    }
    // no change may make a set worse-formed (3 Dragon attacks, Choice item + Protect, Atk points on a special attacker...)
    if (changes.length && sets.some((s, i) => newProblems(team.sets[i].species === s.species ? team.sets[i] : s, s).length)) continue;
    if (changes.length && validateTeam(sets).length === 0) return { team: { sets, locks: [...team.locks] }, changes };
  }
  return { team, changes: [] };
}

/** Per unlocked slot take a's or b's set; keeps locks, Species Clause and Item Clause, and stays legal. */
export function crossover(a: TunerTeam, b: TunerTeam, r: Rand): TunerTeam {
  for (let attempt = 0; attempt < 10; attempt++) {
    const sets: PokemonSet[] = JSON.parse(JSON.stringify(a.sets));
    for (let i = 0; i < 6; i++) {
      if (a.locks[i] === 'full' || r() < 0.5) continue;
      const cand = b.sets[i];
      if (!cand) continue;
      if (a.locks[i] === 'species' && dex.toID(cand.species) !== dex.toID(sets[i].species)) continue;
      const others = sets.filter((_s, j) => j !== i);
      if (others.some((s) => dex.toID(s.species) === dex.toID(cand.species) || (cand.item && dex.toID(s.item) === dex.toID(cand.item)))) continue;
      sets[i] = JSON.parse(JSON.stringify(cand));
    }
    if (validateTeam(sets).length === 0) return { sets, locks: [...a.locks] };
  }
  return { sets: JSON.parse(JSON.stringify(a.sets)), locks: [...a.locks] };
}
