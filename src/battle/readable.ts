/** Turns a Showdown battle log into short readable lines, grouped by turn, for a text replay that needs nothing online. */
export interface ReadableTurn { turn: number; lines: string[] }

const who = (ident: string, names: Record<string, string>) => {
  const [pos, name] = ident.split(': ');
  const side = pos?.startsWith('p1') ? names.p1 : names.p2;
  return `${name ?? ident} (${side})`;
};
const from = (parts: string[]) => {
  const f = parts.find((p) => p.startsWith('[from]'));
  return f ? ` (${f.replace('[from] ', '').replace(/^(item|ability|move): /, '')})` : '';
};

export function readableLog(log: string, names: { p1: string; p2: string }): ReadableTurn[] {
  const out: ReadableTurn[] = [{ turn: 0, lines: [] }];
  const add = (s: string) => out[out.length - 1].lines.push(s);
  const n = names as Record<string, string>;
  for (const raw of log.split('\n')) {
    const p = raw.split('|').slice(1);
    const [cmd] = p;
    switch (cmd) {
      case 'turn': out.push({ turn: Number(p[1]), lines: [] }); break;
      case 'switch': case 'drag': add(`${who(p[1], n)} comes in (${p[3]?.split('/')[0]}% HP)`); break;
      case 'detailschange': if (/-Mega/.test(p[2])) add(`${who(p[1], n)} Mega Evolves into ${p[2].split(',')[0]}!`); break;
      case 'move': add(`${who(p[1], n)} uses ${p[2]}${p[3] && p[3] !== p[1] && p[3].includes(': ') ? ' on ' + who(p[3], n) : ''}${p.includes('[miss]') ? ' (missed)' : ''}`); break;
      case '-damage': add(`  ${who(p[1], n)}: ${p[2] === '0 fnt' ? '0' : p[2].split('/')[0]}% HP left${from(p)}`); break;
      case '-heal': add(`  ${who(p[1], n)} heals to ${p[2].split('/')[0]}%${from(p)}`); break;
      case 'faint': add(`  ${who(p[1], n)} faints!`); break;
      case '-supereffective': add(`  It's super effective on ${who(p[1], n)}`); break;
      case '-resisted': add(`  ${who(p[1], n)} resists it`); break;
      case '-immune': add(`  ${who(p[1], n)} is not affected`); break;
      case '-crit': add(`  Critical hit on ${who(p[1], n)}!`); break;
      case '-miss': add(`  ${who(p[2] ?? p[1], n)} avoids the attack`); break;
      case '-fail': add(`  It failed`); break;
      case '-activate': if (/Protect|Detect|Shield|Guard|Bunker|Obstruct|Bulwark|Silk Trap/.test(p[2])) add(`  ${who(p[1], n)} protects itself`); break;
      case 'cant': add(`${who(p[1], n)} can't move (${p[2]})`); break;
      case '-status': add(`  ${who(p[1], n)} is now ${({ brn: 'burned', par: 'paralyzed', slp: 'asleep', psn: 'poisoned', tox: 'badly poisoned', frz: 'frozen' } as Record<string, string>)[p[2]] ?? p[2]}`); break;
      case '-boost': case '-unboost': add(`  ${who(p[1], n)}: ${p[2].toUpperCase()} ${cmd === '-boost' ? '+' : '-'}${p[3]}${from(p)}`); break;
      case '-weather': if (p[1] !== 'none' && !p.includes('[upkeep]')) add(`Weather: ${p[1]}${from(p)}`); break;
      case '-fieldstart': add(`${p[1].replace('move: ', '')} starts${from(p)}`); break;
      case '-sidestart': add(`${p[2].replace('move: ', '')} starts for ${p[1].startsWith('p1') ? names.p1 : names.p2}`); break;
      case '-ability': add(`  ${who(p[1], n)}'s ${p[2]}`); break;
      case '-enditem': if (!p.includes('[silent]')) add(`  ${who(p[1], n)} uses up its ${p[2]}`); break;
      case 'win': add(`${p[1] === 'A' ? names.p1 : names.p2} wins!`); break;
    }
  }
  return out.filter((t) => t.lines.length);
}
