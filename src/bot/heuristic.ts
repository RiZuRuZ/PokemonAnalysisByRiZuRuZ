import { dex, PokemonSet } from '../engine/showdown';
import { Bot, AnyObject, NEEDS_TARGET, forcedSwitches } from '../battle/player';
import { BattleView, MonView, StatKey } from '../battle/view';
import { estimateDamage, isSpreadIn, grounded } from './damage';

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
    isMega: false, protectedLastTurn: false, set, movesSinceSwitch: 0 };
}

const WEATHER_SPEED: Record<string, string[]> = { chlorophyll: ['sunnyday', 'desolateland'], swiftswim: ['raindance', 'primordialsea'],
  sandrush: ['sandstorm'], slushrush: ['snowscape', 'snow', 'hail'] };

export function speed(m: MonView, tailwind: boolean, view?: Pick<BattleView, 'weather' | 'terrain'>): number {
  let s = Math.floor(m.stats.spe * (m.boosts.spe ? (m.boosts.spe > 0 ? (2 + m.boosts.spe) / 2 : 2 / (2 - m.boosts.spe)) : 1));
  if (m.status === 'par') s = Math.floor(s / 2);
  if (dex.toID(m.item) === 'choicescarf') s = Math.floor(s * 1.5);
  const ab = dex.toID(m.ability);
  if (view && WEATHER_SPEED[ab]?.includes(view.weather)) s *= 2;
  if (view && ab === 'surgesurfer' && view.terrain === 'electricterrain') s *= 2;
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
  if ((id === 'fakeout' || id === 'firstimpression' || id === 'matblock') && me.movesSinceSwitch > 0) return true;
  if (id === 'auroraveil' && view.weather !== 'snowscape' && view.weather !== 'hail' && view.weather !== 'snow') return true;
  if ((id === 'sleeptalk' || id === 'snore') && me.status !== 'slp') return true;
  return false;
}

/** What one of our Pokémon plans to do this turn; the partner reads it to combine (Fake Out + setup, Follow Me, focus fire, Helping Hand). */
export interface SlotPlan { choice: string; score: number; kind: 'attack' | 'protect' | 'setup' | 'redirect' | 'fakeout' | 'helpinghand' | 'support' | 'switch';
  target?: number; dmg?: number; spreadDmg?: number[] }

/** What a foe is expected to do: which of our slots it hits and how hard (fraction of that Pokémon's max HP). */
interface FoeIntent { foe: number; move: string; hits: number[]; dmg: number[]; spread: boolean; fakeOut: boolean; fast: boolean[] }

const SETUP = new Set(['swordsdance', 'nastyplot', 'calmmind', 'dragondance', 'quiverdance', 'bulkup', 'shellsmash', 'irondefense',
  'coil', 'victorydance', 'tidyup', 'bellydrum', 'workup', 'growth', 'shiftgear', 'agility', 'rockpolish']);
const REDIRECT = new Set(['followme', 'ragepowder']);
const SLEEP = new Set(['spore', 'sleeppowder', 'hypnosis', 'yawn', 'lovelykiss', 'darkvoid']);
const FAKE_OUT_IMMUNE = new Set(['innerfocus', 'shielddust', 'armortail', 'queenlymajesty', 'dazzling', 'psychicsurge']);

/** Weather/terrain a team can set, from abilities (incl. after Mega Evolving) and moves. */
function settersOf(set: PokemonSet): string[] {
  const abilities = [dex.toID(set.ability)];
  const it = dex.items.get(set.item);
  if (it.exists && it.megaStone) {
    const base = dex.species.get(set.species);
    const megaName = typeof it.megaStone === 'string' ? it.megaStone : (it.megaStone as Record<string, string>)[base.name];
    const mega = megaName ? dex.species.get(megaName) : null;
    if (mega?.exists) abilities.push(dex.toID(mega.abilities[0]));
  }
  const out: string[] = [];
  const map: Record<string, string> = { drought: 'sun', drizzle: 'rain', sandstream: 'sand', snowwarning: 'snow', psychicsurge: 'psychic',
    electricsurge: 'electric', grassysurge: 'grassy', mistysurge: 'misty', orichalcumpulse: 'sun', hadronengine: 'electric' };
  for (const a of abilities) if (map[a]) out.push(map[a]);
  const moves = set.moves.map((m) => dex.toID(m));
  if (moves.includes('sunnyday')) out.push('sun');
  if (moves.includes('raindance')) out.push('rain');
  if (moves.includes('trickroom')) out.push('trickroom');
  return out;
}

/** Which setter this Pokémon benefits from, if any. */
function abuses(set: PokemonSet): string[] {
  const ab = dex.toID(set.ability), moves = set.moves.map((m) => dex.toID(m));
  const types = moves.map((m) => dex.moves.get(m)).filter((m) => m.category !== 'Status').map((m) => m.type);
  const out: string[] = [];
  if (['chlorophyll', 'solarpower', 'protosynthesis', 'leafguard', 'flowergift'].includes(ab) || moves.includes('solarbeam') ||
    moves.includes('solarblade') || moves.includes('hydrosteam') || types.filter((t) => t === 'Fire').length >= 1 && dex.species.get(set.species).types.includes('Fire')) out.push('sun');
  if (['swiftswim', 'raindish', 'hydration'].includes(ab) || moves.includes('thunder') || moves.includes('hurricane') ||
    types.includes('Water') && dex.species.get(set.species).types.includes('Water')) out.push('rain');
  if (['sandrush', 'sandforce'].includes(ab) || dex.species.get(set.species).types.includes('Rock')) out.push('sand');
  if (['slushrush', 'icebody', 'snowcloak'].includes(ab) || moves.includes('blizzard') || moves.includes('auroraveil')) out.push('snow');
  if (moves.includes('expandingforce')) out.push('psychic');
  if (moves.includes('risingvoltage') || ab === 'surgesurfer' || ab === 'quarkdrive') out.push('electric');
  if (moves.includes('grassyglide')) out.push('grassy');
  return out;
}

/** A rule-based doubles player that reads what the foes are likely to do and combines its two Pokémon. */
export class HeuristicBot implements Bot {
  /** predictPreview: guess which four the foe brings (by running this same logic for them) and pick against those. */
  constructor(private predictPreview = true) {}

  teamPreview(_req: AnyObject, own: PokemonSet[], foe: PokemonSet[]): string {
    const mine = own.map(monFromSet), theirs = foe.map(monFromSet);
    const field = { weather: '', terrain: '' };
    // the foe's likely four count fully, its likely leads count extra, the two it probably leaves home count a little
    let weight = theirs.map(() => 1);
    if (this.predictPreview) {
      const order = new HeuristicBot(false).teamPreview(_req, foe, own).slice(5).split('').map((c) => Number(c) - 1);
      weight = theirs.map((_f, i) => (order.indexOf(i) < 0 ? 0.3 : order.indexOf(i) < 2 ? 1.4 : 1));
    }
    const cover = mine.map((m) => theirs.reduce((sum, f, j) =>
      sum + weight[j] * Math.min(1, Math.max(0, ...m.moves.map((mv) => avg(estimateDamage(m, f, mv, field, false))))), 0));
    const setters = own.map(settersOf), abusers = own.map(abuses);
    const slow = mine.map((m) => m.stats.spe < 90);
    const trSetters = own.filter((_s, i) => setters[i].includes('trickroom')).length;
    const slowCount = slow.filter(Boolean).length;
    const moves = (i: number) => own[i].moves.map((m) => dex.toID(m));
    const synergy = own.map((_s, i) => {
      let b = 0;
      for (const w of abusers[i]) if (own.some((_t, j) => j !== i && setters[j].includes(w))) b += 0.8;
      for (const w of setters[i]) if (w !== 'trickroom' && own.some((_t, j) => j !== i && abusers[j].includes(w))) b += 0.8;
      if (setters[i].includes('trickroom') && slowCount >= 3) b += 1;
      if (trSetters && slowCount >= 3 && slow[i]) b += 0.4;
      if (moves(i).some((m) => m === 'fakeout' || REDIRECT.has(m) || m === 'tailwind')) b += 0.5;
      if (dex.toID(own[i].ability) === 'intimidate') b += 0.4;
      return b;
    });
    const score = cover.map((c, i) => c + synergy[i]);
    let pick = score.map((s, i) => [s, i]).sort((x, y) => y[0] - x[0]).slice(0, 4).map((x) => x[1]);
    // an abuser without its setter is wasted: bring the setter instead of the weakest unrelated pick
    for (const i of [...pick]) for (const w of abusers[i]) {
      if (pick.some((j) => setters[j].includes(w))) continue;
      const setter = own.findIndex((_t, j) => setters[j].includes(w) && !pick.includes(j));
      if (setter < 0) continue;
      const drop = [...pick].filter((j) => j !== i && !abusers[j].includes(w)).sort((x, y) => score[x] - score[y])[0];
      if (drop !== undefined && score[setter] > score[drop] - 1.5) pick = pick.map((j) => (j === drop ? setter : j));
    }
    // every foe we expect to face needs an answer in our four: swap in one if nobody hits it hard
    const hit = (i: number, j: number) => Math.max(0, ...mine[i].moves.map((mv) => Math.min(1, avg(estimateDamage(mine[i], theirs[j], mv, field, false)))));
    for (const j of theirs.map((_f, j) => j).filter((j) => weight[j] >= 1).sort((x, y) => weight[y] - weight[x])) {
      if (pick.some((i) => hit(i, j) >= 0.45)) continue;
      const answer = own.map((_s, i) => i).filter((i) => !pick.includes(i) && hit(i, j) >= 0.45).sort((x, y) => score[y] - score[x])[0];
      if (answer === undefined) continue;
      const needed = (i: number) => abusers[i].some((w) => pick.some((k) => k !== i && setters[k].includes(w))) ||
        setters[i].some((w) => pick.some((k) => k !== i && abusers[k].includes(w)));
      const drop = pick.filter((i) => !needed(i)).sort((x, y) => score[x] - score[y])[0];
      if (drop !== undefined && score[answer] > score[drop] - 1) pick = pick.map((i) => (i === drop ? answer : i));
    }
    const lead = (i: number) => {
      const mv = moves(i);
      let v = mine[i].stats.spe / 400;
      if (mv.includes('fakeout')) v += 1;
      if (mv.includes('tailwind')) v += 0.9;
      if (mv.includes('trickroom') && slowCount >= 3) v += 1.2;
      if (mv.some((m) => REDIRECT.has(m))) v += 0.7;
      if (setters[i].some((w) => w !== 'trickroom' && pick.some((j) => j !== i && abusers[j].includes(w)))) v += 1.1;
      if (dex.toID(own[i].ability) === 'intimidate') v += 0.4;
      return v + cover[i] / 4;
    };
    const leads = [...pick].sort((x, y) => lead(y) - lead(x)).slice(0, 2);
    const order = [...leads, ...pick.filter((i) => !leads.includes(i))];
    return 'team ' + order.map((i) => i + 1).join('');
  }

  choose(req: AnyObject, view: BattleView): string {
    if (req.forceSwitch) return forcedSwitches(req, (opts) => this.bestSwitch(opts, req, view));
    return this.plan(req, view).choice;
  }

  /** The chosen joint choice, plus every option each slot weighed (best first) for a lookahead to re-rank. */
  plan(req: AnyObject, view: BattleView): { choice: string; perSlot: SlotPlan[][] } {
    const active = req.active as AnyObject[];
    const sideActive = (req.side.pokemon as AnyObject[]).filter((p) => p.active);
    // Tatsugiri inside Dondozo (Commander) cannot act: Showdown flags it on the side list, not on req.active
    const live = (slot: number) => !!view.me.active[slot] && !active[slot]?.commanding && !sideActive[slot]?.commanding;
    // pass 1: each slot alone; pass 2: each slot knowing what the partner plans
    this.collect = null;
    const solo = active.map((a, slot) => (live(slot) ? this.chooseSlot(a, slot, view, req, new Set(), null) : null));
    const switchedTo = new Set<number>();
    const plans: (SlotPlan | null)[] = [];
    const perSlot: SlotPlan[][] = active.map(() => []);
    active.forEach((a, slot) => {
      if (!live(slot)) { plans.push(null); perSlot[slot].push({ choice: 'pass', score: 0, kind: 'support' }); return; }
      const partner = slot === 0 ? solo[1] : plans[0];
      this.collect = perSlot[slot];
      const p = this.chooseSlot(a, slot, view, req, switchedTo, partner);
      this.collect = null;
      if (!perSlot[slot].some((x) => x.choice === p.choice)) perSlot[slot].push(p);
      plans.push(p);
    });
    for (const list of perSlot) list.sort((x, y) => y.score - x.score);
    return { choice: this.withMega(req, plans.map((p) => p?.choice ?? 'pass')), perSlot };
  }

  /** Adds ' mega' to the first slot that may Mega Evolve (one per battle, saved for the best Mega). */
  withMega(req: AnyObject, choices: string[]): string {
    const active = req.active as AnyObject[];
    let megaUsed = false;
    return choices.map((c, slot) => {
      if (c.startsWith('move') && active[slot]?.canMegaEvo && !megaUsed && this.megaAllowed(req, slot)) { megaUsed = true; return c + ' mega'; }
      return c;
    }).join(', ');
  }

  private collect: SlotPlan[] | null = null;

  /** Only one Mega per battle: save it for the brought Pokémon whose Mega gains most, unless that one has fainted. */
  private megaAllowed(req: AnyObject, slot: number): boolean {
    const side = req.side.pokemon as AnyObject[];
    const value = (p: AnyObject) => megaValue(p.details.split(',')[0], p.item);
    const candidates = side.filter((p) => value(p) > 0 && !p.condition.endsWith(' fnt'));
    if (!candidates.length) return true;
    const best = candidates.reduce((x, y) => (value(y) > value(x) ? y : x));
    return best.ident === side.filter((p) => p.active)[slot]?.ident;
  }

  /** For each foe: the move it most likely uses and whom it hits (it picks the biggest damage, KOs first). */
  private foeIntents(view: BattleView): FoeIntent[] {
    const out: FoeIntent[] = [];
    const mine = view.me.active;
    view.foe.active.forEach((f, fi) => {
      if (!f) return;
      let best = { v: -1, move: '', hits: [] as number[], dmg: [0, 0], spread: false, fakeOut: false };
      for (const mv of f.moves) {
        const move = dex.moves.get(mv);
        if (move.category === 'Status' || willFail(mv, f, { ...view, me: view.foe, foe: view.me })) continue;
        const spread = isSpreadIn(mv, view, f);
        const targets = mine.map((m) => !!m);
        const liveCount = targets.filter(Boolean).length;
        const dmg = mine.map((m) => (m ? Math.min(avg(estimateDamage(f, m, mv, view, spread && liveCount > 1, view.me)), m.hpPct) : 0));
        // a knock-out is worth a lot however little HP is left
        const val = (i: number) => (mine[i] ? dmg[i] + (dmg[i] >= mine[i]!.hpPct ? 0.5 : 0) : 0);
        if (spread) {
          const v = val(0) + val(1);
          if (v > best.v) best = { v, move: mv, hits: [0, 1].filter((i) => mine[i]), dmg, spread: true, fakeOut: false };
        } else {
          for (const i of [0, 1]) if (mine[i] && val(i) > best.v) {
            const d = [0, 0]; d[i] = dmg[i];
            best = { v: val(i), move: mv, hits: [i], dmg: d, spread: false, fakeOut: mv === 'fakeout' };
          }
        }
      }
      if (best.v < 0) return;
      const fs = speed(f, view.foe.tailwind, view);
      const fast = mine.map((m) => (m ? (view.trickRoom ? fs < speed(m, view.me.tailwind, view) : fs > speed(m, view.me.tailwind, view)) : false));
      out.push({ foe: fi, move: best.move, hits: best.hits, dmg: best.dmg, spread: best.spread, fakeOut: best.fakeOut, fast });
    });
    return out;
  }

  /** How dangerous a foe is: the most damage it can do to our side this turn (0..~2). */
  private threat(f: MonView, view: BattleView): number {
    return Math.max(0, ...f.moves.map((mv) => view.me.active.reduce((s, m) =>
      s + (m ? Math.min(avg(estimateDamage(f, m, mv, view, isSpreadIn(mv, view, f), view.me)), m.hpPct) : 0), 0)));
  }

  private chooseSlot(a: AnyObject, slot: number, view: BattleView, req: AnyObject, switchedTo: Set<number>, partner: SlotPlan | null): SlotPlan {
    const me = view.me.active[slot]!;
    const ally = view.me.active[1 - slot];
    const foes = view.foe.active;
    const allyTarget = `-${2 - slot}`;
    let best: SlotPlan = { choice: 'move 1', score: -Infinity, kind: 'attack' };
    const consider = (p: SlotPlan) => { this.collect?.push(p); if (p.score > best.score) best = p; };
    // locked into a move (charging, Outrage...): Showdown takes it without a target
    if ((a.moves as AnyObject[]).length === 1 && !a.moves[0].target) return { choice: 'move 1', score: 0.5, kind: 'attack' };

    // what the foes will probably do to us, after our partner's Fake Out / Follow Me
    const intents = this.foeIntents(view).filter((it) => !(partner?.kind === 'fakeout' && partner.target === it.foe && this.flinchable(foes[it.foe]!)));
    const incoming = (s: number) => intents.reduce((sum, it) => {
      if (!it.hits.includes(s)) return sum;
      if (partner?.kind === 'redirect' && !it.spread && s === slot) return sum; // partner draws single-target moves
      return sum + it.dmg[s];
    }, 0);
    const myIncoming = incoming(slot);
    const danger = myIncoming / Math.max(0.01, me.hpPct);
    // faster foes that will knock us out before we move: only priority moves (or Protect) still count
    const fastIncoming = intents.reduce((sum, it) => sum + (it.hits.includes(slot) && it.fast[slot] &&
      !(partner?.kind === 'redirect' && !it.spread) ? it.dmg[slot] : 0), 0);
    const diesFirst = fastIncoming >= me.hpPct;
    // damage per turn the foes can keep doing to this Pokémon on later turns (no Fake Out / Follow Me help then)
    const rawIncoming = this.foeIntents(view).reduce((sum, it) => sum + (it.hits.includes(slot) && !it.fakeOut ? it.dmg[slot] : 0), 0);
    // turns it stays in to use a boost: this turn's hits first, then the steady rate
    const turnsLeft = myIncoming >= me.hpPct ? 0 : 1 + Math.min(3, (me.hpPct - myIncoming) / Math.max(0.2, rawIncoming));
    const allyDanger = ally ? incoming(1 - slot) / Math.max(0.01, ally.hpPct) : 0;
    const threats = intents.filter((it) => it.hits.includes(slot) && it.dmg[slot] > 0.05);
    const myTeamSlow = view.me.all.filter((m) => !m.fainted).reduce((s, m) => s + m.stats.spe, 0) <
      view.foe.all.filter((m) => !m.fainted).reduce((s, m) => s + m.stats.spe, 0);
    const threatOf = foes.map((f) => (f ? this.threat(f, view) : 0));
    const mySpeed = speed(me, view.me.tailwind, view);
    const outspeeds = (f: MonView) => (view.trickRoom ? mySpeed < speed(f, view.foe.tailwind, view) : mySpeed > speed(f, view.foe.tailwind, view));

    (a.moves as AnyObject[]).forEach((m, i) => {
      if (m.disabled) return;
      const id: string = m.id, n = i + 1;
      const move = dex.moves.get(id);
      if (willFail(id, me, view)) return;

      if (PROTECT.has(id)) {
        if (me.protectedLastTurn) return;
        let s = danger >= 1 ? 0.9 : danger >= 0.6 ? 0.25 : 0.01;
        // pointless if we move first and knock out the only threat
        if (threats.length === 1 && outspeeds(foes[threats[0].foe]!) && this.bestKo(me, foes[threats[0].foe]!, view)) s *= 0.25;
        if (partner?.kind === 'protect' && danger < 1) s *= 0.5;
        consider({ choice: `move ${n}`, score: s, kind: 'protect' });
        return;
      }
      if (id === 'wideguard') {
        const spreadDmg = intents.filter((it) => it.spread).reduce((s, it) => s + it.dmg[0] + it.dmg[1], 0);
        consider({ choice: `move ${n}`, score: spreadDmg * 0.6, kind: 'support' });
        return;
      }
      if (id === 'fakeout') {
        foes.forEach((f, t) => {
          if (!f || !this.flinchable(f)) return;
          if (partner?.kind === 'fakeout' && partner.target === t) return;
          const dmg = Math.min(avg(estimateDamage(me, f, id, view, false, view.foe)), f.hpPct);
          let s = 0.45 + 0.5 * Math.min(1.5, threatOf[t]) + dmg;
          if (partner && (partner.kind === 'setup' || partner.kind === 'redirect')) s += 0.35;
          consider({ choice: `move ${n} ${t + 1}`, score: s, kind: 'fakeout', target: t, dmg });
        });
        return;
      }
      if (REDIRECT.has(id)) {
        if (!ally || danger >= 1) return;
        let s = 0.05;
        if (partner?.kind === 'setup') s = 0.95;
        else if (allyDanger >= 1) s = 0.7;
        if (id === 'ragepowder' && foes.some((f) => f && f.types.includes('Grass'))) s *= 0.5;
        consider({ choice: `move ${n}`, score: s, kind: 'redirect' });
        return;
      }
      if (id === 'helpinghand') {
        if (!ally) return;
        const allyAttack = partner?.kind === 'attack' ? partner.score : this.bestDamage(ally, view);
        consider({ choice: `move ${n} ${allyTarget}`, score: 0.5 * allyAttack, kind: 'helpinghand' });
        return;
      }
      if (move.category === 'Status') {
        this.statusMove(id, n, move, me, view, danger, myTeamSlow, threatOf, partner, consider, turnsLeft);
        return;
      }

      // attacks
      const accuracy = move.accuracy === true ? 1 : (move.accuracy as number) / 100
        * (rainy(view) && (id === 'thunder' || id === 'hurricane') ? 100 / (move.accuracy as number) : 1);
      const spread = isSpreadIn(id, view, me);
      const liveFoes = foes.filter(Boolean).length;
      const scoreOn = (f: MonView | null, t: number, spreadHit: boolean) => {
        if (!f) return { v: 0, dmg: 0 };
        const r = estimateDamage(me, f, id, view, spreadHit, view.foe);
        let left = f.hpPct;
        if (partner?.kind === 'attack' && partner.target === t && partner.dmg) {
          if (partner.dmg >= left) return { v: avg(r) * 0.15, dmg: avg(r) }; // partner already knocks it out: don't waste the hit
          left -= partner.dmg;
        }
        if (partner?.kind === 'attack' && partner.spreadDmg?.[t]) left = Math.max(0.01, left - partner.spreadDmg[t]);
        const koChance = r.min >= left ? 1 : r.max >= left ? (r.max - left) / Math.max(0.001, r.max - r.min) : 0;
        const exp = Math.min(avg(r), left);
        let v = accuracy * (exp + koChance * (0.15 + 0.3 * Math.min(1.5, threatOf[t])));
        if (diesFirst && move.priority <= 0) v *= 0.15;
        // priority finishes a faster foe before it acts
        if (move.priority > 0 && koChance > 0 && !outspeeds(f)) v += 0.35 * koChance * (1 + 0.3 * Math.min(1.5, threatOf[t]));
        // Sucker Punch / Thunderclap fail when the target protects or does not attack
        if (id === 'suckerpunch' || id === 'thunderclap') v *= f.moves.some((m) => PROTECT.has(m)) && !f.protectedLastTurn ? 0.5 : 0.75;
        if (move.priority > 0 && ['queenlymajesty', 'dazzling', 'armortail'].includes(dex.toID(f.ability))) v = 0;
        return { v, dmg: Math.min(avg(r), f.hpPct) * accuracy };
      };
      let speedControl = 0;
      if (move.secondary?.boosts?.spe || ['icywind', 'electroweb', 'bulldoze', 'rocktomb', 'lowsweep'].includes(id)) {
        speedControl = foes.filter((f) => f && !outspeeds(f)).length * (view.trickRoom ? -0.1 : 0.12);
      }
      if (spread) {
        const parts = foes.map((f, t) => scoreOn(f, t, liveFoes > 1));
        let s = parts.reduce((sum, p) => sum + p.v, 0) + speedControl;
        if (dex.moves.get(id).target === 'allAdjacent' && ally) {
          const hurt = estimateDamage(me, ally, id, view, true, view.me);
          const immune = hurt.max === 0;
          if (!immune) s -= Math.min(avg(hurt), ally.hpPct) * (avg(hurt) >= ally.hpPct ? 3 : 1.5);
        }
        const tgt = NEEDS_TARGET.has(move.target) ? ` ${Math.max(0, foes.findIndex(Boolean)) + 1}` : '';
        consider({ choice: `move ${n}${tgt}`, score: s, kind: 'attack', spreadDmg: parts.map((p) => p.dmg) });
      } else if (NEEDS_TARGET.has(move.target) && !move.target.startsWith('adjacentAlly')) {
        foes.forEach((f, t) => {
          if (!f) return;
          const p = scoreOn(f, t, false);
          consider({ choice: `move ${n} ${t + 1}`, score: p.v + speedControl / 2, kind: 'attack', target: t, dmg: p.dmg });
        });
      } else if (!move.target.startsWith('adjacentAlly')) {
        let bp = { v: 0, dmg: 0 }, bt = 0;
        foes.forEach((f, t) => { const p = scoreOn(f, t, false); if (p.v > bp.v) { bp = p; bt = t; } });
        consider({ choice: `move ${n}`, score: bp.v, kind: 'attack', target: bt, dmg: bp.dmg });
      }
    });

    if (best.score === -Infinity) {
      const i = (a.moves as AnyObject[]).findIndex((m) => !m.disabled);
      const m = a.moves[Math.max(0, i)];
      const tgt = NEEDS_TARGET.has(m.target) ? (m.target.startsWith('adjacentAlly') ? ` ${allyTarget}` : ` ${Math.max(0, foes.findIndex(Boolean)) + 1}`) : '';
      best = { choice: `move ${Math.max(0, i) + 1}${tgt}`, score: 0, kind: 'attack' };
    }
    // switching is an option like any move: worth it when this Pokémon is in danger and a teammate takes the hit better
    if (!a.trapped && !a.maybeTrapped) {
      const side = req.side.pokemon as AnyObject[];
      const options = side.map((_p, i) => i).filter((i) => !side[i].active && !side[i].condition.endsWith(' fnt') && !switchedTo.has(i));
      const scored = options.map((i) => {
        const mon = this.monFor(req, view, i);
        if (!mon) return { i, s: -Infinity };
        // the hits aimed at this slot land on the newcomer instead
        const taken = intents.reduce((sum, it) => sum + (it.hits.includes(slot) ? Math.min(avg(estimateDamage(foes[it.foe]!, mon, it.move, view,
          it.spread, view.me)), mon.hpPct) : 0), 0);
        const saved = Math.min(1.5, danger) * Math.min(1, me.hpPct + 0.2);
        const s = 0.9 * saved - 0.9 * taken / Math.max(0.05, mon.hpPct) * Math.min(1, mon.hpPct) + 0.3 * this.bestDamage(mon, view) - 0.25;
        return { i, s };
      }).sort((x, y) => y.s - x.s).slice(0, 2);
      for (const o of scored) if (o.s > -Infinity) consider({ choice: `switch ${o.i + 1}`, score: o.s, kind: 'switch', target: o.i });
      if (best.kind === 'switch' && best.target !== undefined) switchedTo.add(best.target);
    }
    return best;
  }

  private statusMove(id: string, n: number, move: AnyObject, me: MonView, view: BattleView, danger: number, myTeamSlow: boolean,
    threatOf: number[], partner: SlotPlan | null, consider: (p: SlotPlan) => void, turnsLeft = 1) {
    const foes = view.foe.active;
    const safe = danger < 0.6 || partner?.kind === 'redirect' || partner?.kind === 'fakeout';
    if (id === 'tailwind') {
      if (view.me.tailwind || view.trickRoom) return;
      const slower = foes.filter((f) => f && speed(f, view.foe.tailwind, view) > speed(me, false, view)).length;
      consider({ choice: `move ${n}`, score: (slower ? 0.55 + 0.25 * slower : 0.2) + (safe ? 0.15 : 0), kind: 'setup' });
      return;
    }
    if (id === 'trickroom') {
      if (view.trickRoom ? myTeamSlow : !myTeamSlow) return;
      consider({ choice: `move ${n}`, score: 1.0 + (safe ? 0.2 : 0), kind: 'setup' });
      return;
    }
    if (SETUP.has(id)) {
      // worth it when the boost pays back over the turns this Pokémon will still be in: extra damage per turn x turns left,
      // minus the attack given up now
      const b = (dex.moves.get(id).boosts ?? {}) as Record<string, number>;
      const offStat = me.stats.atk >= me.stats.spa ? 'atk' : 'spa';
      const stage = me.boosts[offStat] ?? 0;
      if (stage >= 4) return;
      const gain = Math.max(b[offStat] ?? 0, id === 'bellydrum' ? 6 : 0) * 0.5 / (1 + Math.max(0, stage) * 0.5);
      const speedUp = (b.spe ?? 0) > 0 && foes.some((f) => f && speed(f, view.foe.tailwind, view) > speed(me, view.me.tailwind, view)) ? 0.35 : 0;
      const bulkUp = ((b.def ?? 0) + (b.spd ?? 0)) * 0.12;
      const now = this.bestDamage(me, view);
      const later = Math.max(0, turnsLeft - 1);
      const score = now * gain * later + (speedUp + bulkUp) * Math.min(2, later) - (turnsLeft < 1 ? 1 : 0);
      if (score > 0) consider({ choice: `move ${n}`, score, kind: 'setup' });
      return;
    }
    let s = 0.03;
    if (id === 'reflect' && !view.me.reflect) s = 0.35;
    if (id === 'lightscreen' && !view.me.lightScreen) s = 0.35;
    if (id === 'auroraveil' && !view.me.auroraVeil) s = 0.6;
    if (['sunnyday', 'raindance', 'sandstorm', 'snowscape'].includes(id)) {
      const w = { sunnyday: 'sunnyday', raindance: 'raindance', sandstorm: 'sandstorm', snowscape: 'snowscape' }[id as 'sunnyday'];
      s = view.weather === w ? -1 : view.me.all.some((m) => !m.fainted && abuses(m.set).includes(({ sunnyday: 'sun', raindance: 'rain', sandstorm: 'sand', snowscape: 'snow' } as AnyObject)[id])) ? 0.6 : 0.05;
    }
    if (!NEEDS_TARGET.has(move.target)) { consider({ choice: `move ${n}`, score: s, kind: 'support' }); return; }
    // targeted status: put it on the foe it hurts most
    foes.forEach((f, t) => {
      if (!f) return;
      let v = s;
      const fAb = dex.toID(f.ability);
      if (SLEEP.has(id)) {
        const blocked = !!f.status || (grounded(f) && (view.terrain === 'electricterrain' || view.terrain === 'mistyterrain')) ||
          (!!move.flags?.powder && (f.types.includes('Grass') || fAb === 'overcoat' || dex.toID(f.item) === 'safetygoggles')) ||
          ['insomnia', 'vitalspirit', 'sweetveil', 'comatose', 'purifyingsalt'].includes(fAb);
        v = blocked ? 0 : (0.55 + 0.3 * Math.min(1.5, threatOf[t])) * (id === 'yawn' ? 0.5 : 1);
      }
      if (id === 'willowisp' && !f.status && !f.types.includes('Fire') && f.stats.atk > f.stats.spa) v = 0.35 + 0.3 * Math.min(1.5, threatOf[t]);
      if (id === 'thunderwave' && !f.status && !f.types.includes('Ground') && !f.types.includes('Electric')) v = view.trickRoom ? 0.05 : 0.35;
      if (id === 'taunt' && f.moves.some((mv) => mv === 'trickroom' || mv === 'tailwind' || REDIRECT.has(mv) || SETUP.has(mv))) v = 0.45;
      if (id === 'encore' && f.protectedLastTurn) v = 0.5;
      if (id === 'partingshot' || id === 'snarl') v = 0.3;
      consider({ choice: `move ${n} ${t + 1}`, score: v, kind: 'support', target: t });
    });
  }

  private flinchable(f: MonView): boolean {
    return !f.types.includes('Ghost') && !FAKE_OUT_IMMUNE.has(dex.toID(f.ability)) && dex.toID(f.item) !== 'covertcloak';
  }

  /** Can `me` knock `f` out with one hit (lowest roll)? */
  private bestKo(me: MonView, f: MonView, view: BattleView): boolean {
    return me.moves.some((mv) => estimateDamage(me, f, mv, view, false, view.foe).min >= f.hpPct);
  }

  private bestDamage(m: MonView, view: BattleView): number {
    return Math.max(0, ...view.foe.active.filter(Boolean).flatMap((f) => m.moves.map((mv) => Math.min(f!.hpPct, avg(estimateDamage(m, f!, mv, view, false, view.foe))))));
  }

  private monFor(req: AnyObject, view: BattleView, i: number): MonView | undefined {
    const ident = (req.side.pokemon[i].ident as string).split(': ')[1];
    return view.me.all.find((m) => m.set?.name === ident || m.species === ident) ?? view.me.all[i];
  }

  /** Index (in req.side.pokemon order) of the bench Pokémon that hits the current foes hardest and takes their hits best. */
  private bestSwitch(options: number[], req: AnyObject, view: BattleView): number {
    let best = options[0], bestScore = -Infinity;
    for (const i of options) {
      const mon = this.monFor(req, view, i);
      if (!mon) continue;
      const taken = Math.max(0, ...view.foe.active.filter(Boolean).flatMap((f) => f!.moves.map((mv) => avg(estimateDamage(f!, mon, mv, view, false, view.me)))));
      const s = this.bestDamage(mon, view) - 0.4 * Math.min(1, taken / Math.max(0.05, mon.hpPct));
      if (s > bestScore) { bestScore = s; best = i; }
    }
    return best;
  }
}

function rainy(view: BattleView) { return view.weather === 'raindance' || view.weather === 'primordialsea'; }
