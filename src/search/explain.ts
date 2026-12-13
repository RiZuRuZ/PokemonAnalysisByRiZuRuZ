import { dex, PokemonSet, validateTeam } from '../engine/showdown';
import { MetaTeam } from '../meta/types';
import { Change } from './mutate';
import { Candidate, revertChange } from './search';

interface EvaluatorLike { evaluate(team: PokemonSet[], meta: MetaTeam[], games: number, seedBase: number): Promise<{ winRate: number }> }

const WORD: Record<Change['kind'], string> = { species: 'Pokémon', item: 'item', ability: 'ability', move: 'move', nature: 'nature', statPoints: 'stat points' };
const pct = (x: number) => `${x >= 0 ? '+' : '-'}${Math.abs(x * 100).toFixed(1)}%`;

/** The baseline with only this one change from `best` applied. */
export function applyChange(base: PokemonSet[], c: Change, best: PokemonSet[]): PokemonSet[] {
  const t: PokemonSet[] = JSON.parse(JSON.stringify(base));
  const src = best[c.slot], dst = t[c.slot];
  switch (c.kind) {
    case 'species': t[c.slot] = JSON.parse(JSON.stringify(src)); break;
    case 'item': dst.item = src.item; break;
    case 'ability': dst.ability = src.ability; break;
    case 'nature': dst.nature = src.nature; break;
    case 'statPoints': dst.evs = { ...src.evs }; break;
    case 'move': { const i = dst.moves.findIndex((m) => dex.toID(m) === dex.toID(c.from)); if (i >= 0 && c.to) dst.moves[i] = c.to; break; }
  }
  return t;
}

/**
 * "Possible solutions": what each change from baseline to best is worth inside the best team (the best team's win
 * rate minus the same team with only that change undone), biggest first. Changes that only help together still
 * show their real share this way.
 */
export async function explain(baseline: Candidate, best: Candidate, meta: MetaTeam[], ev: EvaluatorLike, games: number, seedBase = 424242):
  Promise<{ change: Change; delta: number; text: string }[]> {
  const full = await ev.evaluate(best.team.sets, meta, games, seedBase);
  const out: { change: Change; delta: number; text: string }[] = [];
  for (const c of best.lineage) {
    const who = c.kind === 'species' ? `Slot ${c.slot + 1}` : baseline.team.sets[c.slot].species;
    const label = `${who}: ${WORD[c.kind]} ${c.from} → ${c.to}`;
    const t = revertChange(best.team.sets, baseline.team.sets, c);
    if (validateTeam(t).length) { out.push({ change: c, delta: Number.NEGATIVE_INFINITY, text: `${label}: only works together with the other changes` }); continue; }
    const r = await ev.evaluate(t, meta, games, seedBase);
    const delta = full.winRate - r.winRate;
    out.push({ change: c, delta, text: `${label}: ${pct(delta)} win rate` });
  }
  return out.sort((a, b) => b.delta - a.delta);
}

/** One line for the opponent the best team improved on most, and one for the biggest drop (if any). */
export function matchupLines(baseline: Candidate, best: Candidate, meta: MetaTeam[]): string[] {
  const rows = best.result.perOpponent.map((p, i) => {
    const b = baseline.result.perOpponent.find((q) => q.metaId === p.metaId)?.winRate ?? 0;
    return { label: meta.find((m) => m.id === p.metaId)?.label ?? p.metaId, before: b, after: p.winRate, d: p.winRate - b, i };
  });
  if (!rows.length) return [];
  const fmt = (x: number) => `${Math.round(x * 100)}%`;
  const up = [...rows].sort((a, b) => b.d - a.d)[0], down = [...rows].sort((a, b) => a.d - b.d)[0];
  const lines: string[] = [];
  if (up.d > 0) lines.push(`Biggest gain vs ${up.label}: ${fmt(up.before)} → ${fmt(up.after)}`);
  if (down.d < 0) lines.push(`Biggest drop vs ${down.label}: ${fmt(down.before)} → ${fmt(down.after)}`);
  return lines;
}
