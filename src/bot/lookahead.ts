import { AnyObject, forcedSwitches, rng } from '../battle/player';
import { BattleView, makeView } from '../battle/view';
import { HeuristicBot, SlotPlan } from './heuristic';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { Battle } = require('pokemon-showdown/dist/sim');

export interface LookaheadOptions {
  /** own options kept per slot */ ownPerSlot: number;
  /** foe options kept per slot */ foePerSlot: number;
  /** turns simulated: 1, or 2 (our best follow-up and the foe's after the first turn) */ depth: 1 | 2;
}
export const LOOKAHEAD_1: LookaheadOptions = { ownPerSlot: 3, foePerSlot: 2, depth: 1 };
export const LOOKAHEAD_2: LookaheadOptions = { ownPerSlot: 3, foePerSlot: 2, depth: 2 };

/**
 * Plays like HeuristicBot, then re-ranks its best few joint choices by simulating the turn in a copy of the battle
 * against the foe's likely replies (with fresh random numbers, so it cannot see the real rolls), and keeps the one
 * that leaves us best off on average.
 */
export class LookaheadBot extends HeuristicBot {
  private r: () => number;
  constructor(private opts: LookaheadOptions = LOOKAHEAD_1, seed = 1) { super(); this.r = rng(seed); }

  choose(req: AnyObject, view: BattleView, battle?: any): string {
    if (!battle || req.forceSwitch || req.wait) return super.choose(req, view);
    const me = view.me.id === 'p1' ? 0 : 1, foe = 1 - me;
    const own = this.plan(req, view);
    const ownChoices = this.joint(req, own.perSlot, this.opts.ownPerSlot, own.choice);
    if (ownChoices.length < 2) return own.choice;
    const snapshot = JSON.stringify(battle.toJSON());
    const foeReq = battle.sides[foe].activeRequest;
    let foeChoices: { choice: string; w: number }[] = [{ choice: 'default', w: 1 }];
    if (foeReq && !foeReq.wait && !foeReq.forceSwitch && foeReq.active) {
      const fp = this.plan(foeReq, makeView(battle, foe));
      const list = this.joint(foeReq, fp.perSlot, this.opts.foePerSlot, fp.choice);
      foeChoices = list.map((c, i) => ({ choice: c, w: i === 0 ? 0.4 : 0.6 / Math.max(1, list.length - 1) }));
      if (list.length === 1) foeChoices[0].w = 1;
    }
    let best = own.choice, bestScore = -Infinity;
    for (const choice of ownChoices) {
      let mean = 0, worst = Infinity, ok = true;
      for (const f of foeChoices) {
        const v = this.simulate(snapshot, me, choice, f.choice);
        if (v === null) { ok = false; break; }
        mean += f.w * v; worst = Math.min(worst, v);
      }
      if (!ok) continue;
      const score = 0.75 * mean + 0.25 * worst + (choice === own.choice ? 0.02 : 0);
      if (score > bestScore) { bestScore = score; best = choice; }
    }
    return best;
  }

  /** Joint choices from each slot's top options; the heuristic's own pick first. Two switches to one Pokémon are dropped. */
  private joint(req: AnyObject, perSlot: SlotPlan[][], k: number, first: string): string[] {
    const tops = perSlot.map((list) => {
      const seen = new Set<string>(); const out: string[] = [];
      for (const p of list) if (!seen.has(p.choice) && out.length < k) { seen.add(p.choice); out.push(p.choice); }
      return out.length ? out : ['pass'];
    });
    const out = [first];
    const combos: string[][] = tops.length === 2 ? tops[0].flatMap((a) => tops[1].map((b) => [a, b])) : tops[0].map((a) => [a]);
    for (const c of combos) {
      if (c.length === 2 && c[0].startsWith('switch') && c[0] === c[1]) continue;
      const s = this.withMega(req, c);
      if (!out.includes(s)) out.push(s);
    }
    return out;
  }

  /** Plays one turn (two with depth 2) in a copy; returns how well off side `me` is, or null if Showdown rejects our choice. */
  private simulate(snapshot: string, me: number, ownChoice: string, foeChoice: string): number | null {
    const b = Battle.fromJSON(snapshot);
    try {
      b.sentLogPos = b.log.length;
      b.resetRNG(`${1 + Math.floor(this.r() * 65535)},${Math.floor(this.r() * 65536)},${Math.floor(this.r() * 65536)},${Math.floor(this.r() * 65536)}`);
      for (const s of b.sides) s.clearChoice?.();
      const foe = 1 - me;
      if (!b.choose(b.sides[me].id, ownChoice)) return null;
      if (b.sides[foe].requestState && !b.sides[foe].isChoiceDone()) {
        if (!b.choose(b.sides[foe].id, foeChoice)) { b.sides[foe].clearChoice?.(); b.choose(b.sides[foe].id, 'default'); }
      }
      const v1 = evaluate(b, me);
      if (this.opts.depth === 1 || b.ended) return v1;
      // a second turn shows set-ups and switches paying off, but it is one sample of plain play: blend it with the first
      this.followUp(b);
      return 0.5 * v1 + 0.5 * evaluate(b, me);
    } finally { b.destroy?.(); }
  }

  /** Second simulated turn: forced switches first, then both sides play their plain heuristic choice. */
  private followUp(b: any) {
    for (let guard = 0; guard < 6 && !b.ended; guard++) {
      let moved = false, acted = false;
      for (let i = 0; i < 2 && !b.ended; i++) {
        const side = b.sides[i];
        if (!side.requestState || side.isChoiceDone()) continue;
        const req = side.activeRequest;
        if (!req || req.wait) continue;
        const c = req.forceSwitch ? forcedSwitches(req, (o) => o[0]) : HeuristicBot.prototype.choose.call(this, req, makeView(b, i));
        if (side.requestState === 'move') moved = true;
        if (!b.choose(side.id, c)) { side.clearChoice?.(); b.choose(side.id, 'default'); }
        acted = true;
      }
      if (moved || !acted) break;
    }
  }
}

/** Material and position from side `me`'s view: Pokémon left and their HP, plus speed control and boosts. */
export function evaluate(b: any, me: number): number {
  if (b.ended) return b.winner === b.sides[me].name ? 100 : b.winner ? -100 : 0;
  const side = (i: number) => {
    const s = b.sides[i];
    let v = 0;
    for (const p of s.pokemon) {
      if (p.fainted || p.hp <= 0) continue;
      // only the four brought Pokémon are in the battle's team
      v += 1 + p.hp / p.maxhp;
      if (p.status === 'slp' || p.status === 'frz') v -= 0.3;
      else if (p.status === 'brn' || p.status === 'par') v -= 0.15;
      if (p.isActive) for (const k of ['atk', 'spa', 'spe']) v += 0.08 * Math.max(-3, Math.min(3, p.boosts[k] ?? 0));
    }
    if (s.sideConditions.tailwind) v += 0.25 * (s.sideConditions.tailwind.duration ?? 2) / 2;
    if (s.sideConditions.reflect || s.sideConditions.lightscreen || s.sideConditions.auroraveil) v += 0.2;
    return v;
  };
  return side(me) - side(1 - me);
}
