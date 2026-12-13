import { describe, it, expect } from 'vitest';
import { HeuristicBot } from '../../src/bot/heuristic';
import { runBattleSync } from '../../src/battle/runner';
import { makeView } from '../../src/battle/view';
import { parsePaste } from '../../src/team/team';
import { loadSnapshot } from '../../src/meta/store';
import { FORMAT_ID } from '../../src/engine/showdown';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { Battle } = require('pokemon-showdown/dist/sim');

const meta = loadSnapshot().teams;
const P = (s: string) => { const r = parsePaste(s); if (r.errors.length) throw new Error(r.errors.join('; ')); return r.team!; };

// Two Mega stones: Latios leads, Charizard (Drought) waits in the back
const twoMegas = P(`Latios @ Latiosite
Ability: Levitate
Timid Nature
EVs: 2 HP / 32 SpA / 32 Spe
- Draco Meteor
- Luster Purge
- Tailwind
- Protect

Indeedee-F @ Rocky Helmet
Ability: Psychic Surge
Sassy Nature
EVs: 32 HP / 2 Def / 32 SpD
- Follow Me
- Helping Hand
- Psychic
- Trick Room

Charizard @ Charizardite Y
Ability: Blaze
Timid Nature
EVs: 2 HP / 32 SpA / 32 Spe
- Heat Wave
- Solar Beam
- Weather Ball
- Protect

Terrakion @ Choice Band
Ability: Justified
Jolly Nature
EVs: 2 HP / 32 Atk / 32 Spe
- Rock Slide
- Sacred Sword
- Earthquake
- Zen Headbutt

Whimsicott @ Focus Sash
Ability: Prankster
Timid Nature
EVs: 2 HP / 32 SpA / 32 Spe
- Moonblast
- Tailwind
- Encore
- Beat Up

Armarouge @ Weakness Policy
Ability: Flash Fire
Bold Nature
EVs: 32 HP / 32 Def / 2 SpD
- Armor Cannon
- Aura Sphere
- Wide Guard
- Protect`);

describe('step 1 fixes', () => {
  it('replays show each switch-in once (no hidden-HP duplicates)', () => {
    const r = runBattleSync(meta[0].sets, meta[1].sets, new HeuristicBot(), new HeuristicBot(), [1, 2, 3, 4], { keepLog: true });
    const lines = r.log!.split('\n');
    expect(lines.some((l) => l.startsWith('|split|'))).toBe(false);
    const switches = lines.filter((l) => l.startsWith('|switch|'));
    for (let i = 1; i < switches.length; i++) expect(switches[i].split('|')[2]).not.toBe(switches[i - 1].split('|')[2]);
    expect(switches[0]).toMatch(/\|\d+\/100$/);
  });

  it('saves the one Mega Evolution for the Pokémon that gains most (Charizard Y over Latios)', () => {
    const b = new Battle({ formatid: FORMAT_ID, seed: '1,2,3,4', p1: { name: 'A', team: twoMegas }, p2: { name: 'B', team: meta[2].sets } });
    const bot = new HeuristicBot();
    b.choose('p1', 'team 1234'); b.choose('p2', 'team 1234'); // Latios + Indeedee lead, Charizard in the back
    const c = bot.choose(b.sides[0].activeRequest, makeView(b, 0));
    expect(c).not.toMatch(/mega/);
  });

  it('never picks Steel Roller without terrain or Fake Out after the first turn on the field', () => {
    let bad = 0;
    for (let i = 0; i < 60; i++) {
      const r = runBattleSync(meta[i % meta.length].sets, meta[(i * 5 + 1) % meta.length].sets, new HeuristicBot(), new HeuristicBot(), [i, 9, 9, 9], { keepLog: true });
      const lines = r.log!.split('\n');
      bad += lines.filter((l, k) => l.startsWith('|move|') && /Steel Roller|Fake Out|First Impression/.test(l) && lines[k + 1]?.startsWith('|-fail|')).length;
    }
    expect(bad).toBe(0);
  });
});
