import * as cheerio from 'cheerio';
import { Teams, validateTeam } from '../engine/showdown';
import { teamKey, normalizeSets } from '../team/team';
import { MetaTeam } from './types';
import { fillStatPoints } from './spreads';

export const PZ_BASE = 'https://www.pokemon-zone.com';
export const PZ_LIST = PZ_BASE + '/champions/tournaments/';

export function placingWeight(place: number): number {
  return place <= 4 ? 1 : place <= 8 ? 0.7 : place <= 16 ? 0.5 : 0.3;
}

/** Tournament index page → Reg M-D tournaments, newest first as the site lists them. */
export function parsePokemonZoneList(html: string): { url: string; title: string; date: string }[] {
  const $ = cheerio.load(html);
  const out: { url: string; title: string; date: string }[] = [];
  $('.champs-tournament-card').each((_i, el) => {
    const card = $(el);
    const tags = card.find('.champs-tournament-card__tag').map((_j, t) => $(t).text().trim()).get();
    if (!tags.some((t) => /M-D\b/.test(t))) return;
    const a = card.find('a.champs-tournament-card__header-title').first();
    const href = a.attr('href');
    if (!href) return;
    const date = card.find('.champs-tournament-card__meta span').filter((_j, s) => /\d{4}/.test($(s).text())).first().text().trim();
    out.push({ url: new URL(href, PZ_BASE).toString(), title: a.text().trim(), date });
  });
  return out;
}

/** Tournament page → top-16 teams from each card's Showdown paste. Broken or illegal teams become warnings. */
export function parsePokemonZoneTournament(html: string, info: { title: string; date: string }): { teams: MetaTeam[]; warnings: string[] } {
  const $ = cheerio.load(html);
  const teams: MetaTeam[] = [], warnings: string[] = [];
  $('#tab-top-teams .champs-team-card').each((_i, el) => {
    const card = $(el);
    const place = parseInt(card.find('.champs-team-card__placing').text().replace('#', ''), 10) || 99;
    if (place > 16) return;
    const player = card.find('.champs-team-card__name').text().trim();
    const label = `${player} #${place} ${info.title}`.trim();
    const paste = card.find('[data-paste]').attr('data-paste') ?? '';
    const r = teamFromPaste(paste, label, place, info.date);
    if (r.team) teams.push(r.team); else warnings.push(r.warning!);
  });
  return { teams, warnings };
}

/** One tournament team (Showdown paste, no stat points) → a legal MetaTeam with filled stat points, or a warning. */
export function teamFromPaste(paste: string, label: string, place: number, date: string): { team?: MetaTeam; warning?: string } {
  let sets = null;
  try { sets = Teams.import(paste.replace(/[’‘]/g, "'")); } catch { sets = null; }
  if (!sets || sets.length !== 6) return { warning: `${label}: could not read a 6-Pokémon team, skipped` };
  const filled = normalizeSets(sets).map((s) => fillStatPoints(s, {}));
  const problems = validateTeam(filled);
  if (problems.length) return { warning: `${label}: ${problems[0]} (skipped)` };
  return { team: { id: 'pz-' + teamKey(filled), source: 'pokemon-zone', label, sets: filled, weight: placingWeight(place), date } };
}
