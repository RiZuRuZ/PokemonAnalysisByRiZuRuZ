import { describe, it, expect, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { listSaved, saveTeam, renameSaved, deleteSaved, saveRun, listRuns, defaultName } from '../../src/history/store';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hist-')); });
const entry = (name: string) => ({ name, paste: 'Heatran', locks: Array(6).fill('none') as any, winRate: 0.55, ci95: [0.5, 0.6] as [number, number],
  baselineWinRate: 0.48, changes: [], run: { startedAt: '2026-12-13T06:00:00Z', minutes: 30, battles: 100, metaCachedAt: '', metaCount: 3 } });

describe('history store', () => {
  it('saves and lists newest first', () => {
    saveTeam(entry('a'), dir); const b = saveTeam(entry('b'), dir);
    expect(listSaved(dir).map((s) => s.name)).toEqual(['b', 'a']);
    expect(b.id).toBeTruthy(); expect(b.savedAt).toBeTruthy();
  });
  it('renames and deletes, persisting across reloads', () => {
    const a = saveTeam(entry('a'), dir);
    renameSaved(a.id, 'renamed', dir);
    expect(listSaved(dir)[0].name).toBe('renamed');
    deleteSaved(a.id, dir);
    expect(listSaved(dir)).toEqual([]);
  });
  it('backs up a corrupted file and starts empty', () => {
    fs.writeFileSync(path.join(dir, 'history.json'), '{not json');
    expect(listSaved(dir)).toEqual([]);
    expect(fs.existsSync(path.join(dir, 'history.json.bak'))).toBe(true);
  });
  it('keeps run summaries', () => {
    saveRun({ startedAt: '2026-12-13T06:00:00.000Z', summary: { x: 1 } }, dir);
    expect(listRuns(dir).length).toBe(1);
  });
  it('makes a default name from the first three species and the date', () => {
    expect(defaultName(['Heatran', 'Floette-Eternal', 'Regieleki', 'Staraptor'], new Date('2026-12-13T06:00:00Z'))).toBe('Heatran Floette-Eternal Regieleki · Dec 13');
  });
});
