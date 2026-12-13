import * as fs from 'fs';
import * as path from 'path';
import { parsePaste, teamKey } from '../team/team';
import { MetaTeam, UsageTable } from './types';
import { buildUsage } from './spreads';
import { parsePokemonZoneList, parsePokemonZoneTournament, PZ_LIST, teamFromPaste } from './pokemonzone';

export interface MetaData { teams: MetaTeam[]; usage: UsageTable; cachedAt: string }

export function defaultDataDir(): string { return process.env.TUNER_DATA_DIR || path.join(process.cwd(), 'data'); }
const cacheFile = (dir: string) => path.join(dir, 'meta-cache.json');

function writeJson(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

export function loadMeta(dataDir = defaultDataDir()): MetaData | null {
  try { return JSON.parse(fs.readFileSync(cacheFile(dataDir), 'utf8')); } catch { return null; }
}

function save(dataDir: string, teams: MetaTeam[], cachedAt: string): MetaData {
  const data: MetaData = { teams, usage: buildUsage(teams), cachedAt };
  writeJson(cacheFile(dataDir), data);
  return data;
}

const defaultFetch = async (url: string) => {
  const r = await fetch(url, { headers: { 'User-Agent': 'champions-team-tuner (personal use)' } });
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
  return r.text();
};

/** Fetches the newest Reg M-D tournaments (1 request/second), merges with user-pasted teams, caches to disk. */
export async function refreshMeta(opts: { maxTournaments: number; fetch?: (url: string) => Promise<string>; dataDir?: string; delayMs?: number }):
  Promise<MetaData & { warnings: string[] }> {
  const dir = opts.dataDir ?? defaultDataDir();
  const get = opts.fetch ?? defaultFetch;
  const delay = opts.delayMs ?? 1000;
  const old = loadMeta(dir);
  const warnings: string[] = [];
  try {
    const list = parsePokemonZoneList(await get(PZ_LIST)).slice(0, opts.maxTournaments);
    if (!list.length) throw new Error('no Reg M-D tournaments found on the list page (the site layout may have changed)');
    const byId = new Map<string, MetaTeam>();
    for (const t of list) {
      if (delay) await new Promise((r) => setTimeout(r, delay));
      let html: string;
      try { html = await get(t.url); } catch (e) { warnings.push(`${t.title}: ${(e as Error).message}`); continue; }
      const r = parsePokemonZoneTournament(html, { title: t.title, date: t.date });
      warnings.push(...r.warnings);
      for (const team of r.teams) {
        const prev = byId.get(team.id);
        if (prev) prev.weight += team.weight; else byId.set(team.id, team);
      }
    }
    if (!byId.size) throw new Error('no usable teams found');
    const userTeams = (old?.teams ?? []).filter((t) => t.source === 'user');
    return { ...save(dir, [...byId.values(), ...userTeams], new Date().toISOString()), warnings };
  } catch (e) {
    const why = (e as Error).message;
    if (old?.teams.some((t) => t.source !== 'user')) return { ...old, warnings: [...warnings, `Could not refresh (${why}); using the cached teams downloaded ${old.cachedAt.slice(0, 10)}.`] };
    const snap = loadSnapshot();
    const userTeams = (old?.teams ?? []).filter((t) => t.source === 'user');
    return { ...save(dir, [...snap.teams, ...userTeams], snap.date), warnings: [...warnings,
      `Could not download from pokemon-zone (${why}). Using the built-in set of ${snap.teams.length} Reg M-D tournament teams from ${snap.date.slice(0, 10)} instead.`] };
  }
}

export function addUserTeam(paste: string, weight: number, dataDir = defaultDataDir()): MetaTeam {
  const r = parsePaste(paste);
  if (!r.team || r.errors.length) throw new Error(r.errors.join('; ') || 'Could not read the team');
  const team: MetaTeam = { id: 'user-' + teamKey(r.team), source: 'user', label: `Pasted: ${r.team.map((s) => s.species).slice(0, 3).join(' / ')}`,
    sets: r.team, weight, date: new Date().toISOString().slice(0, 10) };
  const old = loadMeta(dataDir);
  const teams = (old?.teams ?? []).filter((t) => t.id !== team.id).concat(team);
  save(dataDir, teams, old?.cachedAt ?? '');
  return team;
}

export function removeMetaTeam(id: string, dataDir = defaultDataDir()): void {
  const old = loadMeta(dataDir);
  if (!old) return;
  save(dataDir, old.teams.filter((t) => t.id !== id), old.cachedAt);
}

interface SnapshotTournament { t: string; d: string; teams: string[] }

/** Reg M-D tournament teams shipped with the app (top cuts listed on pokemon-zone, Dec 2026), used when the site can't be reached. */
export function loadSnapshot(): { teams: MetaTeam[]; date: string } {
  const data: SnapshotTournament[] = JSON.parse(fs.readFileSync(path.join(__dirname, 'snapshot.json'), 'utf8'));
  const byId = new Map<string, MetaTeam>();
  let newest = '';
  for (const t of data) {
    const date = new Date(t.d + ' UTC');
    const iso = isNaN(+date) ? '' : date.toISOString();
    if (iso > newest) newest = iso;
    for (const entry of t.teams) {
      // compact form "place~player~line/line/…"; a set starts at the line right before its "Ability:" line
      const [place, player, ...rest] = entry.split('~');
      const lines = rest.join('~').split('/');
      const paste = lines.map((l, i) => (i > 0 && lines[i + 1]?.startsWith('Ability:') ? '\n' + l : l)).join('\n');
      const r = teamFromPaste(paste, `${player} #${place} ${t.t}`, Number(place) || 99, t.d);
      if (!r.team) continue;
      const prev = byId.get(r.team.id);
      if (prev) prev.weight += r.team.weight; else byId.set(r.team.id, r.team);
    }
  }
  return { teams: [...byId.values()], date: newest };
}
