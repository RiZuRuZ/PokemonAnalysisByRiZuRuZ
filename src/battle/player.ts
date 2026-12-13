import { PokemonSet } from '../engine/showdown';
import { BattleView } from './view';

export type AnyObject = Record<string, any>;
export interface Bot {
  teamPreview(req: AnyObject, own: PokemonSet[], foe: PokemonSet[]): string;
  /** `battle` is the live Showdown battle, for bots that look ahead by simulating a copy; never change it. */
  choose(req: AnyObject, view: BattleView, battle?: any): string;
}

/** Small deterministic RNG (mulberry32) so bots are reproducible. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export const NEEDS_TARGET = new Set(['normal', 'any', 'adjacentFoe', 'adjacentAlly', 'adjacentAllyOrSelf']);

/** Picks switch-ins for a forceSwitch request. */
export function forcedSwitches(req: AnyObject, pick: (choices: number[]) => number): string {
  const side = req.side.pokemon as AnyObject[];
  const used = new Set<number>();
  const out: string[] = [];
  (req.forceSwitch as boolean[]).forEach((must) => {
    if (!must) { out.push('pass'); return; }
    const options = side.map((p, i) => i).filter((i) => !side[i].active && !side[i].condition.endsWith(' fnt') && !used.has(i));
    if (!options.length) { out.push('pass'); return; }
    const i = pick(options); used.add(i); out.push(`switch ${i + 1}`);
  });
  return out.join(', ');
}

export class RandomBot implements Bot {
  private r: () => number;
  constructor(seed: number) { this.r = rng(seed); }
  private pick<T>(xs: T[]): T { return xs[Math.floor(this.r() * xs.length)]; }
  teamPreview(): string {
    const order = [1, 2, 3, 4, 5, 6];
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(this.r() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    return 'team ' + order.slice(0, 4).join('');
  }
  choose(req: AnyObject): string {
    if (req.forceSwitch) return forcedSwitches(req, (o) => this.pick(o));
    const actives = req.side.pokemon.filter((p: AnyObject) => p.active);
    return (req.active as AnyObject[]).map((a, slot) => {
      const mon = actives[slot];
      if (!mon || mon.condition.endsWith(' fnt') || a.commanding) return 'pass';
      const moves = a.moves.map((m: AnyObject, i: number) => ({ ...m, i: i + 1 })).filter((m: AnyObject) => !m.disabled);
      if (!moves.length) return 'move 1';
      const m = this.pick(moves) as AnyObject;
      let c = `move ${m.i}`;
      if (NEEDS_TARGET.has(m.target)) c += m.target.startsWith('adjacentAlly') ? ` -${2 - slot}` : ` ${this.pick([1, 2])}`;
      return c;
    }).join(', ');
  }
}
