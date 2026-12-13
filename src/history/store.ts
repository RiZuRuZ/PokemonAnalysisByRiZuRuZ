import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { LockMode } from '../team/team';
import { Change } from '../search/mutate';
import { defaultDataDir } from '../meta/store';

export interface SavedTeam { id: string; name: string; savedAt: string; paste: string; locks: LockMode[]; winRate: number; ci95: [number, number];
  baselineWinRate: number; changes: Change[]; run: { startedAt: string; minutes: number; battles: number; metaCachedAt: string; metaCount: number } }

const file = (dir: string) => path.join(dir, 'history.json');

function writeAtomic(f: string, data: unknown) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f + '.tmp', JSON.stringify(data, null, 1));
  fs.renameSync(f + '.tmp', f);
}

function readAll(dir: string): SavedTeam[] {
  const f = file(dir);
  if (!fs.existsSync(f)) return [];
  try {
    const v = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!Array.isArray(v)) throw new Error('not a list');
    return v;
  } catch {
    fs.copyFileSync(f, f + '.bak');
    return [];
  }
}

export function listSaved(dir = defaultDataDir()): SavedTeam[] {
  return readAll(dir).sort((a, b) => (a.savedAt < b.savedAt ? 1 : a.savedAt > b.savedAt ? -1 : 0));
}

export function saveTeam(t: Omit<SavedTeam, 'id' | 'savedAt'>, dir = defaultDataDir()): SavedTeam {
  const all = readAll(dir);
  const last = all.reduce((m, s) => (s.savedAt > m ? s.savedAt : m), '');
  let now = new Date().toISOString();
  if (now <= last) now = new Date(Date.parse(last) + 1).toISOString(); // keep order stable within the same millisecond
  const saved: SavedTeam = { ...t, id: randomUUID(), savedAt: now };
  writeAtomic(file(dir), [...all, saved]);
  return saved;
}

export function renameSaved(id: string, name: string, dir = defaultDataDir()): void {
  writeAtomic(file(dir), readAll(dir).map((s) => (s.id === id ? { ...s, name } : s)));
}

export function deleteSaved(id: string, dir = defaultDataDir()): void {
  writeAtomic(file(dir), readAll(dir).filter((s) => s.id !== id));
}

/** Every finished search is kept as data/runs/<startedAt>.json so nothing is lost if the user forgets to save. */
export function saveRun(run: { startedAt: string; summary: unknown }, dir = defaultDataDir()): string {
  const f = path.join(dir, 'runs', run.startedAt.replace(/[:.]/g, '-') + '.json');
  writeAtomic(f, run);
  return f;
}

export function listRuns(dir = defaultDataDir()): { startedAt: string; summary: any }[] {
  const d = path.join(dir, 'runs');
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter((f) => f.endsWith('.json')).sort().reverse().flatMap((f) => {
    try { return [JSON.parse(fs.readFileSync(path.join(d, f), 'utf8'))]; } catch { return []; }
  });
}

export function defaultName(species: string[], when = new Date()): string {
  const d = when.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return `${species.slice(0, 3).join(' ')} · ${d}`;
}

export { randomUUID };
