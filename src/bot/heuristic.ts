import { dex, PokemonSet } from '../engine/showdown';
import { Bot, AnyObject, NEEDS_TARGET, forcedSwitches } from '../battle/player';
import { BattleView, MonView, StatKey } from '../battle/view';
import { estimateDamage, isSpread } from './damage';

const PROTECT = new Set(['protect', 'detect', 'spikyshield', 'kingsshield', 'banefulbunker', 'silktrap', 'burningbulwark', 'obstruct']);
const STATS: StatKey[] = ['atk', 'def', 'spa', 'spd', 'spe'];

/** Champions stat formula at level 50: HP = base + SP + 75; others = (base + SP + 20) x nature. */
export function monFromSet(set: PokemonSet): MonView {
  const sp = dex.species.get(set.species);
  const nature = dex.natures.get(set.nature);
  const stats = {} as Record<StatKey, number>;
  for (const k of STATS) {
    let v = sp.baseStats[k] + (set.evs?.[k] ?? 0) + 20;
    if (nature.plus === k) v = Math.floor(v * 1.1);
    if (nature.minus === k) v = Math.floor(v * 0.9);
    stats[k] = v;
  }
  const maxhp = sp.baseStats.hp + (set.evs?.hp ?? 0) + 75;
  return { species: sp.name, speciesId: sp.id, types: sp.types, hp: maxhp, maxhp, hpPct: 1, status: '', boosts: {},
    stats, item: set.item, ability: set.ability, moves: set.moves.map((m) => dex.toID(m)), fainted: false, position: -1,
    isMega: false, protectedLastTurn: false, set, activeTurns: 0 };
}

function speed(m: MonView, tailwind: boolean): number {
  let s = Math.floor(m.stats.spe * (m.boosts.spe ? (m.boosts.spe > 0 ? (2 + m.boosts.spe) / 2 : 2 / (2 - m.boosts.spe)) : 1));
  if (m.status === 'par') s = Math.floor(s / 2);
  if (dex.toID(m.item) === 'choicescarf') s = Math.floor(s * 1.5);
  if (tailwind) s *= 2;
  return s;
}

const avg = (r: { min: number; max: number }) => (r.min + r.max) / 2;

const WEATHER_OR_TERRAIN_ABILITIES = new Set(['drought', 'drizzle', 'sandstream', 'snowwarning', 'electricsurge', 'psychicsurge', 'grassysurge', 'mistysurge']);

/** How much a Pokémon gains from Mega Evolving with this item: stat total gained, plus extra for a weather/terrain ability. 0 = cannot. */
export function megaValue(species: string, item: string): number {
  const it = dex.items.get(item);
  if (!it.exists || !it.megaStone) return 0;
  const base = dex.species.get(species);
  const megaName = typeof it.megaStone === 'string' ? it.megaStone : (it.megaStone as Record<string, string>)[base.name];
  const mega = megaName ? dex.species.get(megaName) : null;
  if (!mega?.exists) return 0;
  const bst = (s: typeof base) => (Object.values(s.baseStats) as number[]).reduce((a, b) => a + b, 0);
  return bst(mega) - bst(base) + (WEATHER_OR_TERRAIN_ABILITIES.has(dex.toID(mega.abilities[0])) ? 60 : 0) + 1;
}

/** Moves that are certain to fail right now. */
function willFail(id: string, me: MonView, view: BattleView): boolean {
  if (id === 'steelroller' && !view.terrain) return true;
  if ((id === 'fakeout' || id === 'firstimpression' || id === 'matblock') && me.activeTurns > 0) return true;
  if (id === 'auroraveil' && view.weather !== 'snowscape' && view.weather !== 'hail' && view.weather !== 'snow') return true;
  if ((id === 'sleeptalk' || id === 'snore') && me.status !== 'slp') return true;
  return false;
}

/** A fast rule-based doubles player. See the plan's Task 4 for the rules it follows. */
export class HeuristicBot implements Bot {
  teamPreview(_req: AnyObject, own: PokemonSet[], foe: PokemonSet[]): string {
    const mine = own.map(monFromSet), theirs = foe.map(monFromSet);
    const field = { weather: '', terrain: '' };
    const score = mine.map((m) => theirs.reduce((sum, f) =>
      sum + Math.min(1, Math.max(0, ...m.moves.map((mv) => avg(estimateDamage(m, f, mv, field, false))))), 0));
    const pick = score.map((s, i) => [s, i]).sort((x, y) => y[0] - x[0]).slice(0, 4).map((x) => x[1]);
    const trickRoom = own.some((s) => s.moves.some((mv) => dex.toID(mv) === 'trickroom'));
    const bySpeed = [...pick].sort((x, y) => trickRoom ? mine[x].stats.spe - mine[y].stats.spe : mine[y].stats.spe - mine[x].stats.spe);
    const leads = bySpeed.slice(0, 2);
    const order = [...leads, ...pick.filter((i) => !leads.includes(i))];
    return 'team ' + order.map((i) => i + 1).join('');
  }

  choose(req: AnyObject, view: BattleView): string {
    if (req.forceSwitch) return forcedSwitches(req, (opts) => this.bestSwitch(opts, req, view));
    let megaUsed = false;
    const switchedTo = new Set<number>();
    const parts = (req.active as AnyObject[]).map((a, slot) => {
      const me = view.me.active[slot];
      if (!me || a.commanding) return 'pass';
      const c = this.chooseSlot(a, slot, me, view, req, switchedTo);
      if (c.startsWith('move') && a.canMegaEvo && !megaUsed && this.megaAllowed(req, slot)) { megaUsed = true; return c + ' mega'; }
      return c;
    });
    return parts.join(', ');
  }

  /** Only one Mega per battle: save it for the brought Pokémon whose Mega gains most, unless that one has fainted. */
  private megaAllowed(req: AnyObject, slot: number): boolean {
    const side = req.side.pokemon as AnyObject[];
    const value = (p: AnyObject) => megaValue(p.details.split(',')[0], p.item);
    const candidates = side.filter((p) => value(p) > 0 && !p.condition.endsWith(' fnt'));
    if (!candidates.length) return true;
    const best = candidates.reduce((x, y) => (value(y) > value(x) ? y : x));
    return best.ident === side.filter((p) => p.active)[slot]?.ident;
  }

  private threatenedBy(me: MonView, view: BattleView): boolean {
    const mySpeed = speed(me, view.me.tailwind);
    return view.foe.active.some((f) => {
      if (!f) return false;
      const faster = view.trickRoom ? speed(f, view.foe.tailwind) < mySpeed : speed(f, view.foe.tailwind) > mySpeed;
      if (!faster) return false;
      const worst = Math.max(0, ...f.moves.map((mv) => estimateDamage(f, me, mv, view, isSpread(mv), view.me).max));
      return worst >= me.hpPct;
    });
  }

  private chooseSlot(a: AnyObject, slot: number, me: MonView, view: BattleView, req: AnyObject, switchedTo: Set<number>): string {
    const ally = view.me.active[1 - slot];
    const foes = view.foe.active;
    let best = { score: -Infinity, choice: 'move 1' };
    const consider = (score: number, choice: string) => { if (score > best.score) best = { score, choice }; };
    const threatened = this.threatenedBy(me, view);
    const myTeamSlow = view.me.all.filter((m) => !m.fainted).reduce((s, m) => s + m.stats.spe, 0) <
      view.foe.all.filter((m) => !m.fainted).reduce((s, m) => s + m.stats.spe, 0);

    (a.moves as AnyObject[]).forEach((m, i) => {
      if (m.disabled) return;
      const id: string = m.id, n = i + 1;
      const move = dex.moves.get(id);
      if (willFail(id, me, view)) return;
      if (PROTECT.has(id)) { consider(threatened && !me.protectedLastTurn ? 1000 : -1, `move ${n}`); return; }
      if (move.category === 'Status') {
        let s = 0.05;
        if (id === 'tailwind' && !view.me.tailwind && !view.trickRoom) s = view.turn <= 2 ? 0.9 : 0.4;
        if (id === 'trickroom' && !view.trickRoom && myTeamSlow) s = 0.95;
        if (id === 'reflect' && !view.me.reflect) s = 0.35;
        if (id === 'lightscreen' && !view.me.lightScreen) s = 0.35;
        if (id === 'auroraveil' && !view.me.auroraVeil && (view.weather === 'snowscape' || view.weather === 'hail')) s = 0.5;
        if (id === 'calmmind' || id === 'swordsdance' || id === 'nastyplot' || id === 'dragondance') s = (me.boosts.spa ?? 0) + (me.boosts.atk ?? 0) < 2 && !threatened ? 0.3 : 0;
        if (NEEDS_TARGET.has(move.target)) {
          const t = foes.findIndex((f) => f);
          consider(s, `move ${n} ${t >= 0 ? t + 1 : 1}`);
        } else consider(s, `move ${n}`);
        return;
      }
      const accuracy = move.accuracy === true ? 1 : (move.accuracy as number) / 100;
      const scoreOn = (f: MonView | null, spread: boolean) => {
        if (!f) return 0;
        const r = estimateDamage(me, f, id, view, spread, view.foe);
        const exp = Math.min(avg(r), f.hpPct);
        const ko = r.min >= f.hpPct ? 2 : r.max >= f.hpPct ? 1.4 : 1;
        return exp * ko * accuracy;
      };
      if (isSpread(id)) {
        const live = foes.filter(Boolean).length;
        let s = foes.reduce((sum, f) => sum + scoreOn(f, live > 1), 0);
        if (move.target === 'allAdjacent' && ally) {
          const hurt = estimateDamage(me, ally, id, view, true, view.me);
          s -= Math.min(avg(hurt), ally.hpPct) * 1.5;
        }
        consider(s, `move ${n}`);
      } else if (NEEDS_TARGET.has(move.target) && !move.target.startsWith('adjacentAlly')) {
        foes.forEach((f, t) => { if (f) consider(scoreOn(f, false), `move ${n} ${t + 1}`); });
      } else if (!move.target.startsWith('adjacentAlly')) {
        consider(foes.reduce((m2, f) => Math.max(m2, scoreOn(f, false)), 0), `move ${n}`);
      }
    });

    if (best.score < 0.1 && !a.trapped && !a.maybeTrapped) {
      const side = req.side.pokemon as AnyObject[];
      const options = side.map((_p, i) => i).filter((i) => !side[i].active && !side[i].condition.endsWith(' fnt') && !switchedTo.has(i));
      const target = options.length ? this.bestSwitch(options, req, view) : -1;
      if (target >= 0) {
        const benchMon = view.me.all[target];
        const benchBest = benchMon ? this.bestDamage(benchMon, view) : 0;
        if (benchBest > Math.max(0.25, best.score * 2)) { switchedTo.add(target); return `switch ${target + 1}`; }
      }
    }
    return best.choice;
  }

  private bestDamage(m: MonView, view: BattleView): number {
    return Math.max(0, ...view.foe.active.filter(Boolean).flatMap((f) => m.moves.map((mv) => avg(estimateDamage(m, f!, mv, view, false)))));
  }

  /** Index (in req.side.pokemon order) of the bench Pokémon that hits the current foes hardest. */
  private bestSwitch(options: number[], req: AnyObject, view: BattleView): number {
    let best = options[0], bestScore = -1;
    for (const i of options) {
      const ident = (req.side.pokemon[i].ident as string).split(': ')[1];
      const mon = view.me.all.find((m) => m.set?.name === ident || m.species === ident) ?? view.me.all[i];
      const s = mon ? this.bestDamage(mon, view) : 0;
      if (s > bestScore) { bestScore = s; best = i; }
    }
    return best;
  }
}
